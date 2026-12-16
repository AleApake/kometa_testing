from urllib.parse import urlparse

from django.conf import settings
from rest_framework.exceptions import PermissionDenied
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError

from apps.accounts.models import RevokedToken

ACCESS_COOKIE_NAME = "kometa_access"
REFRESH_COOKIE_NAME = "kometa_refresh"
SAFE_METHODS = ("GET", "HEAD", "OPTIONS", "TRACE")


def _extract_origin(value: str) -> str:
    raw = (value or "").strip()
    if not raw or raw == "null":
        return ""
    parsed = urlparse(raw)
    if parsed.scheme and parsed.netloc:
        return f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"
    return ""


def _allowed_cookie_origins(request) -> set[str]:
    allowed = {
        _extract_origin(o)
        for o in (
            list(getattr(settings, "CORS_ALLOWED_ORIGINS", []))
            + list(getattr(settings, "CSRF_TRUSTED_ORIGINS", []))
        )
        if _extract_origin(o)
    }
    host = (request.get_host() or "").strip().lower()
    if host:
        allowed.add(f"http://{host}")
        allowed.add(f"https://{host}")
    if getattr(settings, "DEBUG", False):
        allowed.update(
            {
                "http://localhost:3000",
                "http://127.0.0.1:3000",
                "http://localhost:8000",
                "http://127.0.0.1:8000",
            }
        )
    return allowed


def validate_cookie_request_origin(request) -> None:
    """
    Cross-origin browser requests authenticating via HttpOnly cookies cannot read
    cross-origin CSRF cookies via JavaScript. Validate Origin/Referer/Sec-Fetch-Site
    strictly on unsafe methods whenever cookie authentication is used.
    """
    if request.method.upper() in SAFE_METHODS:
        return

    origin_hdr = request.META.get("HTTP_ORIGIN")
    referer_hdr = request.META.get("HTTP_REFERER")
    sec_fetch_site = (request.META.get("HTTP_SEC_FETCH_SITE") or "").strip().lower()
    allowed = _allowed_cookie_origins(request)

    if origin_hdr is not None:
        origin = _extract_origin(origin_hdr)
        if not origin or origin not in allowed:
            raise PermissionDenied("Origin permintaan tidak diizinkan untuk sesi cookie.")
        return

    if referer_hdr:
        ref_origin = _extract_origin(referer_hdr)
        if not ref_origin or ref_origin not in allowed:
            raise PermissionDenied("Referer permintaan tidak diizinkan untuk sesi cookie.")
        return

    if sec_fetch_site in ("cross-site", "same-site"):
        raise PermissionDenied("Permintaan lintas situs tanpa header Origin yang sah ditolak.")


class CookieJWTAuthentication(JWTAuthentication):
    """
    Authenticates via Authorization Bearer header OR HttpOnly 'kometa_access' cookie,
    enforces cross-origin CSRF/Origin validation for cookie writes, and rejects
    tokens whose JTI has been revoked in kmt_revoked_token.
    """

    def authenticate(self, request):
        header = self.get_header(request)
        if header is not None:
            raw_token = self.get_raw_token(header)
            if raw_token is None:
                return None
            validated_token = self.get_validated_token(raw_token)
            self._ensure_not_revoked(validated_token)
            return self.get_user(validated_token), validated_token

        cookie_token = request.COOKIES.get(ACCESS_COOKIE_NAME)
        if not cookie_token:
            return None

        try:
            validated_token = self.get_validated_token(cookie_token)
            self._ensure_not_revoked(validated_token)
            user = self.get_user(validated_token)
        except (InvalidToken, TokenError):
            # Return None so AllowAny endpoints (login, refresh, public verify)
            # are never blocked by a stale browser cookie; protected views still 401.
            return None

        validate_cookie_request_origin(request)
        return user, validated_token

    @staticmethod
    def _ensure_not_revoked(validated_token):
        jti = validated_token.get("jti")
        if jti and RevokedToken.objects.filter(jti=str(jti)).exists():
            raise InvalidToken("Token telah dicabut.")
