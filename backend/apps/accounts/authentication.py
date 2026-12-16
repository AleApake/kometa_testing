from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError

from apps.accounts.models import RevokedToken

ACCESS_COOKIE_NAME = "kometa_access"
REFRESH_COOKIE_NAME = "kometa_refresh"


class CookieJWTAuthentication(JWTAuthentication):
    """
    Authenticates via Authorization Bearer header OR HttpOnly 'kometa_access' cookie,
    and rejects tokens whose JTI has been revoked in kmt_revoked_token.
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
            return self.get_user(validated_token), validated_token
        except (InvalidToken, TokenError):
            # Return None so AllowAny endpoints (login, refresh, public verify)
            # are never blocked by a stale browser cookie; protected views still 401.
            return None

    @staticmethod
    def _ensure_not_revoked(validated_token):
        jti = validated_token.get("jti")
        if jti and RevokedToken.objects.filter(jti=str(jti)).exists():
            raise InvalidToken("Token telah dicabut.")
