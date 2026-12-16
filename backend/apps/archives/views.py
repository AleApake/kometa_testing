from django.db.models import Q
from rest_framework import generics, permissions

from apps.accounts.models import Role
from apps.accounts.permissions import user_org_ids
from apps.letters.models import Letter
from apps.letters.serializers import LetterSerializer


class ArchiveListView(generics.ListAPIView):
    permission_classes = [permissions.IsAuthenticated]
    serializer_class = LetterSerializer

    def get_queryset(self):
        user = self.request.user
        qs = (
            Letter.objects.filter(status__in=[Letter.STATUS_SELESAI, Letter.STATUS_DITOLAK])
            .select_related("org__category", "template", "created_by", "target_official", "final_verification")
            .prefetch_related(
                "attachments",
                "approval_instance__steps__decisions__official",
                "approval_instance__steps__decisions__kbom_user",
                "approval_instance__steps__decisions__qr_code",
            )
            .order_by("-completed_at", "-updated_at")
        )
        if user.role_code == Role.KBOM:
            qs = qs.filter(org_id__in=user_org_ids(user))
        elif user.role_code == Role.PEJABAT and user.official_id:
            qs = qs.filter(
                Q(approval_instance__steps__decisions__official_id=user.official_id)
                | Q(target_official_id=user.official_id, status=Letter.STATUS_SELESAI)
            ).distinct()
        search = (self.request.query_params.get("search") or "").strip()
        if search:
            qs = qs.filter(Q(subject__icontains=search) | Q(nomor__icontains=search) | Q(org__name__icontains=search))
        return qs
