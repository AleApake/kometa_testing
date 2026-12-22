import hmac
from datetime import datetime, timezone as dt_timezone

from django.conf import settings
from django.contrib.auth import authenticate
from django.db import transaction
from django.db.models import ProtectedError, Q
from django.utils.decorators import method_decorator
from django_ratelimit.decorators import ratelimit
from rest_framework import generics, permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import AccessToken, RefreshToken

from apps.accounts.authentication import (
    ACCESS_COOKIE_NAME,
    REFRESH_COOKIE_NAME,
    CookieJWTAuthentication,
    validate_cookie_request_origin,
)
from apps.accounts.models import RevokedToken, Role, User
from apps.accounts.permissions import IsAdminRole
from apps.accounts.serializers import UserSerializer
from apps.notifications.models import AuditLog
from apps.notifications.services import record_audit


def _is_secure_request(request) -> bool:
    if request.is_secure():
        return True
    proto = (request.META.get("HTTP_X_FORWARDED_PROTO") or "").lower()
    return proto == "https"


def _set_auth_cookies(response: Response, request, access_str: str, refresh_str: str) -> Response:
    secure = _is_secure_request(request)
    samesite = "None" if secure else "Lax"
    access_max_age = int(settings.SIMPLE_JWT["ACCESS_TOKEN_LIFETIME"].total_seconds())
    refresh_max_age = int(settings.SIMPLE_JWT["REFRESH_TOKEN_LIFETIME"].total_seconds())
    response.set_cookie(
        ACCESS_COOKIE_NAME,
        access_str,
        max_age=access_max_age,
        httponly=True,
        secure=secure,
        samesite=samesite,
        path="/",
    )
    response.set_cookie(
        REFRESH_COOKIE_NAME,
        refresh_str,
        max_age=refresh_max_age,
        httponly=True,
        secure=secure,
        samesite=samesite,
        path="/",
    )
    return response


def _clear_auth_cookies(response: Response, request) -> Response:
    secure = _is_secure_request(request)
    samesite = "None" if secure else "Lax"
    for name in (ACCESS_COOKIE_NAME, REFRESH_COOKIE_NAME):
        response.delete_cookie(name, path="/", samesite=samesite)
    return response


def _revoke_token_jti(jti: str, token_type: str, user=None, exp_ts=None):
    if not jti:
        return
    expires_at = None
    if exp_ts:
        try:
            expires_at = datetime.fromtimestamp(float(exp_ts), tz=dt_timezone.utc)
        except (TypeError, ValueError):
            expires_at = None
    RevokedToken.objects.get_or_create(
        jti=str(jti),
        defaults={
            "token_type": token_type,
            "user": user,
            "expires_at": expires_at,
        },
    )


class BootstrapStatusView(APIView):
    """
    Menginformasikan apakah sistem KOMETA belum memiliki Administrator awal.
    """
    permission_classes = [permissions.AllowAny]

    def get(self, request):
        admin_count = User.objects.filter(role__code=Role.ADMIN, is_active=True).count()
        user_count = User.objects.count()
        is_auth = False
        try:
            auth_res = CookieJWTAuthentication().authenticate(request)
            is_auth = bool(auth_res and auth_res[0] and auth_res[0].is_active)
        except Exception:
            is_auth = False
        return Response(
            {
                "needsAdminSetup": admin_count == 0,
                "adminCount": admin_count,
                "userCount": user_count,
                "authenticated": is_auth,
                "bootstrapSecretRequired": bool(getattr(settings, "ADMIN_BOOTSTRAP_SECRET", "")) or not getattr(settings, "DEBUG", False),
            }
        )


