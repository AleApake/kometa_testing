from django.db import transaction
from rest_framework import serializers
from apps.accounts.models import Role, User, UserOrganizationMembership


class UserOrgMembershipSerializer(serializers.ModelSerializer):
    orgId = serializers.SlugRelatedField(source="org", slug_field="slug", read_only=True)
    orgName = serializers.CharField(source="org.name", read_only=True)
    orgShort = serializers.CharField(source="org.short", read_only=True)

    class Meta:
        model = UserOrganizationMembership
        fields = ["id", "orgId", "orgName", "orgShort", "kbom_role", "position_title", "is_primary"]


class UserOrgMembershipInputSerializer(serializers.Serializer):
    orgId = serializers.CharField()
    kbom_role = serializers.ChoiceField(choices=User.KBOM_CHOICES, required=False, default="")
    position_title = serializers.CharField(required=False, allow_blank=True, default="")
    is_primary = serializers.BooleanField(required=False, default=False)


class UserSerializer(serializers.ModelSerializer):
    role = serializers.CharField(source="role.code", read_only=True)
    role_code = serializers.ChoiceField(choices=Role.CHOICES, write_only=True, required=False)
    org_id = serializers.SlugRelatedField(
        source="org", slug_field="slug", read_only=True
    )
    org_slug = serializers.CharField(write_only=True, required=False, allow_blank=True, allow_null=True)
    official_id = serializers.SlugRelatedField(
        source="official", slug_field="slug", read_only=True
    )
    official_slug = serializers.CharField(write_only=True, required=False, allow_blank=True, allow_null=True)
    memberships = UserOrgMembershipSerializer(source="org_memberships", many=True, read_only=True)
    memberships_input = UserOrgMembershipInputSerializer(many=True, write_only=True, required=False)
    password = serializers.CharField(write_only=True, required=False, min_length=8)

    class Meta:
        model = User
        fields = [
            "id",
            "slug",
            "email",
            "full_name",
            "role",
            "role_code",
            "kbom_role",
            "org_id",
            "org_slug",
            "official_id",
            "official_slug",
            "memberships",
            "memberships_input",
            "theme",
            "lang",
            "notif_prefs",
            "is_active",
            "created_at",
            "password",
        ]
        read_only_fields = ["id", "slug", "created_at"]

    def _sync_memberships(self, user: User, memberships_data):
        from apps.organizations.models import Organization

        if memberships_data is None:
            if user.org_id:
                UserOrganizationMembership.objects.update_or_create(
                    user=user,
                    org=user.org,
                    defaults={
                        "kbom_role": user.kbom_role or "",
                        "position_title": dict(User.KBOM_CHOICES).get(user.kbom_role or "", ""),
                        "is_primary": True,
                    },
                )
            return

        user.org_memberships.all().delete()
        primary_org = None
        primary_role = ""
        for idx, item in enumerate(memberships_data):
            org = Organization.objects.filter(slug=item["orgId"]).first()
            if not org:
                continue
            is_pri = bool(item.get("is_primary")) or (idx == 0 and not any(m.get("is_primary") for m in memberships_data))
            kr = item.get("kbom_role") or ""
            UserOrganizationMembership.objects.update_or_create(
                user=user,
                org=org,
                defaults={
                    "kbom_role": kr,
                    "position_title": item.get("position_title") or "",
                    "is_primary": is_pri,
                },
            )
            if is_pri or primary_org is None:
                primary_org = org
                primary_role = kr

        user.org = primary_org
        if primary_role:
            user.kbom_role = primary_role
        elif primary_org is None and user.role_code != Role.KBOM:
            user.kbom_role = ""
        user.save(update_fields=["org", "kbom_role"])

    @transaction.atomic
    def create(self, validated_data):
        from apps.organizations.models import Organization
        from apps.officials.models import CampusOfficial

        role_code = validated_data.pop("role_code", Role.KBOM)
        org_slug = validated_data.pop("org_slug", None)
        off_slug = validated_data.pop("official_slug", None)
        memberships_data = validated_data.pop("memberships_input", None)
        password = validated_data.pop("password", None)
        if not password:
            raise serializers.ValidationError({"password": "Kata sandi wajib diisi."})

        role_obj, _ = Role.objects.get_or_create(
            code=role_code,
            defaults={"name": dict(Role.CHOICES).get(role_code, role_code.title())},
        )
        org = Organization.objects.filter(slug=org_slug).first() if org_slug else None
        official = CampusOfficial.objects.filter(slug=off_slug).first() if off_slug else None

        user = User.objects.create_user(
            role=role_obj,
            org=org,
            official=official,
            password=password,
            **validated_data,
        )
        self._sync_memberships(user, memberships_data)
        return user

    @transaction.atomic
    def update(self, instance, validated_data):
        from apps.organizations.models import Organization
        from apps.officials.models import CampusOfficial

        role_code = validated_data.pop("role_code", None)
        org_slug = validated_data.pop("org_slug", None)
        off_slug = validated_data.pop("official_slug", None)
        memberships_data = validated_data.pop("memberships_input", None)
        password = validated_data.pop("password", None)

        if role_code:
            role_obj, _ = Role.objects.get_or_create(
                code=role_code,
                defaults={"name": dict(Role.CHOICES).get(role_code, role_code.title())},
            )
            instance.role = role_obj
        if org_slug is not None:
            instance.org = Organization.objects.filter(slug=org_slug).first() if org_slug else None
        if off_slug is not None:
            instance.official = CampusOfficial.objects.filter(slug=off_slug).first() if off_slug else None

        for attr, val in validated_data.items():
            setattr(instance, attr, val)
        if password:
            instance.set_password(password)
        instance.save()
        if memberships_data is not None or org_slug is not None:
            self._sync_memberships(instance, memberships_data)
        return instance
