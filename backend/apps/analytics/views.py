import io
from collections import defaultdict
from datetime import timedelta

import openpyxl
from django.db.models import Q
from django.http import HttpResponse
from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from rest_framework import permissions
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import Role
from apps.accounts.permissions import user_org_ids
from apps.approvals.models import ApprovalDecision
from apps.calendar.models import FacilityBooking
from apps.letters.models import Letter
from apps.notifications.models import AuditLog
from apps.organizations.models import Organization
from apps.templates.models import LetterTemplate


def _compute_analytics_payload(user, period: str, org_slug: str, category_code: str = "all"):
    qs = Letter.objects.select_related("org__category", "template").prefetch_related(
        "approval_instance__steps__decisions__official"
    )
    if user.role_code == Role.KBOM:
        qs = qs.filter(org_id__in=user_org_ids(user))
    elif user.role_code == Role.PEJABAT and user.official_id:
        qs = qs.filter(approval_instance__steps__decisions__official_id=user.official_id).distinct()
    elif org_slug and org_slug != "all":
        qs = qs.filter(org__slug=org_slug)

    if category_code and category_code != "all":
        qs = qs.filter(org__category__code__iexact=category_code)

    now = timezone.now()
    if period == "30":
        qs = qs.filter(created_at__gte=now - timedelta(days=30))
    elif period == "90":
        qs = qs.filter(created_at__gte=now - timedelta(days=90))
    elif period == "year":
        qs = qs.filter(created_at__year=now.year)

    letters = list(qs)
    letter_ids = [l.id for l in letters]
    total = len(letters)
    selesai = sum(1 for l in letters if l.status == Letter.STATUS_SELESAI)
    ditolak = sum(1 for l in letters if l.status == Letter.STATUS_DITOLAK)
    revisi = sum(1 for l in letters if l.status == Letter.STATUS_REVISI)
    draft = sum(1 for l in letters if l.status == Letter.STATUS_DRAFT)
    in_proc = sum(1 for l in letters if l.status in (Letter.STATUS_DIAJUKAN, Letter.STATUS_MENUNGGU, Letter.STATUS_ON_PROGRESS))
    decided = selesai + ditolak
    success_rate = round((selesai / decided) * 100, 1) if decided else 0.0
    rejection_rate = round((ditolak / decided) * 100, 1) if decided else 0.0
    total_revisions = AuditLog.objects.filter(letter_id__in=letter_ids, action="DECIDE_REVISI").count() if letter_ids else 0

    turnaround_hours = []
    for l in letters:
        if l.status == Letter.STATUS_SELESAI and l.submitted_at and l.completed_at:
            turnaround_hours.append((l.completed_at - l.submitted_at).total_seconds() / 3600.0)
    avg_hours = round(sum(turnaround_hours) / len(turnaround_hours), 1) if turnaround_hours else 0.0

    # Waiting on user
    need_action = 0
    if user.role_code == Role.PEJABAT and user.official_id:
        need_action = ApprovalDecision.objects.filter(
            official_id=user.official_id,
            decision__isnull=True,
            step__status="ACTIVE",
        ).count()
    elif user.role_code == Role.KBOM:
        if user.kbom_role in ("ketua", "ketupel"):
            need_action = ApprovalDecision.objects.filter(
                kbom_user_id=user.id, decision__isnull=True, step__status="ACTIVE"
            ).count()
        else:
            need_action = sum(1 for l in letters if l.status == Letter.STATUS_REVISI)

    # Monthly trend
    months_map = defaultdict(lambda: {"submitted": 0, "selesai": 0, "ditolak": 0})
    for l in letters:
        ym = l.created_at.strftime("%Y-%m")
        months_map[ym]["submitted"] += 1
        if l.status == Letter.STATUS_SELESAI:
            months_map[ym]["selesai"] += 1
        elif l.status == Letter.STATUS_DITOLAK:
            months_map[ym]["ditolak"] += 1
    monthly_series = [{"month": m, **months_map[m]} for m in sorted(months_map.keys())]

    # By template type
    type_counts = defaultdict(int)
    for l in letters:
        type_counts[l.template.name] += 1
    by_type = [{"name": k, "count": v} for k, v in sorted(type_counts.items(), key=lambda x: -x[1])]

    # By KBOM category
    cat_map = {c: {"total": 0, "selesai": 0, "ditolak": 0, "revisi": 0} for c in ("HIMA", "BEM", "UKM", "Komunitas")}
    for l in letters:
        cat = l.org.category.code
        if cat not in cat_map:
            cat_map[cat] = {"total": 0, "selesai": 0, "ditolak": 0, "revisi": 0}
        cat_map[cat]["total"] += 1
        if l.status == Letter.STATUS_SELESAI:
            cat_map[cat]["selesai"] += 1
        elif l.status == Letter.STATUS_DITOLAK:
            cat_map[cat]["ditolak"] += 1
        elif l.status == Letter.STATUS_REVISI:
            cat_map[cat]["revisi"] += 1
    by_category = [{"category": k, **v} for k, v in cat_map.items()]

    # Reject categories
    rej_counts = defaultdict(int)
    for l in letters:
        if l.status == Letter.STATUS_DITOLAK or (l.status == Letter.STATUS_REVISI and l.reject_category):
            cat = l.reject_category or "lainnya"
            rej_counts[cat] += 1
    reject_breakdown = [{"category": k, "count": v} for k, v in sorted(rej_counts.items(), key=lambda x: -x[1])]

    # Stage bottlenecks
    official_wait = defaultdict(list)
    for l in letters:
        if hasattr(l, "approval_instance"):
            for st in l.approval_instance.steps.all():
                if st.activated_at:
                    end_t = st.completed_at or now
                    hrs = max(0.0, (end_t - st.activated_at).total_seconds() / 3600.0)
                    for d in st.decisions.all():
                        lbl = d.official.title if d.official_id else (d.kbom_role or "Internal")
                        official_wait[lbl].append(hrs)
    bottlenecks = [
        {"role": k, "avgHours": round(sum(v) / len(v), 1), "samples": len(v)}
        for k, v in sorted(official_wait.items(), key=lambda x: -(sum(x[1]) / len(x[1])))
    ]

    # Org leaderboard
    org_map = defaultdict(lambda: {"total": 0, "selesai": 0, "ditolak": 0})
    for l in letters:
        org_map[l.org.short]["total"] += 1
        if l.status == Letter.STATUS_SELESAI:
            org_map[l.org.short]["selesai"] += 1
        elif l.status == Letter.STATUS_DITOLAK:
            org_map[l.org.short]["ditolak"] += 1
    by_org = [{"org": k, **v} for k, v in sorted(org_map.items(), key=lambda x: -x[1]["total"])]

    # Facility utilization (filter to approved bookings matching letter_ids when scoped)
    fac_counts = defaultdict(int)
    fb_qs = FacilityBooking.objects.select_related("facility").filter(status="APPROVED")
    if (org_slug and org_slug != "all") or (category_code and category_code != "all") or period != "all":
        fb_qs = fb_qs.filter(letter_id__in=letter_ids)
    for fb in fb_qs:
        fac_counts[fb.facility.name] += 1
    facilities = [{"facility": k, "bookings": v} for k, v in sorted(fac_counts.items(), key=lambda x: -x[1])]

    return {
        "generatedAt": now.isoformat(),
        "period": period,
        "scopeOrg": org_slug,
        "scopeCategory": category_code,
        "kpi": {
            "total": total,
            "selesai": selesai,
            "ditolak": ditolak,
            "revisi": revisi,
            "draft": draft,
            "inProgress": in_proc,
            "needAction": need_action,
            "successRate": success_rate,
            "rejectionRate": rejection_rate,
            "totalRevisions": total_revisions,
            "avgHours": avg_hours,
        },
        "monthlySeries": monthly_series,
        "byType": by_type,
        "byCategory": by_category,
        "rejectBreakdown": reject_breakdown,
        "bottlenecks": bottlenecks,
        "byOrg": by_org,
        "facilities": facilities,
    }