class BootstrapAdminView(APIView):
    """
    Membuat akun Administrator pertama secara one-time ketika database masih kosong (0 admin).
    Otomatis terkunci permanen begitu 1 akun Admin sudah terdaftar.
    """
    permission_classes = [permissions.AllowAny]

    @transaction.atomic
    def post(self, request):
        if User.objects.select_for_update().filter(role__code=Role.ADMIN).exists():
            return Response(
                {
                    "detail": "Administrator awal sudah dikonfigurasi. "
                    "Silakan masuk menggunakan akun Admin yang ada atau buat Admin tambahan melalui panel Administrator."
                },
                status=status.HTTP_403_FORBIDDEN,
            )

        configured_secret = (getattr(settings, "ADMIN_BOOTSTRAP_SECRET", "") or "").strip()
        if not settings.DEBUG and not configured_secret:
            return Response(
                {
                    "detail": "Bootstrap Administrator melalui HTTP dinonaktifkan pada mode produksi karena ADMIN_BOOTSTRAP_SECRET belum diatur. "
                    "Atur ADMIN_BOOTSTRAP_SECRET di backend/.env atau gunakan perintah python manage.py createsuperuser."
                },
                status=status.HTTP_403_FORBIDDEN,
            )
        if configured_secret:
            provided_secret = (
                request.META.get("HTTP_X_BOOTSTRAP_SECRET")
                or str(request.data.get("bootstrap_secret") or "")
            ).strip()
            if not provided_secret or not hmac.compare_digest(provided_secret, configured_secret):
                record_audit(None, None, "BOOTSTRAP_ADMIN", "User", "bootstrap", {"reason": "invalid_bootstrap_secret"}, request, status="FAILED")
                return Response(
                    {"detail": "Kode bootstrap Administrator tidak valid atau tidak disertakan."},
                    status=status.HTTP_403_FORBIDDEN,
                )

        email = (request.data.get("email") or "").strip().lower()
        full_name = (request.data.get("full_name") or "").strip()
        password = request.data.get("password") or ""

        if not email or "@" not in email:
            return Response({"detail": "Alamat email universitas yang valid wajib diisi."}, status=status.HTTP_400_BAD_REQUEST)
        if not full_name:
            return Response({"detail": "Nama lengkap Administrator wajib diisi."}, status=status.HTTP_400_BAD_REQUEST)
        if len(password) < 8:
            return Response({"detail": "Kata sandi Administrator minimal 8 karakter."}, status=status.HTTP_400_BAD_REQUEST)
        if User.objects.filter(email__iexact=email).exists():
            return Response({"detail": "Email sudah terdaftar."}, status=status.HTTP_400_BAD_REQUEST)

        admin_role, _ = Role.objects.get_or_create(code=Role.ADMIN, defaults={"name": "Administrator"})
        admin_user = User.objects.create_superuser(
            email=email,
            password=password,
            full_name=full_name,
            role=admin_role,
        )
        refresh = RefreshToken.for_user(admin_user)
        access_str = str(refresh.access_token)
        refresh_str = str(refresh)
        record_audit(admin_user, None, "BOOTSTRAP_ADMIN", "User", admin_user.slug, {"email": admin_user.email}, request)
        resp = Response(
            {
                "user": UserSerializer(admin_user).data,
            },
            status=status.HTTP_201_CREATED,
        )
        return _set_auth_cookies(resp, request, access_str, refresh_str)


