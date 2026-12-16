import io
from django.conf import settings
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import (
    Image as RLImage,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from apps.approvals.models import ApprovalDecision
from apps.approvals.services import generate_qr_png_bytes


def build_letter_pdf_bytes(letter) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=20 * mm,
        rightMargin=20 * mm,
        topMargin=18 * mm,
        bottomMargin=18 * mm,
        title=letter.subject,
    )
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        "KmtOrg",
        parent=styles["Heading2"],
        fontSize=13,
        leading=16,
        alignment=1,
        spaceAfter=2,
    )
    sub_style = ParagraphStyle(
        "KmtSub",
        parent=styles["Normal"],
        fontSize=9,
        leading=12,
        alignment=1,
        textColor=colors.HexColor("#444444"),
    )
    body_style = ParagraphStyle(
        "KmtBody",
        parent=styles["Normal"],
        fontSize=10,
        leading=15,
        spaceAfter=6,
    )
    small_style = ParagraphStyle(
        "KmtSmall",
        parent=styles["Normal"],
        fontSize=8.5,
        leading=11,
        alignment=1,
    )

    story = []
    # === Sheet 1: Surat Resmi ===
    story.append(Paragraph(letter.org.name.upper(), title_style))
    story.append(Paragraph("UNIVERSITAS BUDI LUHUR", title_style))
    story.append(
        Paragraph(
            " · ".join([p for p in [letter.org.address, letter.org.email, letter.org.phone] if p]) or "-",
            sub_style,
        )
    )
    story.append(Spacer(1, 6))
    divider = Table([[""]], colWidths=[170 * mm])
    divider.setStyle(TableStyle([("LINEABOVE", (0, 0), (-1, 0), 1.5, colors.black)]))
    story.append(divider)
    story.append(Spacer(1, 8))

    att_count = letter.attachments.count()
    meta_rows = [
        ["Nomor", f": {letter.nomor or 'Belum diterbitkan (Draft)'}"],
        ["Lampiran", f": {att_count} berkas" if att_count else ": -"],
        ["Hal", f": {letter.subject}"],
        ["Status", f": {letter.status}"],
    ]
    meta_tbl = Table(meta_rows, colWidths=[28 * mm, 142 * mm])
    meta_tbl.setStyle(
        TableStyle(
            [
                ("FONTNAME", (0, 0), (-1, -1), "Helvetica"),
                ("FONTSIZE", (0, 0), (-1, -1), 9.5),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ]
        )
    )
    story.append(meta_tbl)
    story.append(Spacer(1, 8))

    if letter.target_official:
        story.append(Paragraph(f"Kepada Yth.<br/><b>{letter.target_official.title}</b><br/>{letter.target_official.name}<br/>di Tempat", body_style))
        story.append(Spacer(1, 6))

    content = getattr(letter, "content", None)
    data = content.form_data if content else {}
    rendered = (content.rendered_body if content and content.rendered_body else letter.template.default_body) or ""
    for para in rendered.split("\n"):
        if para.strip():
            story.append(Paragraph(para.replace("**", ""), body_style))

    det_rows = []
    for k in [
        "Nama acara",
        "Tanggal mulai",
        "Tanggal selesai",
        "Waktu mulai",
        "Waktu selesai",
        "Tempat / Fasilitas",
        "Nama PIC",
        "NIM PIC",
        "No. Telepon PIC",
    ]:
        if data.get(k):
            det_rows.append([k, f": {data[k]}"])
    if det_rows:
        story.append(Spacer(1, 4))
        det_tbl = Table(det_rows, colWidths=[45 * mm, 125 * mm])
        det_tbl.setStyle(
            TableStyle(
                [
                    ("FONTSIZE", (0, 0), (-1, -1), 9),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                ]
            )
        )
        story.append(det_tbl)

    if hasattr(letter, "final_verification") and letter.status == "SELESAI" and letter.final_verification.is_valid:
        fv = letter.final_verification
        fv_url = f"{settings.FRONTEND_URL}/#/verifikasi/{fv.token}"
        fv_png = generate_qr_png_bytes(fv_url)
        fv_img = RLImage(io.BytesIO(fv_png), width=22 * mm, height=22 * mm)
        fv_tbl = Table(
            [
                [
                    fv_img,
                    Paragraph(
                        f"<b>TERVERIFIKASI DIGITAL KOMETA</b><br/>Token: {fv.token}<br/>Diterbitkan: {fv.issued_at.strftime('%d %b %Y %H:%M')}<br/>Pindai QR atau buka {fv_url}",
                        ParagraphStyle("FV", parent=styles["Normal"], fontSize=8.5, leading=11),
                    ),
                ]
            ],
            colWidths=[26 * mm, 144 * mm],
        )
        fv_tbl.setStyle(
            TableStyle(
                [
                    ("BOX", (0, 0), (-1, -1), 0.75, colors.HexColor("#1e293b")),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                    ("TOPPADDING", (0, 0), (-1, -1), 6),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 6),
                ]
            )
        )
        story.append(Spacer(1, 10))
        story.append(fv_tbl)

    # === Sheet 2: Lembar Pengesahan (Layout per Kategori KBOM) ===
    story.append(PageBreak())
    cat_code = letter.org.category.code
    story.append(Paragraph(f"LEMBAR PENGESAHAN ({cat_code})", title_style))
    story.append(Paragraph(letter.subject, sub_style))
    story.append(Spacer(1, 10))

    approved_slots = []
    if hasattr(letter, "approval_instance"):
        for step in letter.approval_instance.steps.all().order_by("step_order"):
            for dec in step.decisions.all().order_by("id"):
                approved_slots.append((step, dec))

    cells = []
    row = []
    for step, dec in approved_slots:
        role_lbl = dec.official.title if dec.official else (f"{dec.kbom_role.title()} {letter.org.short}")
        name_lbl = dec.official.name if dec.official else (dec.kbom_user.full_name if dec.kbom_user else "-")
        if dec.decision == ApprovalDecision.DECISION_SETUJU and hasattr(dec, "qr_code"):
            qr_url = f"{settings.FRONTEND_URL}/#/verifikasi/{dec.qr_code.sig_code}"
            qr_img = RLImage(io.BytesIO(generate_qr_png_bytes(qr_url)), width=20 * mm, height=20 * mm)
            cell = [
                Paragraph(f"<b>{role_lbl}</b>", small_style),
                qr_img,
                Paragraph(f"<u>{name_lbl}</u><br/><font size='7'>{dec.qr_code.sig_code}</font>", small_style),
            ]
        else:
            st_lbl = "DITOLAK" if dec.decision == "tolak" else ("REVISI" if dec.decision == "revisi" else "Menunggu Persetujuan")
            cell = [
                Paragraph(f"<b>{role_lbl}</b>", small_style),
                Spacer(1, 12 * mm),
                Paragraph(f"[{st_lbl}]<br/><u>{name_lbl}</u>", small_style),
            ]
        row.append(cell)
        if len(row) == 2:
            cells.append(row)
            row = []
    if row:
        row.append([Paragraph("", small_style)])
        cells.append(row)

    if cells:
        sig_tbl = Table(cells, colWidths=[85 * mm, 85 * mm])
        sig_tbl.setStyle(
            TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("ALIGN", (0, 0), (-1, -1), "CENTER"),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 12),
                ]
            )
        )
        story.append(sig_tbl)
    else:
        story.append(Paragraph("Belum terdapat tahapan pengesahan (Draft).", body_style))

    doc.build(story)
    return buf.getvalue()
