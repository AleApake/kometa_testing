from rest_framework import serializers

from apps.approvals.models import ApprovalDecision
from apps.letters.models import Letter, LetterAttachment, LetterContent
from apps.notifications.models import AuditLog


class LetterAttachmentSerializer(serializers.ModelSerializer):
    downloadUrl = serializers.SerializerMethodField()

    class Meta:
        model = LetterAttachment
        fields = [
            "id",
            "title",
            "kind",
            "file_name",
            "mime_type",
            "file_size",
            "text_content",
            "table_data",
            "downloadUrl",
            "created_at",
        ]

    def get_downloadUrl(self, obj):
        if obj.file:
            return f"/api/letters/{obj.letter.slug}/attachments/{obj.id}/download/"
        return None


class LetterSerializer(serializers.ModelSerializer):
    id = serializers.CharField(source="slug", read_only=True)
    orgId = serializers.CharField(source="org.slug", read_only=True)
    orgName = serializers.CharField(source="org.name", read_only=True)
    orgCategory = serializers.CharField(source="org.category.code", read_only=True)
    typeId = serializers.CharField(source="template.slug", read_only=True)
    typeName = serializers.CharField(source="template.name", read_only=True)
    targetId = serializers.CharField(source="target_official.slug", read_only=True, default=None)
    ketupelUserId = serializers.CharField(source="ketupel_user.slug", read_only=True, default=None)
    supersedesId = serializers.CharField(source="supersedes.slug", read_only=True, default=None)
    data = serializers.SerializerMethodField()
    renderedBody = serializers.SerializerMethodField()
    extraBody = serializers.SerializerMethodField()
    files = LetterAttachmentSerializer(source="attachments", many=True, read_only=True)
    steps = serializers.SerializerMethodField()
    history = serializers.SerializerMethodField()
    revisionCount = serializers.SerializerMethodField()
    revisionHistory = serializers.SerializerMethodField()
    workflowSnapshot = serializers.SerializerMethodField()
    verificationCode = serializers.SerializerMethodField()
    sekretarisSig = serializers.CharField(source="sekretaris_sig_code", read_only=True)

    class Meta:
        model = Letter
        fields = [
            "id",
            "slug",
            "nomor",
            "orgId",
            "orgName",
            "orgCategory",
            "typeId",
            "typeName",
            "targetId",
            "ketupelUserId",
            "supersedesId",
            "subject",
            "status",
            "reject_category",
            "sekretarisSig",
            "sekretaris_signed_at",
            "submitted_at",
            "completed_at",
            "created_at",
            "updated_at",
            "data",
            "renderedBody",
            "extraBody",
            "files",
            "steps",
            "history",
            "revisionCount",
            "revisionHistory",
            "workflowSnapshot",
            "verificationCode",
        ]

    def get_data(self, obj):
        return obj.content.form_data if hasattr(obj, "content") else {}

    def get_renderedBody(self, obj):
        return obj.content.rendered_body if hasattr(obj, "content") else ""

    def get_extraBody(self, obj):
        return obj.content.extra_body if hasattr(obj, "content") else ""

    def get_verificationCode(self, obj):
        if obj.status == Letter.STATUS_SELESAI and hasattr(obj, "final_verification") and obj.final_verification.is_valid:
            return obj.final_verification.token
        return None

    def get_workflowSnapshot(self, obj):
        if not hasattr(obj, "approval_instance") or not obj.approval_instance.snapshot_meta:
            return None
        meta = obj.approval_instance.snapshot_meta
        return {
            "workflowName": meta.get("workflow_name"),
            "snapshotAt": meta.get("snapshot_at"),
            "orgCategory": meta.get("org_category"),
        }

    def get_revisionHistory(self, obj):
        logs = AuditLog.objects.filter(letter=obj, action="DECIDE_REVISI").select_related("actor").order_by("created_at", "id")
        return [
            {
                "at": lg.created_at.isoformat(),
                "by": lg.actor.full_name if lg.actor_id else "Pejabat",
                "title": lg.actor.official.title if (lg.actor_id and lg.actor.official_id) else "Pemeriksa",
                "rejectCategory": (lg.metadata or {}).get("reject_category") or "lainnya",
                "note": (lg.metadata or {}).get("note") or "",
            }
            for lg in logs
        ]

    def get_revisionCount(self, obj):
        return AuditLog.objects.filter(letter=obj, action="DECIDE_REVISI").count()

    def get_steps(self, obj):
        if not hasattr(obj, "approval_instance"):
            return []
        out = []
        for st in obj.approval_instance.steps.all().order_by("step_order", "id"):
            approvers = []
            for d in st.decisions.all().order_by("id"):
                qr = getattr(d, "qr_code", None)
                approvers.append(
                    {
                        "decisionId": d.id,
                        "officialId": d.official.slug if d.official_id else None,
                        "kbomUserId": d.kbom_user.slug if d.kbom_user_id else None,
                        "kbomRole": d.kbom_role or None,
                        "name": d.official.name if d.official_id else (d.kbom_user.full_name if d.kbom_user_id else ""),
                        "title": d.official.title if d.official_id else (d.kbom_role or ""),
                        "decision": d.decision,
                        "rejectCategory": d.reject_category or None,
                        "note": d.note,
                        "at": d.decided_at.isoformat() if d.decided_at else None,
                        "sigCode": qr.sig_code if qr else None,
                        "approvedAfter": qr.approved_after_text if qr else None,
                        "approvalOrder": qr.approval_order if qr else None,
                    }
                )
            out.append(
                {
                    "id": st.id,
                    "order": st.step_order,
                    "phase": st.phase,
                    "mode": st.mode,
                    "status": st.status,
                    "activatedAt": st.activated_at.isoformat() if st.activated_at else None,
                    "completedAt": st.completed_at.isoformat() if st.completed_at else None,
                    "approvers": approvers,
                }
            )
        return out

    def get_history(self, obj):
        logs = AuditLog.objects.filter(letter=obj).select_related("actor").order_by("created_at", "id")
        return [
            {
                "at": lg.created_at.isoformat(),
                "by": lg.actor.full_name if lg.actor_id else "Sistem",
                "action": lg.action,
                "tx": lg.metadata.get("note") or lg.action,
            }
            for lg in logs
        ]
