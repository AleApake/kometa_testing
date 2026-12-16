from django.db import transaction
from django.shortcuts import get_object_or_404
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import IsAdminRole
from apps.notifications.services import record_audit
from apps.officials.models import CampusOfficial
from apps.organizations.models import Organization
from apps.templates.models import LetterTemplate
from apps.workflows.models import (
    ApprovalWorkflow,
    ApprovalWorkflowApprover,
    ApprovalWorkflowStage,
)


def _serialize_org_workflow(org: Organization):
    base_wf = ApprovalWorkflow.objects.filter(
        org=org, template__isnull=True
    ).prefetch_related("stages__approvers__official").first()
    overrides = ApprovalWorkflow.objects.filter(
        org=org, template__isnull=False
    ).select_related("template").prefetch_related("stages__approvers__official")

    stages_out = []
    chain_out = []
    if base_wf:
        for st in base_wf.stages.all().order_by("stage_order", "id"):
            off_slugs = [a.official.slug for a in st.approvers.all().order_by("sort_order", "id")]
            stages_out.append(
                {
                    "id": st.id,
                    "order": st.stage_order,
                    "phase": st.phase,
                    "mode": st.mode,
                    "approvers": off_slugs,
                }
            )
            chain_out.extend(off_slugs)

    by_type = {}
    for ov in overrides:
        ov_stages = []
        for st in ov.stages.all().order_by("stage_order", "id"):
            ov_stages.append(
                {
                    "id": st.id,
                    "order": st.stage_order,
                    "phase": st.phase,
                    "mode": st.mode,
                    "approvers": [a.official.slug for a in st.approvers.all().order_by("sort_order", "id")],
                }
            )
        by_type[ov.template.slug] = {
            "bemU": ov.bemu_override,
            "isActive": ov.is_active,
            "stages": ov_stages,
        }

    return {
        "orgId": org.slug,
        "orgName": org.name,
        "category": org.category.code,
        "isActive": base_wf.is_active if base_wf else False,
        "configured": base_wf is not None and len(stages_out) > 0,
        "allowedTargets": base_wf.allowed_target_ids if base_wf else [],
        "chain": chain_out,
        "stages": stages_out,
        "byType": by_type,
    }


def _validate_stages_complete(stages_in, chain_in, require_complete: bool):
    parsed_stages = []
    if isinstance(stages_in, list) and len(stages_in) > 0:
        for st in stages_in:
            approver_slugs = [s for s in (st.get("approvers") or []) if s]
            if require_complete and not approver_slugs:
                return None, "Setiap tahapan pada alur aktif wajib memiliki minimal 1 pejabat penyetuju."
            offs = list(CampusOfficial.objects.filter(slug__in=approver_slugs))
            off_map = {o.slug: o for o in offs}
            resolved = []
            for slug in approver_slugs:
                off = off_map.get(slug)
                if not off:
                    return None, f"Pejabat '{slug}' tidak ditemukan."
                if require_complete and not off.is_active:
                    return None, f"Pejabat '{off.name}' berstatus nonaktif sehingga alur tidak dapat diaktifkan."
                resolved.append(off)
            parsed_stages.append(
                {
                    "phase": st.get("phase") or "tahap2",
                    "mode": st.get("mode") if st.get("mode") in ("sequential", "parallel") else "sequential",
                    "officials": resolved,
                }
            )
    elif isinstance(chain_in, list) and len(chain_in) > 0:
        for slug in chain_in:
            off = CampusOfficial.objects.filter(slug=slug).first()
            if not off:
                return None, f"Pejabat '{slug}' tidak ditemukan."
            if require_complete and not off.is_active:
                return None, f"Pejabat '{off.name}' berstatus nonaktif sehingga alur tidak dapat diaktifkan."
            parsed_stages.append({"phase": "tahap2", "mode": "sequential", "officials": [off]})

    if require_complete and not parsed_stages:
        return None, "Alur persetujuan tidak dapat diaktifkan dalam kondisi kosong. Tambahkan minimal 1 tahap & pejabat."
    return parsed_stages, None


class WorkflowListView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        orgs = Organization.objects.select_related("category").order_by("id")
        return Response([_serialize_org_workflow(o) for o in orgs])