class AnalyticsOverviewView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        period = request.query_params.get("period", "all")
        org_slug = request.query_params.get("org", "all")
        category_code = request.query_params.get("category", "all")
        return Response(_compute_analytics_payload(request.user, period, org_slug, category_code))


class AnalyticsExportPDFView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        period = request.query_params.get("period", "all")
        org_slug = request.query_params.get("org", "all")
        category_code = request.query_params.get("category", "all")
        data = _compute_analytics_payload(request.user, period, org_slug, category_code)

        buf = io.BytesIO()
        doc = SimpleDocTemplate(buf, pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm)
        styles = getSampleStyleSheet()
        story = [
            Paragraph("LAPORAN ANALITIK KORESPONDENSI — KOMETA UNIVERSITAS BUDI LUHUR", styles["Heading2"]),
            Paragraph(
                f"Dibuat: {data['generatedAt'][:19]} | Periode: {period} | Kategori: {category_code} | Organisasi: {org_slug} | Sumber: Database Relasional KOMETA",
                styles["Normal"],
            ),
            Spacer(1, 8),
        ]
        kpi = data["kpi"]
        kpi_tbl = Table(
            [
                ["Metrik KPI", "Nilai"],
                ["Total Surat", str(kpi["total"])],
                ["Surat Selesai (Disetujui)", str(kpi["selesai"])],
                ["Dalam Proses / Menunggu", str(kpi["inProgress"])],
                ["Revisi", str(kpi["revisi"])],
                ["Total Riwayat Revisi", str(kpi["totalRevisions"])],
                ["Ditolak", str(kpi["ditolak"])],
                ["Tingkat Keberhasilan", f"{kpi['successRate']}%"],
                ["Tingkat Penolakan", f"{kpi['rejectionRate']}%"],
                ["Rata-rata Penyelesaian", f"{kpi['avgHours']} jam"],
            ],
            colWidths=[90 * mm, 80 * mm],
        )
        kpi_tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1a56db")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cbd5e1")),
                    ("PADDING", (0, 0), (-1, -1), 5),
                ]
            )
        )
        story.append(kpi_tbl)
        story.append(Spacer(1, 10))

        if data["byCategory"]:
            story.append(Paragraph("Statistik Per Kategori KBOM", styles["Heading4"]))
            c_rows = [["Kategori", "Total", "Selesai", "Ditolak", "Revisi"]] + [
                [x["category"], str(x["total"]), str(x["selesai"]), str(x["ditolak"]), str(x["revisi"])]
                for x in data["byCategory"]
            ]
            c_tbl = Table(c_rows, colWidths=[50 * mm, 30 * mm, 30 * mm, 30 * mm, 30 * mm])
            c_tbl.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.grey), ("PADDING", (0, 0), (-1, -1), 4)]))
            story.append(c_tbl)
            story.append(Spacer(1, 8))

        if data["byType"]:
            story.append(Paragraph("Volume Per Jenis Surat", styles["Heading4"]))
            t_rows = [["Jenis Surat", "Jumlah"]] + [[x["name"], str(x["count"])] for x in data["byType"]]
            t_tbl = Table(t_rows, colWidths=[130 * mm, 40 * mm])
            t_tbl.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.grey), ("PADDING", (0, 0), (-1, -1), 4)]))
            story.append(t_tbl)
            story.append(Spacer(1, 8))

        if data["byOrg"]:
            story.append(Paragraph("Statistik Organisasi KBOM", styles["Heading4"]))
            o_rows = [["Organisasi", "Total", "Selesai", "Ditolak"]] + [
                [x["org"], str(x["total"]), str(x["selesai"]), str(x["ditolak"])] for x in data["byOrg"]
            ]
            o_tbl = Table(o_rows, colWidths=[80 * mm, 30 * mm, 30 * mm, 30 * mm])
            o_tbl.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.grey), ("PADDING", (0, 0), (-1, -1), 4)]))
            story.append(o_tbl)

        doc.build(story)
        resp = HttpResponse(buf.getvalue(), content_type="application/pdf")
        resp["Content-Disposition"] = f'attachment; filename="KOMETA-Analytics-{period}-{org_slug}-{category_code}.pdf"'
        return resp


