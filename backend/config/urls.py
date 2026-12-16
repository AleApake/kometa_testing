import logging

from django.conf import settings
from django.db import connections
from django.urls import path, re_path
from django.views.static import serve
from drf_spectacular.views import SpectacularAPIView, SpectacularRedocView, SpectacularSwaggerView
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.views import (
    BootstrapAdminView,
    BootstrapStatusView,
    ChangePasswordView,
    LoginView,
    LogoutView,
    MePreferencesView,
    MeView,
    RefreshView,
    UserActivityView,
    UserDetailView,
    UserListCreateView,
    UserResetPasswordView,
)
from apps.analytics.views import (
    AnalyticsExportPDFView,
    AnalyticsExportXLSXView,
    AnalyticsOverviewView,
)
from apps.approvals.views import PublicQRVerifyView
from apps.archives.views import ArchiveListView
from apps.calendar.views import (
    CalendarEventListView,
    FacilityBookingListView,
    FacilityConflictCheckView,
    FacilityDetailView,
    FacilityListCreateView,
)
from apps.letters.views import (
    LetterAttachmentDownloadView,
    LetterAttachmentUploadView,
    LetterDecideView,
    LetterDetailView,
    LetterListCreateView,
    LetterPDFDownloadView,
    LetterRemindView,
    LetterSubmitView,
)
from apps.notifications.views import (
    AuditLogListView,
    EmailLogListView,
    EmailLogRetryView,
    NotificationListView,
    NotificationReadAllView,
    NotificationReadView,
)
from apps.officials.views import (
    OfficialDetailView,
    OfficialHandledLettersView,
    OfficialListCreateView,
    UnitDetailView,
    UnitListCreateView,
)
from apps.organizations.views import (
    OrganizationDetailView,
    OrganizationListCreateView,
    OrganizationMemberCreateView,
    OrganizationMemberDetailView,
)
from apps.templates.views import TemplateDetailView, TemplateListCreateView
from apps.workflows.views import WorkflowListView, WorkflowOrgUpdateView


logger = logging.getLogger("kometa.health")