class WorkflowOrgUpdateView(APIView):
    permission_classes = [IsAdminRole]

    @transaction.atomic
    def put(self, request, org_slug):
        """
        Updates the active workflow configuration for an organization.
        Existing ApprovalInstance snapshots on submitted letters are untouched.
        Forbids activating incomplete workflows (empty stages / missing or inactive officials).
        """
        org = get_object_or_404(Organization.objects.select_related("category"), slug=org_slug)
        allowed_targets = request.data.get("allowedTargets", [])
        is_active = bool(request.data.get("isActive", True))
        stages_in = request.data.get("stages")
        chain_in = request.data.get("chain", [])
        by_type = request.data.get("byType", {})

        parsed_stages, err = _validate_stages_complete(stages_in, chain_in, require_complete=is_active)
        if err:
            return Response({"detail": err}, status=status.HTTP_400_BAD_REQUEST)

        wf, _ = ApprovalWorkflow.objects.get_or_create(
            org=org,
            template=None,
            defaults={"name": f"Alur {org.short}", "category": org.category},
        )
        wf.allowed_target_ids = list(allowed_targets)
        wf.is_active = is_active
        wf.save()

        wf.stages.all().delete()
        for idx, st_data in enumerate(parsed_stages, start=1):
            st = ApprovalWorkflowStage.objects.create(
                workflow=wf,
                stage_order=idx,
                phase=st_data["phase"],
                mode=st_data["mode"],
            )
            for s_idx, off in enumerate(st_data["officials"]):
                ApprovalWorkflowApprover.objects.create(stage=st, official=off, sort_order=s_idx)

        if isinstance(by_type, dict):
            existing_ov_tpls = set(
                ApprovalWorkflow.objects.filter(org=org, template__isnull=False).values_list("template__slug", flat=True)
            )
            incoming_tpls = set(by_type.keys())
            removed_tpls = existing_ov_tpls - incoming_tpls
            if removed_tpls:
                ApprovalWorkflow.objects.filter(org=org, template__slug__in=removed_tpls).delete()

            for tpl_slug, cfg in by_type.items():
                tpl = LetterTemplate.objects.filter(slug=tpl_slug).first()
                if not tpl:
                    continue
                cfg = cfg or {}
                ov, _ = ApprovalWorkflow.objects.get_or_create(
                    org=org,
                    template=tpl,
                    defaults={"name": f"Override {org.short} — {tpl.code}", "category": org.category},
                )
                ov.bemu_override = cfg.get("bemU", "")
                ov.is_active = bool(cfg.get("isActive", True))
                ov.save()
                if isinstance(cfg.get("stages"), list):
                    ov_parsed, ov_err = _validate_stages_complete(cfg.get("stages"), [], require_complete=ov.is_active and bool(cfg.get("stages")))
                    if ov_err:
                        transaction.set_rollback(True)
                        return Response({"detail": ov_err}, status=status.HTTP_400_BAD_REQUEST)
                    ov.stages.all().delete()
                    for idx, st_data in enumerate(ov_parsed, start=1):
                        st = ApprovalWorkflowStage.objects.create(
                            workflow=ov,
                            stage_order=idx,
                            phase=st_data["phase"],
                            mode=st_data["mode"],
                        )
                        for s_idx, off in enumerate(st_data["officials"]):
                            ApprovalWorkflowApprover.objects.create(stage=st, official=off, sort_order=s_idx)

        record_audit(
            request.user,
            None,
            "UPDATE_WORKFLOW",
            "ApprovalWorkflow",
            org.slug,
            {"stages_count": wf.stages.count(), "is_active": wf.is_active},
            request,
        )
        return Response(_serialize_org_workflow(org), status=status.HTTP_200_OK)

    @transaction.atomic
    def delete(self, request, org_slug):
        org = get_object_or_404(Organization, slug=org_slug)
        ApprovalWorkflow.objects.filter(org=org).delete()
        record_audit(request.user, None, "DELETE_WORKFLOW", "ApprovalWorkflow", org.slug, {}, request)
        return Response(status=status.HTTP_204_NO_CONTENT)
