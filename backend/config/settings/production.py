import os
from django.core.exceptions import ImproperlyConfigured
from .base import *  # noqa

DEBUG = False

if not os.environ.get("DJANGO_SECRET_KEY"):
    raise ImproperlyConfigured("DJANGO_SECRET_KEY must be set in production.")
if not os.environ.get("JWT_SECRET"):
    raise ImproperlyConfigured("JWT_SECRET must be set in production.")
if not os.environ.get("QR_HMAC_SECRET"):
    raise ImproperlyConfigured("QR_HMAC_SECRET must be set in production.")

if os.environ.get("DJANGO_TEST_SQLITE") == "1" or "sqlite" in DATABASES["default"]["ENGINE"]:
    raise ImproperlyConfigured("SQLite cannot be used with config.settings.production. Configure local MariaDB.")
if not os.environ.get("DB_PASSWORD"):
    raise ImproperlyConfigured("DB_PASSWORD for local MariaDB must be set in production.")

if not BACKEND_URL:
    raise ImproperlyConfigured("BACKEND_URL (Cloudflare Tunnel HTTPS URL) must be set in production.")

# Behind Cloudflare Tunnel, TLS terminates at Cloudflare edge and forwards HTTP to 127.0.0.1:8000.
# Keep SECURE_SSL_REDIRECT False by default so internal tunnel hops do not redirect CORS OPTIONS preflights.
SECURE_SSL_REDIRECT = os.environ.get("SECURE_SSL_REDIRECT", "False").lower() == "true"
SESSION_COOKIE_SECURE = True
CSRF_COOKIE_SECURE = True
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
SECURE_HSTS_SECONDS = 31536000
SECURE_HSTS_INCLUDE_SUBDOMAINS = True
