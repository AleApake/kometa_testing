from django.conf import settings
from django.db.models import Q
from django.shortcuts import get_object_or_404
from rest_framework import generics, permissions, serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import Role
from apps.accounts.permissions import IsAdminRole
from apps.notifications.models import AuditLog, EmailLog, Notification
from apps.notifications.tasks import send_email_log_task


class NotificationSerializer(serializers.ModelSerializer):
    letterId = serializers.CharField(source="letter.slug", read_only=True, default=None)
    read = serializers.BooleanField(source="is_read")
    at = serializers.DateTimeField(source="created_at")

    class Meta:
        model = Notification
        fields = ["id", "title", "message", "channels", "route_target", "letterId", "read", "at"]


class EmailLogSerializer(serializers.ModelSerializer):
    letterId = serializers.CharField(source="letter.slug", read_only=True, default=None)
    nomor = serializers.CharField(source="letter.nomor", read_only=True, default=None)

    class Meta:
        model = EmailLog
        fields = [
            "id",
            "idempotency_key",
            "letterId",
            "nomor",
            "recipient_email",
            "event_type",
            "subject",
            "status",
            "retry_count",
            "error_message",
            "sent_at",
            "created_at",
        ]


def _user_notif_qs(user):
    if user.role_code == Role.ADMIN:
        return Notification.objects.all()
    if user.role_code == Role.PEJABAT and user.official_id:
        return Notification.objects.filter(Q(recipient_user=user) | Q(recipient_official_id=user.official_id))
    return Notification.objects.filter(Q(recipient_user=user) | Q(recipient_org_id=user.org_id))


class NotificationListView(generics.ListAPIView):
    serializer_class = NotificationSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        return _user_notif_qs(self.request.user).select_related("letter").order_by("-created_at", "-id")


class NotificationReadView(APIView):
    def post(self, request, pk):
        notif = get_object_or_404(_user_notif_qs(request.user), pk=pk)
        notif.is_read = True
        notif.save(update_fields=["is_read"])
        return Response({"detail": "Ditandai sudah dibaca."})


class NotificationReadAllView(APIView):
    def post(self, request):
        _user_notif_qs(request.user).filter(is_read=False).update(is_read=True)
        return Response({"detail": "Semua notifikasi ditandai sudah dibaca."})


class EmailLogListView(generics.ListAPIView):
    serializer_class = EmailLogSerializer
    permission_classes = [IsAdminRole]
    queryset = EmailLog.objects.select_related("letter").order_by("-created_at", "-id")


class EmailLogRetryView(APIView):
    permission_classes = [IsAdminRole]

    def post(self, request, pk):
        log = get_object_or_404(EmailLog, pk=pk)
        if log.status == EmailLog.STATUS_SENT:
            return Response({"detail": "Email sudah berstatus SENT."}, status=status.HTTP_400_BAD_REQUEST)
        if getattr(settings, "CELERY_TASK_ALWAYS_EAGER", False):
            send_email_log_task(log.id)
        else:
            try:
                send_email_log_task.delay(log.id)
            except Exception as exc:
                log.status = EmailLog.STATUS_FAILED
                log.retry_count += 1
                log.error_message = f"Queue dispatch error: {exc}"[:1000]
                log.save(update_fields=["status", "retry_count", "error_message"])
                return Response(EmailLogSerializer(log).data, status=status.HTTP_503_SERVICE_UNAVAILABLE)
        log.refresh_from_db()
        return Response(EmailLogSerializer(log).data)


class AuditLogSerializer(serializers.ModelSerializer):
    actorSlug = serializers.CharField(source="actor.slug", read_only=True, default=None)
    actorName = serializers.SerializerMethodField()
    actorEmail = serializers.CharField(source="actor.email", read_only=True, default=None)
    actorRole = serializers.SerializerMethodField()
    entityType = serializers.CharField(source="entity_type", read_only=True)
    entityId = serializers.CharField(source="entity_id", read_only=True)
    letterSlug = serializers.CharField(source="letter.slug", read_only=True, default=None)
    letterNomor = serializers.CharField(source="letter.nomor", read_only=True, default=None)
    letterSubject = serializers.CharField(source="letter.subject", read_only=True, default=None)
    note = serializers.SerializerMethodField()
    ipAddress = serializers.CharField(source="ip_address", read_only=True)
    createdAt = serializers.DateTimeField(source="created_at", read_only=True)

    class Meta:
        model = AuditLog
        fields = [
            "id",
            "actorSlug",
            "actorName",
            "actorEmail",
            "actorRole",
            "action",
            "entityType",
            "entityId",
            "letterSlug",
            "letterNomor",
            "letterSubject",
            "note",
            "ipAddress",
            "status",
            "metadata",
            "createdAt",
        ]

    def get_actorName(self, obj):
        return obj.actor.full_name if obj.actor_id else "Sistem"

    def get_actorRole(self, obj):
        return obj.actor.role.code if obj.actor_id and obj.actor.role_id else None

    def get_note(self, obj):
        meta = obj.metadata or {}
        return meta.get("note") or ""


class AuditLogListView(generics.ListAPIView):
    """Read-only immutable AuditLog feed for Administrator."""
    serializer_class = AuditLogSerializer
    permission_classes = [IsAdminRole]
    pagination_class = None

    def get_queryset(self):
        qs = AuditLog.objects.select_related("actor__role", "letter").order_by("-created_at", "-id")
        action = (self.request.query_params.get("action") or "").strip()
        entity_type = (self.request.query_params.get("entity_type") or "").strip()
        actor = (self.request.query_params.get("actor") or "").strip()
        q = (self.request.query_params.get("q") or "").strip()
        if action:
            qs = qs.filter(action=action)
        if entity_type:
            qs = qs.filter(entity_type=entity_type)
        if actor:
            qs = qs.filter(Q(actor__slug=actor) | Q(actor__email__icontains=actor))
        if q:
            qs = qs.filter(
                Q(action__icontains=q)
                | Q(entity_id__icontains=q)
                | Q(actor__full_name__icontains=q)
                | Q(actor__email__icontains=q)
                | Q(letter__subject__icontains=q)
                | Q(letter__nomor__icontains=q)
            )
        try:
            limit = min(500, max(1, int(self.request.query_params.get("limit", "200"))))
        except ValueError:
            limit = 200
        return qs[:limit]