class AnalyticsExportXLSXView(APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request):
        period = request.query_params.get("period", "all")
        org_slug = request.query_params.get("org", "all")
        category_code = request.query_params.get("category", "all")
        data = _compute_analytics_payload(request.user, period, org_slug, category_code)

        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "Ringkasan KPI"
        ws.append(["Laporan Analitik Korespondensi KOMETA"])
        ws.append(["Tanggal Dibuat", data["generatedAt"][:19]])
        ws.append(["Periode", period])
        ws.append(["Kategori", category_code])
        ws.append(["Cakupan Organisasi", org_slug])
        ws.append(["Sumber Data", "Database Relasional KOMETA"])
        ws.append([])
        ws.append(["Metrik", "Nilai"])
        for k, v in data["kpi"].items():
            ws.append([k, v])

        ws2 = wb.create_sheet("Tren Bulanan")
        ws2.append(["Bulan", "Diajukan", "Selesai", "Ditolak"])
        for row in data["monthlySeries"]:
            ws2.append([row["month"], row["submitted"], row["selesai"], row["ditolak"]])

        ws3 = wb.create_sheet("Jenis & Organisasi")
        ws3.append(["Kategori KBOM", "Total", "Selesai", "Ditolak", "Revisi"])
        for row in data["byCategory"]:
            ws3.append([row["category"], row["total"], row["selesai"], row["ditolak"], row["revisi"]])
        ws3.append([])
        ws3.append(["Jenis Surat", "Jumlah"])
        for row in data["byType"]:
            ws3.append([row["name"], row["count"]])
        ws3.append([])
        ws3.append(["Organisasi", "Total", "Selesai", "Ditolak"])
        for row in data["byOrg"]:
            ws3.append([row["org"], row["total"], row["selesai"], row["ditolak"]])

        buf = io.BytesIO()
        wb.save(buf)
        resp = HttpResponse(
            buf.getvalue(),
            content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )
        resp["Content-Disposition"] = f'attachment; filename="KOMETA-Analytics-{period}-{org_slug}-{category_code}.xlsx"'
        return resp

