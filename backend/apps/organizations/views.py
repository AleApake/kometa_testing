from django.core.exceptions import PermissionDenied
from django.db.models import ProtectedError, Q
from rest_framework import generics, permissions, serializers, status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import User
from apps.accounts.permissions import IsAdminRole, can_edit_organization
from apps.notifications.services import record_audit
from apps.officials.models import CampusUnit
from apps.organizations.models import Organization, OrganizationCategory, OrganizationMember


class OrganizationMemberSerializer(serializers.ModelSerializer):
    role = serializers.CharField(source="member_role")
    userId = serializers.SlugRelatedField(
        source="user", slug_field="slug", queryset=User.objects.all(), allow_null=True, required=False
    )

    class Meta:
        model = OrganizationMember
        fields = ["id", "name", "role", "nim", "phone", "email", "userId"]


class OrganizationSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="slug", read_only=True)
    slug = serializers.CharField(required=False, allow_blank=True)
    category = serializers.SlugRelatedField(
        slug_field="code", queryset=OrganizationCategory.objects.all()
    )
    facultyUnitId = serializers.SlugRelatedField(
        source="faculty_unit", slug_field="slug", queryset=CampusUnit.objects.all(), allow_null=True, required=False
    )
    orgScope = serializers.ChoiceField(
        source="org_scope", choices=Organization.SCOPE_CHOICES, required=False
    )
    periodeKepengurusan = serializers.CharField(
        source="periode_kepengurusan", required=False, allow_blank=True
    )
    secretaryUserId = serializers.SlugRelatedField(
        source="secretary_user", slug_field="slug", queryset=User.objects.all(), allow_null=True, required=False
    )
    secretaryName = serializers.CharField(
        source="secretary_user.full_name", read_only=True, default=""
    )
    members = OrganizationMemberSerializer(many=True, read_only=True)
    logoUrl = serializers.SerializerMethodField()

    class Meta:
        model = Organization
        fields = [
            "id",
            "slug",
            "name",
            "short",
            "code",
            "orgScope",
            "periodeKepengurusan",
            "secretaryUserId",
            "secretaryName",
            "category",
            "facultyUnitId",
            "email",
            "address",
            "phone",
            "logoUrl",
            "is_active",
            "members",
        ]

    def get_logoUrl(self, obj):
        if obj.logo:
            req = self.context.get("request")
            if req:
                return req.build_absolute_uri(obj.logo.url)
            return obj.logo.url
        return None

    def create(self, validated_data):
        if "org_scope" not in validated_data or not validated_data.get("org_scope"):
            cat = validated_data.get("category")
            validated_data["org_scope"] = "UKM" if (cat and cat.code == "UKM") else "ORM"
        return super().create(validated_data)


class OrganizationListCreateView(generics.ListCreateAPIView):
    serializer_class = OrganizationSerializer

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAdminRole()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        qs = (
            Organization.objects.select_related("category", "faculty_unit", "secretary_user")
            .prefetch_related("members__user")
            .order_by("id")
        )
        cat = self.request.query_params.get("category")
        search = (self.request.query_params.get("search") or "").strip()
        if cat:
            qs = qs.filter(category__code=cat)
        if search:
            qs = qs.filter(Q(name__icontains=search) | Q(short__icontains=search) | Q(code__icontains=search))
        return qs

    def perform_create(self, serializer):
        org = serializer.save()
        record_audit(self.request.user, None, "CREATE_ORG", "Organization", org.slug, {"name": org.name}, self.request)


class OrganizationDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = OrganizationSerializer
    lookup_field = "slug"
    parser_classes = [JSONParser, MultiPartParser, FormParser]
    queryset = Organization.objects.select_related("category", "faculty_unit", "secretary_user").prefetch_related("members__user")

    def perform_update(self, serializer):
        org = self.get_object()
        if not can_edit_organization(self.request.user, org):
            raise PermissionDenied("Hanya Admin atau Ketua Umum organisasi yang dapat mengubah profil organisasi.")
        logo_file = self.request.FILES.get("logo")
        if logo_file:
            if logo_file.size > 2 * 1024 * 1024:
                raise serializers.ValidationError({"logo": "Ukuran logo maksimal 2 MB."})
            ext = (logo_file.name.rsplit(".", 1)[-1] if "." in logo_file.name else "").lower()
            if ext not in ("png", "jpg", "jpeg", "webp"):
                raise serializers.ValidationError({"logo": "Format logo harus PNG, JPG, atau WEBP."})
            org.logo = logo_file
        updated = serializer.save()
        record_audit(self.request.user, None, "UPDATE_ORG", "Organization", updated.slug, {}, self.request)

    def destroy(self, request, *args, **kwargs):
        if request.user.role_code != "admin":
            raise PermissionDenied("Hanya Admin yang dapat menghapus atau menonaktifkan organisasi.")
        org = self.get_object()
        mode = request.query_params.get("mode", "auto")
        if mode == "deactivate":
            org.is_active = False
            org.save(update_fields=["is_active"])
            record_audit(request.user, None, "DEACTIVATE_ORG", "Organization", org.slug, {}, request)
            return Response(status=status.HTTP_204_NO_CONTENT)
        if org.letters.exists() or org.users.exists():
            return Response(
                {
                    "detail": "Organisasi masih memiliki surat atau akun pengguna terhubung. Nonaktifkan organisasi sebagai gantinya."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            slug = org.slug
            org.delete()
            record_audit(request.user, None, "DELETE_ORG", "Organization", slug, {}, request)
            return Response(status=status.HTTP_204_NO_CONTENT)
        except ProtectedError:
            return Response(
                {"detail": "Organisasi masih memiliki relasi surat aktif sehingga tidak dapat dihapus permanen."},
                status=status.HTTP_400_BAD_REQUEST,
            )


class OrganizationMemberCreateView(APIView):
    def post(self, request, slug):
        org = generics.get_object_or_404(Organization, slug=slug)
        if not can_edit_organization(request.user, org):
            raise PermissionDenied("Hanya Admin atau Ketua Umum organisasi yang dapat mengelola anggota.")
        ser = OrganizationMemberSerializer(data=request.data)
        ser.is_valid(raise_exception=True)
        member = ser.save(org=org)
        return Response(OrganizationMemberSerializer(member).data, status=status.HTTP_201_CREATED)


class OrganizationMemberDetailView(APIView):
    def patch(self, request, slug, member_id):
        org = generics.get_object_or_404(Organization, slug=slug)
        if not can_edit_organization(request.user, org):
            raise PermissionDenied("Tidak berwenang.")
        member = generics.get_object_or_404(OrganizationMember, id=member_id, org=org)
        ser = OrganizationMemberSerializer(member, data=request.data, partial=True)
        ser.is_valid(raise_exception=True)
        ser.save()
        return Response(ser.data)

    def delete(self, request, slug, member_id):
        org = generics.get_object_or_404(Organization, slug=slug)
        if not can_edit_organization(request.user, org):
            raise PermissionDenied("Tidak berwenang.")
        member = generics.get_object_or_404(OrganizationMember, id=member_id, org=org)
        member.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
