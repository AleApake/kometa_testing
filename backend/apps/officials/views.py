from django.db.models import ProtectedError, Q
from rest_framework import generics, permissions, serializers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import IsAdminRole
from apps.letters.models import Letter
from apps.notifications.services import record_audit
from apps.officials.models import CampusOfficial, CampusUnit


class CampusUnitSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="slug", read_only=True)

    class Meta:
        model = CampusUnit
        fields = ["id", "slug", "name", "code", "kind", "is_active"]


class CampusOfficialSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="slug", read_only=True)
    unitId = serializers.SlugRelatedField(
        source="unit", slug_field="slug", queryset=CampusUnit.objects.all(), allow_null=True, required=False
    )
    unit = serializers.CharField(source="unit.name", read_only=True, default="")
    authorities = serializers.ListField(
        child=serializers.CharField(max_length=120), required=False, default=list
    )

    class Meta:
        model = CampusOfficial
        fields = [
            "id",
            "slug",
            "name",
            "title",
            "unit",
            "unitId",
            "nip",
            "email",
            "tahap",
            "authorities",
            "is_active",
        ]


class UnitListCreateView(generics.ListCreateAPIView):
    serializer_class = CampusUnitSerializer
    queryset = CampusUnit.objects.order_by("id")

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAdminRole()]
        return [permissions.IsAuthenticated()]

    def perform_create(self, serializer):
        unit = serializer.save()
        record_audit(self.request.user, None, "CREATE_UNIT", "CampusUnit", unit.slug, {"name": unit.name}, self.request)


class UnitDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = CampusUnitSerializer
    lookup_field = "slug"
    queryset = CampusUnit.objects.all()

    def get_permissions(self):
        if self.request.method in ("PUT", "PATCH", "DELETE"):
            return [IsAdminRole()]
        return [permissions.IsAuthenticated()]

    def perform_update(self, serializer):
        unit = serializer.save()
        record_audit(self.request.user, None, "UPDATE_UNIT", "CampusUnit", unit.slug, {"name": unit.name}, self.request)

    def destroy(self, request, *args, **kwargs):
        unit = self.get_object()
        if unit.officials.exists() or unit.organizations.exists():
            return Response(
                {
                    "detail": "Unit/Fakultas masih digunakan oleh data Pejabat atau Organisasi KBOM. Hapus atau pindahkan relasinya terlebih dahulu."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            slug = unit.slug
            unit.delete()
            record_audit(request.user, None, "DELETE_UNIT", "CampusUnit", slug, {}, request)
            return Response(status=status.HTTP_204_NO_CONTENT)
        except ProtectedError:
            return Response(
                {"detail": "Unit masih memiliki relasi aktif dan tidak dapat dihapus."},
                status=status.HTTP_400_BAD_REQUEST,
            )


class OfficialListCreateView(generics.ListCreateAPIView):
    serializer_class = CampusOfficialSerializer

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAdminRole()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        qs = CampusOfficial.objects.select_related("unit").order_by("id")
        search = (self.request.query_params.get("search") or "").strip()
        if search:
            qs = qs.filter(
                Q(name__icontains=search)
                | Q(title__icontains=search)
                | Q(nip__icontains=search)
                | Q(email__icontains=search)
            )
        return qs

    def perform_create(self, serializer):
        off = serializer.save()
        record_audit(self.request.user, None, "CREATE_OFFICIAL", "CampusOfficial", off.slug, {"name": off.name}, self.request)


class OfficialDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = CampusOfficialSerializer
    lookup_field = "slug"
    queryset = CampusOfficial.objects.select_related("unit")

    def get_permissions(self):
        if self.request.method in ("PUT", "PATCH", "DELETE"):
            return [IsAdminRole()]
        return [permissions.IsAuthenticated()]

    def perform_update(self, serializer):
        off = serializer.save()
        record_audit(self.request.user, None, "UPDATE_OFFICIAL", "CampusOfficial", off.slug, {"is_active": off.is_active}, self.request)

    def destroy(self, request, *args, **kwargs):
        off = self.get_object()
        if (
            off.workflow_assignments.exists()
            or off.decisions.exists()
            or off.targeted_letters.exists()
            or off.accounts.exists()
        ):
            return Response(
                {
                    "detail": "Pejabat masih terikat dengan akun pengguna, alur persetujuan, atau histori surat. Nonaktifkan pejabat sebagai gantinya."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        slug = off.slug
        off.delete()
        record_audit(request.user, None, "DELETE_OFFICIAL", "CampusOfficial", slug, {}, request)
        return Response(status=status.HTTP_204_NO_CONTENT)


class OfficialHandledLettersView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, slug):
        off = generics.get_object_or_404(CampusOfficial, slug=slug)
        letters = (
            Letter.objects.filter(
                Q(approval_instance__steps__decisions__official_id=off.id)
                | Q(target_official_id=off.id)
            )
            .select_related("org", "template")
            .distinct()
            .order_by("-created_at")[:100]
        )
        return Response(
            [
                {
                    "id": l.slug,
                    "nomor": l.nomor,
                    "subject": l.subject,
                    "status": l.status,
                    "orgName": l.org.name,
                    "orgShort": l.org.short,
                    "templateName": l.template.name,
                    "createdAt": l.created_at.isoformat(),
                }
                for l in letters
            ]
        )
