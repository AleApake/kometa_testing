from rest_framework.permissions import BasePermission
from apps.accounts.models import Role, UserOrganizationMembership


def user_org_ids(user) -> set[int]:
    ids = set()
    if getattr(user, "org_id", None):
        ids.add(user.org_id)
    if getattr(user, "id", None):
        ids.update(
            UserOrganizationMembership.objects.filter(user_id=user.id).values_list("org_id", flat=True)
        )
    return ids


def user_kbom_role_for_org(user, org_id: int) -> str:
    if getattr(user, "id", None) and org_id:
        mem = UserOrganizationMembership.objects.filter(user_id=user.id, org_id=org_id).first()
        if mem and mem.kbom_role:
            return mem.kbom_role
    if getattr(user, "org_id", None) == org_id:
        return user.kbom_role or "sekretaris"
    return user.kbom_role or "sekretaris"


class IsAdminRole(BasePermission):
    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and request.user.is_active
            and request.user.role_code == Role.ADMIN
        )


class IsKBOMRole(BasePermission):
    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and request.user.is_active
            and request.user.role_code == Role.KBOM
        )


class IsKBOMSekretaris(BasePermission):
    def has_permission(self, request, view):
        if not (
            request.user
            and request.user.is_authenticated
            and request.user.is_active
            and request.user.role_code == Role.KBOM
        ):
            return False
        if (request.user.kbom_role or "sekretaris") == "sekretaris":
            return True
        return UserOrganizationMembership.objects.filter(
            user_id=request.user.id, kbom_role="sekretaris"
        ).exists()


class IsPejabatRole(BasePermission):
    def has_permission(self, request, view):
        return bool(
            request.user
            and request.user.is_authenticated
            and request.user.is_active
            and request.user.role_code == Role.PEJABAT
        )


def can_view_letter(user, letter) -> bool:
    if not user or not user.is_authenticated or not user.is_active:
        return False
    if user.role_code == Role.ADMIN:
        return True
    if user.role_code == Role.KBOM:
        if letter.org_id not in user_org_ids(user):
            return False
        kr = user_kbom_role_for_org(user, letter.org_id)
        if kr == "ketupel":
            if letter.ketupel_user_id == user.id:
                return True
            if hasattr(letter, "approval_instance"):
                return letter.approval_instance.steps.filter(
                    decisions__kbom_user_id=user.id
                ).exists()
            return False
        return True
    if user.role_code == Role.PEJABAT and user.official_id:
        if letter.target_official_id == user.official_id and letter.status == "SELESAI":
            return True
        if hasattr(letter, "approval_instance"):
            return letter.approval_instance.steps.filter(
                decisions__official_id=user.official_id
            ).exists()
        return False
    return False


def can_edit_organization(user, org) -> bool:
    if not user or not user.is_authenticated or not user.is_active:
        return False
    if user.role_code == Role.ADMIN:
        return True
    if user.role_code != Role.KBOM:
        return False
    if org.id not in user_org_ids(user):
        return False
    return user_kbom_role_for_org(user, org.id) == "ketua"