class HealthCheckView(APIView):
    permission_classes = [permissions.AllowAny]

    def get(self, request):
        try:
            with connections["default"].cursor() as cur:
                cur.execute("SELECT 1")
            db_ok = True
        except Exception:
            logger.exception("Database health check failed")
            return Response(
                {
                    "status": "unhealthy",
                    "database": False,
                    "detail": "Layanan basis data sedang tidak tersedia.",
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        return Response(
            {
                "status": "ok",
                "database": db_ok,
                "engine": connections["default"].vendor,
            }
        )


urlpatterns = [
    path("api/health/", HealthCheckView.as_view(), name="health-check"),
    path("api/schema/", SpectacularAPIView.as_view(), name="schema"),
    path("api/docs/", SpectacularSwaggerView.as_view(url_name="schema"), name="swagger-ui"),
    path("api/redoc/", SpectacularRedocView.as_view(url_name="schema"), name="redoc"),
    # Auth, First-Run Bootstrap & Profile
    path("api/auth/bootstrap-status/", BootstrapStatusView.as_view(), name="auth-bootstrap-status"),
    path("api/auth/bootstrap-admin/", BootstrapAdminView.as_view(), name="auth-bootstrap-admin"),
    path("api/auth/login/", LoginView.as_view(), name="auth-login"),
    path("api/auth/refresh/", RefreshView.as_view(), name="auth-refresh"),
    path("api/auth/logout/", LogoutView.as_view(), name="auth-logout"),
    path("api/auth/me/", MeView.as_view(), name="auth-me"),
    path("api/auth/me/preferences/", MePreferencesView.as_view(), name="auth-me-prefs"),
    path("api/auth/change-password/", ChangePasswordView.as_view(), name="auth-change-pw"),
    # Users
    path("api/users/", UserListCreateView.as_view(), name="users-list"),
    path("api/users/<str:slug>/", UserDetailView.as_view(), name="users-detail"),
    path("api/users/<str:slug>/reset-password/", UserResetPasswordView.as_view(), name="users-reset-pw"),
    path("api/users/<str:slug>/activity/", UserActivityView.as_view(), name="users-activity"),
    # Units & Officials
    path("api/units/", UnitListCreateView.as_view(), name="units-list"),
    path("api/units/<str:slug>/", UnitDetailView.as_view(), name="units-detail"),
    path("api/officials/", OfficialListCreateView.as_view(), name="officials-list"),
    path("api/officials/<str:slug>/", OfficialDetailView.as_view(), name="officials-detail"),
    path("api/officials/<str:slug>/letters/", OfficialHandledLettersView.as_view(), name="officials-letters"),
    # Organizations & Members
    path("api/organizations/", OrganizationListCreateView.as_view(), name="orgs-list"),
    path("api/organizations/<str:slug>/", OrganizationDetailView.as_view(), name="orgs-detail"),
    path("api/organizations/<str:slug>/members/", OrganizationMemberCreateView.as_view(), name="org-members-add"),
    path("api/organizations/<str:slug>/members/<int:member_id>/", OrganizationMemberDetailView.as_view(), name="org-members-detail"),
    # Templates
    path("api/templates/", TemplateListCreateView.as_view(), name="templates-list"),
    path("api/templates/<str:slug>/", TemplateDetailView.as_view(), name="templates-detail"),
    # Workflows
    path("api/workflows/", WorkflowListView.as_view(), name="workflows-list"),
    path("api/workflows/<str:org_slug>/", WorkflowOrgUpdateView.as_view(), name="workflows-update"),
    # Letters, Attachments, Decisions, PDF
    path("api/letters/", LetterListCreateView.as_view(), name="letters-list"),
    path("api/letters/<str:slug>/", LetterDetailView.as_view(), name="letters-detail"),
    path("api/letters/<str:slug>/submit/", LetterSubmitView.as_view(), name="letters-submit"),
    path("api/letters/<str:slug>/decide/", LetterDecideView.as_view(), name="letters-decide"),
    path("api/letters/<str:slug>/remind/", LetterRemindView.as_view(), name="letters-remind"),
    path("api/letters/<str:slug>/attachments/", LetterAttachmentUploadView.as_view(), name="letters-att-upload"),
    path("api/letters/<str:slug>/attachments/<int:att_id>/download/", LetterAttachmentDownloadView.as_view(), name="letters-att-dl"),
    path("api/letters/<str:slug>/pdf/", LetterPDFDownloadView.as_view(), name="letters-pdf"),
    # Archives, Verify, Notifications, Email Logs, Calendar, Analytics
    path("api/archives/", ArchiveListView.as_view(), name="archives-list"),
    path("api/verify/<str:token>/", PublicQRVerifyView.as_view(), name="public-qr-verify"),
    path("api/notifications/", NotificationListView.as_view(), name="notifications-list"),
    path("api/notifications/read-all/", NotificationReadAllView.as_view(), name="notifications-read-all"),
    path("api/notifications/<int:pk>/read/", NotificationReadView.as_view(), name="notifications-read"),
    path("api/email-logs/", EmailLogListView.as_view(), name="email-logs-list"),
    path("api/email-logs/<int:pk>/retry/", EmailLogRetryView.as_view(), name="email-logs-retry"),
    path("api/audit-logs/", AuditLogListView.as_view(), name="audit-logs-list"),
    path("api/facilities/", FacilityListCreateView.as_view(), name="facilities-list"),
    path("api/facilities/check-conflict/", FacilityConflictCheckView.as_view(), name="facilities-check-conflict"),
    path("api/facilities/<int:pk>/", FacilityDetailView.as_view(), name="facilities-detail"),
    path("api/facility-bookings/", FacilityBookingListView.as_view(), name="facility-bookings-list"),
    path("api/calendar/events/", CalendarEventListView.as_view(), name="calendar-events"),
    path("api/analytics/overview/", AnalyticsOverviewView.as_view(), name="analytics-overview"),
    path("api/analytics/export/pdf/", AnalyticsExportPDFView.as_view(), name="analytics-pdf"),
    path("api/analytics/export/xlsx/", AnalyticsExportXLSXView.as_view(), name="analytics-xlsx"),
    # Public organization logos served safely even when DEBUG=False behind Cloudflare Tunnel.
    # Letter attachments stay strictly behind authenticated /api/letters/<slug>/attachments/<id>/download/.
    re_path(
        r"^media/org_logos/(?P<path>.*)$",
        serve,
        {"document_root": settings.MEDIA_ROOT / "org_logos"},
    ),
]