@method_decorator(ratelimit(key="ip", rate="20/m", method="POST", block=True), name="post")
class LoginView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        email = (request.data.get("email") or "").strip().lower()
        password = request.data.get("password") or ""
        if not email or not password:
            return Response(
                {"detail": "Email dan kata sandi wajib diisi."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        user = authenticate(request, username=email, password=password)
        if not user:
            record_audit(None, None, "LOGIN", "User", email, {"email": email, "reason": "invalid_credentials"}, request, status="FAILED")
            return Response(
                {"detail": "Email atau kata sandi salah."},
                status=status.HTTP_401_UNAUTHORIZED,
            )
        if not user.is_active:
            return Response(
                {"detail": "Akun Anda dinonaktifkan. Hubungi Administrator."},
                status=status.HTTP_403_FORBIDDEN,
            )

        refresh = RefreshToken.for_user(user)
        access_str = str(refresh.access_token)
        refresh_str = str(refresh)
        record_audit(user, None, "LOGIN", "User", user.slug, {"email": user.email}, request)
        resp = Response(
            {
                "user": UserSerializer(user).data,
            }
        )
        return _set_auth_cookies(resp, request, access_str, refresh_str)


class RefreshView(APIView):
    permission_classes = [permissions.AllowAny]

    @transaction.atomic
    def post(self, request):
        raw_refresh_body = request.data.get("refresh")
        raw_refresh_cookie = request.COOKIES.get(REFRESH_COOKIE_NAME)
        if not raw_refresh_body and raw_refresh_cookie:
            validate_cookie_request_origin(request)
        raw_refresh = raw_refresh_body or raw_refresh_cookie
        if not raw_refresh:
            resp = Response({"detail": "Refresh token tidak ditemukan."}, status=status.HTTP_401_UNAUTHORIZED)
            return _clear_auth_cookies(resp, request)

        try:
            old_refresh = RefreshToken(raw_refresh)
        except TokenError:
            resp = Response({"detail": "Refresh token tidak valid atau kedaluwarsa."}, status=status.HTTP_401_UNAUTHORIZED)
            return _clear_auth_cookies(resp, request)

        old_jti = str(old_refresh.get("jti") or "")
        if not old_jti or RevokedToken.objects.filter(jti=old_jti).exists():
            resp = Response({"detail": "Sesi telah berakhir atau token dicabut."}, status=status.HTTP_401_UNAUTHORIZED)
            return _clear_auth_cookies(resp, request)

        user_id = old_refresh.get("user_id")
        user = User.objects.select_related("role", "org", "official").filter(id=user_id, is_active=True).first()
        if not user:
            resp = Response({"detail": "Akun tidak ditemukan atau tidak aktif."}, status=status.HTTP_401_UNAUTHORIZED)
            return _clear_auth_cookies(resp, request)

        # Revoke old refresh JTI upon rotation
        _revoke_token_jti(old_jti, RevokedToken.REFRESH, user=user, exp_ts=old_refresh.get("exp"))

        new_refresh = RefreshToken.for_user(user)
        access_str = str(new_refresh.access_token)
        refresh_str = str(new_refresh)
        resp = Response(
            {
                "user": UserSerializer(user).data,
            }
        )
        return _set_auth_cookies(resp, request, access_str, refresh_str)


class LogoutView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        actor = request.user if getattr(request, "user", None) and request.user.is_authenticated else None

        # Revoke current access token JTI (if present in cookie or header)
        raw_access = request.COOKIES.get(ACCESS_COOKIE_NAME)
        if not raw_access:
            auth_header = request.META.get("HTTP_AUTHORIZATION") or ""
            if auth_header.startswith("Bearer "):
                raw_access = auth_header[7:].strip()
        if raw_access:
            try:
                tok = AccessToken(raw_access)
                _revoke_token_jti(str(tok.get("jti") or ""), RevokedToken.ACCESS, user=actor, exp_ts=tok.get("exp"))
            except TokenError:
                pass

        # Revoke refresh token JTI (if present in cookie or body)
        raw_refresh = request.data.get("refresh") or request.COOKIES.get(REFRESH_COOKIE_NAME)
        if raw_refresh:
            try:
                rtok = RefreshToken(raw_refresh)
                if actor is None:
                    actor = User.objects.filter(id=rtok.get("user_id")).first()
                _revoke_token_jti(str(rtok.get("jti") or ""), RevokedToken.REFRESH, user=actor, exp_ts=rtok.get("exp"))
            except TokenError:
                pass

        if actor is not None:
            record_audit(actor, None, "LOGOUT", "User", actor.slug, {}, request)

        resp = Response({"detail": "Berhasil keluar."})
        return _clear_auth_cookies(resp, request)


class MeView(APIView):
    def get(self, request):
        return Response(UserSerializer(request.user).data)


class MePreferencesView(APIView):
    def patch(self, request):
        user = request.user
        if "full_name" in request.data and str(request.data["full_name"]).strip():
            user.full_name = str(request.data["full_name"]).strip()
        if request.data.get("theme") in ("light", "dark"):
            user.theme = request.data["theme"]
        if request.data.get("lang") in ("id", "en"):
            user.lang = request.data["lang"]
        if isinstance(request.data.get("notif_prefs"), dict):
            user.notif_prefs = {
                "app": bool(request.data["notif_prefs"].get("app", True)),
                "email": bool(request.data["notif_prefs"].get("email", True)),
            }
        user.save()
        return Response(UserSerializer(user).data)


class ChangePasswordView(APIView):
    def post(self, request):
        old_pw = request.data.get("old_password") or ""
        new_pw = request.data.get("new_password") or ""
        if not request.user.check_password(old_pw):
            return Response(
                {"detail": "Kata sandi lama tidak sesuai."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        if len(new_pw) < 8:
            return Response(
                {"detail": "Kata sandi baru minimal 8 karakter."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        request.user.set_password(new_pw)
        request.user.save(update_fields=["password"])
        record_audit(request.user, None, "CHANGE_PASSWORD", "User", request.user.slug, {}, request)
        return Response({"detail": "Kata sandi berhasil diperbarui."})


class UserListCreateView(generics.ListCreateAPIView):
    serializer_class = UserSerializer
    permission_classes = [IsAdminRole]

    def get_queryset(self):
        qs = (
            User.objects.select_related("role", "org", "official")
            .prefetch_related("org_memberships__org")
            .order_by("id")
        )
        role = self.request.query_params.get("role")
        active = self.request.query_params.get("active")
        search = (self.request.query_params.get("search") or "").strip()
        if role:
            qs = qs.filter(role__code=role)
        if active in ("true", "false"):
            qs = qs.filter(is_active=(active == "true"))
        if search:
            qs = qs.filter(Q(full_name__icontains=search) | Q(email__icontains=search))
        return qs

    def perform_create(self, serializer):
        user = serializer.save()
        record_audit(
            self.request.user, None, "CREATE_USER", "User", user.slug, {"email": user.email}, self.request
        )


class UserDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = UserSerializer
    permission_classes = [IsAdminRole]
    lookup_field = "slug"
    queryset = User.objects.select_related("role", "org", "official").prefetch_related("org_memberships__org")

    def perform_update(self, serializer):
        prev_role = self.get_object().role.code
        user = serializer.save()
        new_role = user.role.code
        record_audit(
            self.request.user, None, "UPDATE_USER", "User", user.slug, {"is_active": user.is_active}, self.request
        )
        if prev_role != new_role:
            record_audit(
                self.request.user,
                None,
                "CHANGE_ROLE",
                "User",
                user.slug,
                {"from": prev_role, "to": new_role},
                self.request,
            )

    def destroy(self, request, *args, **kwargs):
        target = self.get_object()
        if target.id == request.user.id:
            return Response(
                {"detail": "Tidak dapat menghapus atau menonaktifkan akun Anda sendiri."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        mode = request.query_params.get("mode", "auto")
        if mode == "deactivate":
            target.is_active = False
            target.save(update_fields=["is_active"])
            record_audit(request.user, None, "DEACTIVATE_USER", "User", target.slug, {}, request)
            return Response(status=status.HTTP_204_NO_CONTENT)

        has_letters = target.created_letters.exists() or target.ketupel_letters.exists()
        has_decisions = target.kbom_decisions.exists()
        if has_letters or has_decisions:
            return Response(
                {
                    "detail": "Pengguna memiliki riwayat surat atau keputusan persetujuan sehingga tidak dapat dihapus permanen. Nonaktifkan akun sebagai gantinya."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            slug = target.slug
            email = target.email
            target.delete()
            record_audit(request.user, None, "DELETE_USER", "User", slug, {"email": email}, request)
            return Response(status=status.HTTP_204_NO_CONTENT)
        except ProtectedError:
            return Response(
                {"detail": "Pengguna masih direferensikan oleh data transaksi. Nonaktifkan akun sebagai gantinya."},
                status=status.HTTP_400_BAD_REQUEST,
            )


class UserResetPasswordView(APIView):
    permission_classes = [IsAdminRole]

    def post(self, request, slug):
        target = generics.get_object_or_404(User, slug=slug)
        new_pw = request.data.get("new_password") or ""
        if len(new_pw) < 8:
            return Response(
                {"detail": "Kata sandi baru minimal 8 karakter."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        target.set_password(new_pw)
        target.save(update_fields=["password"])
        record_audit(request.user, None, "RESET_USER_PASSWORD", "User", target.slug, {"email": target.email}, request)
        return Response({"detail": f"Kata sandi untuk {target.email} berhasil direset."})


class UserActivityView(APIView):
    permission_classes = [IsAdminRole]

    def get(self, request, slug):
        target = generics.get_object_or_404(User, slug=slug)
        logs = (
            AuditLog.objects.filter(Q(actor=target) | Q(entity_type="User", entity_id=target.slug))
            .select_related("letter", "actor")
            .order_by("-created_at")[:100]
        )
        return Response(
            [
                {
                    "id": log.id,
                    "action": log.action,
                    "entityType": log.entity_type,
                    "entityId": log.entity_id,
                    "letterSlug": log.letter.slug if log.letter_id else None,
                    "letterSubject": log.letter.subject if log.letter_id else None,
                    "actorEmail": log.actor.email if log.actor_id else None,
                    "metadata": log.metadata,
                    "createdAt": log.created_at.isoformat(),
                }
                for log in logs
            ]
        )
