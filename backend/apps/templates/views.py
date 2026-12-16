from django.db import transaction
from django.db.models import ProtectedError, Q
from rest_framework import generics, permissions, serializers, status
from rest_framework.response import Response

from apps.accounts.permissions import IsAdminRole
from apps.notifications.services import record_audit
from apps.templates.models import LetterTemplate, TemplateField


class TemplateFieldSerializer(serializers.ModelSerializer):
    req = serializers.IntegerField(source="is_required", required=False)
    type = serializers.CharField(source="field_type", required=False)
    options = serializers.CharField(source="options_csv", required=False, allow_blank=True)

    class Meta:
        model = TemplateField
        fields = ["id", "kind", "label", "type", "req", "options", "sort_order"]


class LetterTemplateSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="slug", read_only=True)
    slug = serializers.CharField(required=False, allow_blank=True)
    desc = serializers.CharField(source="description", allow_blank=True, required=False)
    body = serializers.CharField(source="default_body", allow_blank=True, required=False)
    target = serializers.CharField(source="target_summary", allow_blank=True, required=False)
    active = serializers.BooleanField(source="is_active", required=False)
    uploadName = serializers.CharField(source="upload_name", allow_blank=True, required=False)
    uploadSize = serializers.IntegerField(source="upload_size", required=False)
    allowedCategories = serializers.ListField(
        source="allowed_categories", child=serializers.CharField(max_length=24), required=False, default=list
    )
    layoutConfig = serializers.JSONField(source="layout_config", required=False, default=dict)
    questions = serializers.SerializerMethodField()
    fields = serializers.SerializerMethodField(method_name="fetch_custom_fields")
    questions_input = TemplateFieldSerializer(many=True, write_only=True, required=False)
    fields_input = TemplateFieldSerializer(many=True, write_only=True, required=False)

    class Meta:
        model = LetterTemplate
        fields = [
            "id",
            "slug",
            "name",
            "code",
            "active",
            "target",
            "desc",
            "body",
            "uploadName",
            "uploadSize",
            "allowedCategories",
            "layoutConfig",
            "questions",
            "fields",
            "questions_input",
            "fields_input",
        ]

    def get_questions(self, obj):
        qs = obj.template_fields.filter(kind=TemplateField.KIND_QUESTION).order_by("sort_order", "id")
        return TemplateFieldSerializer(qs, many=True).data

    def fetch_custom_fields(self, obj):
        qs = obj.template_fields.filter(kind=TemplateField.KIND_FIELD).order_by("sort_order", "id")
        return TemplateFieldSerializer(qs, many=True).data

    def _sync_fields(self, tpl, q_list, f_list):
        if q_list is None and f_list is None:
            return
        if q_list is not None:
            tpl.template_fields.filter(kind=TemplateField.KIND_QUESTION).delete()
            for idx, item in enumerate(q_list):
                TemplateField.objects.create(
                    template=tpl,
                    kind=TemplateField.KIND_QUESTION,
                    label=item.get("label", ""),
                    field_type=item.get("field_type", "text"),
                    is_required=bool(item.get("is_required", False)),
                    options_csv=item.get("options_csv", ""),
                    sort_order=idx,
                )
        if f_list is not None:
            tpl.template_fields.filter(kind=TemplateField.KIND_FIELD).delete()
            for idx, item in enumerate(f_list):
                TemplateField.objects.create(
                    template=tpl,
                    kind=TemplateField.KIND_FIELD,
                    label=item.get("label", ""),
                    field_type=item.get("field_type", "text"),
                    is_required=bool(item.get("is_required", False)),
                    options_csv=item.get("options_csv", ""),
                    sort_order=idx,
                )

    @transaction.atomic
    def create(self, validated_data):
        q_list = validated_data.pop("questions_input", [])
        f_list = validated_data.pop("fields_input", [])
        tpl = super().create(validated_data)
        self._sync_fields(tpl, q_list, f_list)
        return tpl

    @transaction.atomic
    def update(self, instance, validated_data):
        q_list = validated_data.pop("questions_input", None)
        f_list = validated_data.pop("fields_input", None)
        tpl = super().update(instance, validated_data)
        self._sync_fields(tpl, q_list, f_list)
        return tpl


class TemplateListCreateView(generics.ListCreateAPIView):
    serializer_class = LetterTemplateSerializer

    def get_permissions(self):
        if self.request.method == "POST":
            return [IsAdminRole()]
        return [permissions.IsAuthenticated()]

    def get_queryset(self):
        qs = LetterTemplate.objects.prefetch_related("template_fields").order_by("id")
        active = self.request.query_params.get("active")
        search = (self.request.query_params.get("search") or "").strip()
        if active in ("true", "false"):
            qs = qs.filter(is_active=(active == "true"))
        if search:
            qs = qs.filter(Q(name__icontains=search) | Q(code__icontains=search) | Q(description__icontains=search))
        return qs

    def list(self, request, *args, **kwargs):
        category = (request.query_params.get("category") or "").strip()
        queryset = self.filter_queryset(self.get_queryset())
        if category:
            filtered = [
                tpl for tpl in queryset
                if not tpl.allowed_categories or category in tpl.allowed_categories
            ]
            page = self.paginate_queryset(filtered)
            if page is not None:
                ser = self.get_serializer(page, many=True)
                return self.get_paginated_response(ser.data)
            return Response(self.get_serializer(filtered, many=True).data)
        return super().list(request, *args, **kwargs)

    def perform_create(self, serializer):
        tpl = serializer.save()
        record_audit(self.request.user, None, "CREATE_TEMPLATE", "LetterTemplate", tpl.slug, {"name": tpl.name}, self.request)


class TemplateDetailView(generics.RetrieveUpdateDestroyAPIView):
    serializer_class = LetterTemplateSerializer
    lookup_field = "slug"
    queryset = LetterTemplate.objects.prefetch_related("template_fields")

    def get_permissions(self):
        if self.request.method in ("PUT", "PATCH", "DELETE"):
            return [IsAdminRole()]
        return [permissions.IsAuthenticated()]

    def perform_update(self, serializer):
        tpl = serializer.save()
        record_audit(self.request.user, None, "UPDATE_TEMPLATE", "LetterTemplate", tpl.slug, {}, self.request)

    def destroy(self, request, *args, **kwargs):
        tpl = self.get_object()
        if tpl.letters.exists():
            return Response(
                {
                    "detail": "Template masih digunakan pada surat yang tersimpan. Nonaktifkan template sebagai gantinya."
                },
                status=status.HTTP_400_BAD_REQUEST,
            )
        try:
            slug = tpl.slug
            tpl.delete()
            record_audit(request.user, None, "DELETE_TEMPLATE", "LetterTemplate", slug, {}, request)
            return Response(status=status.HTTP_204_NO_CONTENT)
        except ProtectedError:
            return Response(
                {"detail": "Template masih direferensikan oleh data surat."},
                status=status.HTTP_400_BAD_REQUEST,
            )
