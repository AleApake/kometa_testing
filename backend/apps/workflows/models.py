from django.db import models


class ApprovalWorkflow(models.Model):
    name = models.CharField(max_length=160)
    org = models.ForeignKey(
        "organizations.Organization",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="workflows",
    )
    category = models.ForeignKey(
        "organizations.OrganizationCategory",
        on_delete=models.PROTECT,
        related_name="workflows",
    )
    template = models.ForeignKey(
        "templates.LetterTemplate",
        on_delete=models.CASCADE,
        null=True,
        blank=True,
        related_name="workflow_overrides",
    )
    bemu_override = models.CharField(max_length=64, blank=True, default="")
    allowed_target_ids = models.JSONField(default=list, blank=True)
    is_active = models.BooleanField(default=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "kmt_approval_workflow"
        indexes = [models.Index(fields=["org", "template", "is_active"], name="kmt_wf_org_tpl_idx")]

    def __str__(self):
        return self.name


class ApprovalWorkflowStage(models.Model):
    MODE_SEQUENTIAL = "sequential"
    MODE_PARALLEL = "parallel"
    MODE_CHOICES = [
        (MODE_SEQUENTIAL, "Sequential"),
        (MODE_PARALLEL, "Parallel"),
    ]

    workflow = models.ForeignKey(
        ApprovalWorkflow,
        on_delete=models.CASCADE,
        related_name="stages",
    )
    stage_order = models.IntegerField(default=1)
    phase = models.CharField(max_length=24, default="tahap2")
    mode = models.CharField(max_length=16, choices=MODE_CHOICES, default=MODE_SEQUENTIAL)

    class Meta:
        db_table = "kmt_wf_stage"
        ordering = ["stage_order", "id"]


class ApprovalWorkflowApprover(models.Model):
    stage = models.ForeignKey(
        ApprovalWorkflowStage,
        on_delete=models.CASCADE,
        related_name="approvers",
    )
    official = models.ForeignKey(
        "officials.CampusOfficial",
        on_delete=models.CASCADE,
        related_name="workflow_assignments",
    )
    sort_order = models.IntegerField(default=0)

    class Meta:
        db_table = "kmt_wf_approver"
        ordering = ["sort_order", "id"]
