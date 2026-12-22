#!/usr/bin/env python3
"""
KOMETA Pure-Python Runtime Server.

- If Django & configured dependencies are available in the active Python
  environment (unless --preview-only / KOMETA_FORCE_PREVIEW=1 is set),
  delegates to Django runserver on the target port.
- Otherwise runs a 100% pure-Python stdlib HTTP/REST + SQLite runtime
  (port 3000 by default) implementing the complete KOMETA API contract,
  HttpOnly cookie JWT authentication with DB-backed JTI revocation,
  atomic approval workflow snapshots, dual-layer QR HMAC verification,
  facility conflict detection, immutable audit logging, PDF/XLSX export,
  and clean-URL HTML5/JS static serving from /frontend.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import html
import io
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import sys
import tempfile
import threading
import time
import urllib.parse
import zipfile
from datetime import datetime, timezone
from http import cookies
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from xml.sax.saxutils import escape as xml_escape

ROOT_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = ROOT_DIR / "frontend"
_ENV_STORAGE = (os.environ.get("KOMETA_STORAGE_DIR") or "").strip()
STORAGE_DIR = Path(_ENV_STORAGE) if _ENV_STORAGE else (ROOT_DIR / "storage")
DEFAULT_UPLOAD_DIR = STORAGE_DIR / "uploads"
DEFAULT_DB_PATH = STORAGE_DIR / "kometa_preview.sqlite"

ALLOWED_ATT_EXTS = {"pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "jpg", "jpeg", "png"}
ALLOWED_LOGO_EXTS = {"png", "jpg", "jpeg", "webp"}

ACCESS_COOKIE_NAME = "kometa_access"
REFRESH_COOKIE_NAME = "kometa_refresh"
ACCESS_TTL_SECONDS = 3600
REFRESH_TTL_SECONDS = 7 * 86400


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def b64url_decode(val: str) -> bytes:
    pad = "=" * ((4 - (len(val) % 4)) % 4)
    return base64.urlsafe_b64decode(val + pad)


def parse_time_to_min(t: str | None, fallback: int = 0) -> int:
    if not t:
        return fallback
    norm = str(t).strip().replace(":", ".")
    m = re.match(r"^(\d{1,2})\.(\d{2})$", norm)
    if not m:
        return fallback
    return int(m.group(1)) * 60 + int(m.group(2))


def schedules_overlap(
    a_start_date: str,
    a_end_date: str,
    a_start_time: str,
    a_end_time: str,
    b_start_date: str,
    b_end_date: str,
    b_start_time: str,
    b_end_time: str,
) -> bool:
    if not a_start_date or not b_start_date:
        return False
    ae = a_end_date if a_end_date and a_end_date >= a_start_date else a_start_date
    be = b_end_date if b_end_date and b_end_date >= b_start_date else b_start_date
    if ae < b_start_date or be < a_start_date:
        return False
    if a_start_date == ae and b_start_date == be and a_start_date == b_start_date:
        return parse_time_to_min(a_start_time, 0) < parse_time_to_min(b_end_time, 1440) and parse_time_to_min(
            b_start_time, 0
        ) < parse_time_to_min(a_end_time, 1440)
    return True


def sanitize_pdf_text(s: str) -> str:
    cleaned = re.sub(r"[^\x20-\x7E]", " ", str(s or ""))
    return cleaned.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def build_simple_pdf(title: str, lines: list[str]) -> bytes:
    safe_lines = [str(title), "=" * 68, *[str(x) for x in lines]][:48]
    stream = "BT\n/F1 11 Tf\n50 780 Td\n15 TL\n"
    for line in safe_lines:
        stream += f"({sanitize_pdf_text(line[:92])}) Tj T*\n"
    stream += "ET"
    stream_bytes = stream.encode("utf-8")

    objects = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
        f"4 0 obj\n<< /Length {len(stream_bytes)} >>\nstream\n".encode("utf-8") + stream_bytes + b"\nendstream\nendobj\n",
        b"5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = []
    for obj in objects:
        offsets.append(len(out))
        out.extend(obj)
    xref_pos = len(out)
    out.extend(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode("utf-8"))
    for off in offsets:
        out.extend(f"{off:010d} 00000 n \n".encode("utf-8"))
    out.extend(f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("utf-8"))
    return bytes(out)


def _xlsx_col_letter(idx: int) -> str:
    res = ""
    n = idx + 1
    while n > 0:
        n, rem = divmod(n - 1, 26)
        res = chr(65 + rem) + res
    return res


def _build_worksheet_xml(rows: list[list[Any]]) -> bytes:
    parts = [
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
        "<sheetData>",
    ]
    for r_idx, row in enumerate(rows, start=1):
        parts.append(f'<row r="{r_idx}">')
        for c_idx, val in enumerate(row):
            ref = f"{_xlsx_col_letter(c_idx)}{r_idx}"
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                parts.append(f'<c r="{ref}" t="n"><v>{val}</v></c>')
            else:
                text = xml_escape("" if val is None else str(val))
                parts.append(f'<c r="{ref}" t="inlineStr"><is><t>{text}</t></is></c>')
        parts.append("</row>")
    parts.append("</sheetData></worksheet>")
    return "".join(parts).encode("utf-8")


def build_analytics_xlsx(data: dict[str, Any], period: str, org_slug: str, category: str) -> bytes:
    sheets: list[tuple[str, list[list[Any]]]] = [
        (
            "Ringkasan KPI",
            [
                ["Laporan Analitik Korespondensi KOMETA Universitas Budi Luhur"],
                ["Dibuat", str(data.get("generatedAt", ""))[:19]],
                ["Periode", period],
                ["Organisasi", org_slug],
                ["Kategori KBOM", category],
                [],
                ["Metrik KPI", "Nilai"],
                *[[k, v] for k, v in (data.get("kpi") or {}).items()],
            ],
        ),
        (
            "Tren Bulanan",
            [
                ["Bulan", "Diajukan", "Selesai", "Ditolak"],
                *[[m["month"], m["submitted"], m["selesai"], m["ditolak"]] for m in data.get("monthlySeries", [])],
            ],
        ),
        (
            "Statistik Organisasi",
            [
                ["Organisasi", "Total", "Selesai", "Ditolak"],
                *[[o["org"], o["total"], o["selesai"], o["ditolak"]] for o in data.get("byOrg", [])],
            ],
        ),
        (
            "Statistik Kategori",
            [
                ["Kategori KBOM", "Total", "Selesai", "Ditolak", "Revisi"],
                *[[c["category"], c["total"], c["selesai"], c["ditolak"], c["revisi"]] for c in data.get("byCategory", [])],
            ],
        ),
    ]

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        ct_overrides = "".join(
            f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            for i in range(1, len(sheets) + 1)
        )
        zf.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
            f"{ct_overrides}</Types>",
        )
        zf.writestr(
            "_rels/.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            "</Relationships>",
        )
        wb_sheets = "".join(
            f'<sheet name="{xml_escape(name)}" sheetId="{i}" r:id="rId{i}"/>'
            for i, (name, _) in enumerate(sheets, start=1)
        )
        zf.writestr(
            "xl/workbook.xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            f"<sheets>{wb_sheets}</sheets></workbook>",
        )
        wb_rels = "".join(
            f'<Relationship Id="rId{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i}.xml"/>'
            for i in range(1, len(sheets) + 1)
        )
        zf.writestr(
            "xl/_rels/workbook.xml.rels",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f"{wb_rels}"
            f'<Relationship Id="rId{len(sheets) + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
            "</Relationships>",
        )
        zf.writestr(
            "xl/styles.xml",
            '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>'
            '<fills count="1"><fill><patternFill patternType="none"/></fill></fills>'
            '<borders count="1"><border/></borders>'
            '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
            '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>'
            "</styleSheet>",
        )
        for i, (_, sheet_rows) in enumerate(sheets, start=1):
            zf.writestr(f"xl/worksheets/sheet{i}.xml", _build_worksheet_xml(sheet_rows))
    return buf.getvalue()


def parse_multipart(content_type: str, raw_body: bytes) -> tuple[dict[str, str], dict[str, dict[str, Any]]]:
    m = re.search(r'boundary=(?:"([^"]+)"|([^;\s]+))', content_type or "", re.IGNORECASE)
    if not m or not raw_body:
        return {}, {}
    boundary = ("--" + (m.group(1) or m.group(2))).encode("latin1")
    fields: dict[str, str] = {}
    files: dict[str, dict[str, Any]] = {}

    idx = raw_body.find(boundary)
    while idx != -1:
        next_idx = raw_body.find(boundary, idx + len(boundary))
        if next_idx == -1:
            break
        part = raw_body[idx + len(boundary) : next_idx]
        if part.startswith(b"\r\n"):
            part = part[2:]
        if part.endswith(b"\r\n"):
            part = part[:-2]
        hdr_end = part.find(b"\r\n\r\n")
        if hdr_end != -1:
            hdr_str = part[:hdr_end].decode("utf-8", errors="replace")
            body_bytes = part[hdr_end + 4 :]
            name_m = re.search(r'name="([^"]+)"', hdr_str, re.IGNORECASE)
            file_m = re.search(r'filename="([^"]*)"', hdr_str, re.IGNORECASE)
            type_m = re.search(r"Content-Type:\s*([^\r\n]+)", hdr_str, re.IGNORECASE)
            if name_m:
                field_name = name_m.group(1)
                if file_m and file_m.group(1):
                    files[field_name] = {
                        "filename": os.path.basename(file_m.group(1)),
                        "contentType": (type_m.group(1).strip() if type_m else "application/octet-stream"),
                        "data": body_bytes,
                    }
                else:
                    fields[field_name] = body_bytes.decode("utf-8", errors="replace")
        idx = next_idx
    return fields, files


class ApiError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def _dir_is_writable(target: Path) -> bool:
    try:
        target.mkdir(parents=True, exist_ok=True)
        probe = target / f".probe_{os.getpid()}"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink(missing_ok=True)
        return True
    except OSError:
        return False


def _resolve_writable_storage(db_path: Path, upload_dir: Path) -> tuple[Path, Path]:
    db_cand = Path(db_path)
    up_cand = Path(upload_dir)
    db_writable = _dir_is_writable(db_cand.parent) and (not db_cand.exists() or os.access(db_cand, os.W_OK))
    up_writable = _dir_is_writable(up_cand)
    if db_writable and up_writable:
        return db_cand, up_cand
    fallback_root = Path(tempfile.gettempdir()) / "kometa_storage"
    fallback_uploads = fallback_root / "uploads"
    fallback_root.mkdir(parents=True, exist_ok=True)
    fallback_uploads.mkdir(parents=True, exist_ok=True)
    return fallback_root / db_cand.name, fallback_uploads


class KometaDatabase:
    def __init__(self, db_path: Path, upload_dir: Path, secret_key: str):
        resolved_db, resolved_uploads = _resolve_writable_storage(Path(db_path), Path(upload_dir))
        self.db_path = resolved_db
        self.upload_dir = resolved_uploads
        self.secret_key = secret_key
        self.lock = threading.RLock()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.upload_dir.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(str(self.db_path), check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self._init_schema()

    def close(self) -> None:
        with self.lock:
            self.conn.close()

    def _init_schema(self) -> None:
        with self.lock:
            try:
                self.conn.execute("PRAGMA journal_mode = WAL;")
            except sqlite3.Error:
                pass
            self.conn.executescript(
                """
                PRAGMA foreign_keys = ON;

                CREATE TABLE IF NOT EXISTS campus_units (
                  slug TEXT PRIMARY KEY,
                  name TEXT NOT NULL,
                  code TEXT NOT NULL,
                  kind TEXT NOT NULL,
                  is_active INTEGER NOT NULL DEFAULT 1
                );

                CREATE TABLE IF NOT EXISTS campus_officials (
                  slug TEXT PRIMARY KEY,
                  name TEXT NOT NULL,
                  title TEXT NOT NULL,
                  unit_slug TEXT REFERENCES campus_units(slug),
                  nip TEXT NOT NULL DEFAULT '',
                  email TEXT NOT NULL DEFAULT '',
                  tahap TEXT NOT NULL DEFAULT 'tahap2',
                  authorities_json TEXT NOT NULL DEFAULT '[]',
                  is_active INTEGER NOT NULL DEFAULT 1
                );

                CREATE TABLE IF NOT EXISTS organizations (
                  slug TEXT PRIMARY KEY,
                  name TEXT NOT NULL,
                  short TEXT NOT NULL,
                  code TEXT NOT NULL,
                  org_scope TEXT NOT NULL DEFAULT 'ORM',
                  periode_kepengurusan TEXT NOT NULL DEFAULT '',
                  secretary_user_slug TEXT,
                  category TEXT NOT NULL,
                  faculty_unit_slug TEXT REFERENCES campus_units(slug),
                  email TEXT NOT NULL DEFAULT '',
                  address TEXT NOT NULL DEFAULT '',
                  phone TEXT NOT NULL DEFAULT '',
                  logo_url TEXT,
                  is_active INTEGER NOT NULL DEFAULT 1
                );

                CREATE TABLE IF NOT EXISTS users (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  slug TEXT UNIQUE NOT NULL,
                  email TEXT UNIQUE NOT NULL,
                  password_hash TEXT NOT NULL,
                  full_name TEXT NOT NULL,
                  role TEXT NOT NULL,
                  kbom_role TEXT NOT NULL DEFAULT '',
                  org_slug TEXT REFERENCES organizations(slug),
                  official_slug TEXT REFERENCES campus_officials(slug),
                  theme TEXT NOT NULL DEFAULT 'light',
                  lang TEXT NOT NULL DEFAULT 'id',
                  notif_prefs TEXT NOT NULL DEFAULT '{"app":true,"email":true}',
                  is_active INTEGER NOT NULL DEFAULT 1,
                  created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS revoked_tokens (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  jti TEXT UNIQUE NOT NULL,
                  token_type TEXT NOT NULL DEFAULT 'access',
                  user_slug TEXT REFERENCES users(slug) ON DELETE SET NULL,
                  expires_at TEXT NOT NULL,
                  revoked_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS user_org_memberships (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  user_slug TEXT NOT NULL REFERENCES users(slug) ON DELETE CASCADE,
                  org_slug TEXT NOT NULL REFERENCES organizations(slug) ON DELETE CASCADE,
                  kbom_role TEXT NOT NULL DEFAULT '',
                  position_title TEXT NOT NULL DEFAULT '',
                  is_primary INTEGER NOT NULL DEFAULT 0,
                  UNIQUE(user_slug, org_slug)
                );

                CREATE TABLE IF NOT EXISTS organization_members (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  org_slug TEXT NOT NULL REFERENCES organizations(slug) ON DELETE CASCADE,
                  name TEXT NOT NULL,
                  member_role TEXT NOT NULL,
                  nim TEXT NOT NULL DEFAULT '',
                  phone TEXT NOT NULL DEFAULT '',
                  email TEXT NOT NULL DEFAULT '',
                  user_slug TEXT REFERENCES users(slug) ON DELETE SET NULL
                );

                CREATE TABLE IF NOT EXISTS letter_templates (
                  slug TEXT PRIMARY KEY,
                  name TEXT NOT NULL,
                  code TEXT NOT NULL,
                  target_summary TEXT NOT NULL DEFAULT '',
                  description TEXT NOT NULL DEFAULT '',
                  default_body TEXT NOT NULL DEFAULT '',
                  is_active INTEGER NOT NULL DEFAULT 1,
                  allowed_categories_json TEXT NOT NULL DEFAULT '[]',
                  layout_config_json TEXT NOT NULL DEFAULT '{}',
                  questions_json TEXT NOT NULL DEFAULT '[]',
                  fields_json TEXT NOT NULL DEFAULT '[]'
                );

                CREATE TABLE IF NOT EXISTS workflow_configs (
                  org_slug TEXT PRIMARY KEY REFERENCES organizations(slug) ON DELETE CASCADE,
                  is_active INTEGER NOT NULL DEFAULT 1,
                  allowed_targets_json TEXT NOT NULL DEFAULT '[]',
                  stages_json TEXT NOT NULL DEFAULT '[]',
                  by_type_json TEXT NOT NULL DEFAULT '{}'
                );

                CREATE TABLE IF NOT EXISTS letter_sequences (
                  org_slug TEXT NOT NULL,
                  year INTEGER NOT NULL,
                  last_seq INTEGER NOT NULL DEFAULT 0,
                  PRIMARY KEY (org_slug, year)
                );

                CREATE TABLE IF NOT EXISTS letters (
                  slug TEXT PRIMARY KEY,
                  nomor TEXT UNIQUE,
                  org_slug TEXT NOT NULL REFERENCES organizations(slug),
                  template_slug TEXT NOT NULL REFERENCES letter_templates(slug),
                  created_by_slug TEXT NOT NULL REFERENCES users(slug),
                  target_official_slug TEXT REFERENCES campus_officials(slug),
                  ketupel_user_slug TEXT REFERENCES users(slug),
                  supersedes_slug TEXT,
                  subject TEXT NOT NULL,
                  status TEXT NOT NULL DEFAULT 'DRAFT',
                  reject_category TEXT NOT NULL DEFAULT '',
                  sekretaris_sig TEXT NOT NULL DEFAULT '',
                  sekretaris_signed_at TEXT,
                  form_data_json TEXT NOT NULL DEFAULT '{}',
                  rendered_body TEXT NOT NULL DEFAULT '',
                  extra_body TEXT NOT NULL DEFAULT '',
                  snapshot_meta_json TEXT NOT NULL DEFAULT '{}',
                  submitted_at TEXT,
                  completed_at TEXT,
                  created_at TEXT NOT NULL,
                  updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS letter_attachments (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  letter_slug TEXT NOT NULL REFERENCES letters(slug) ON DELETE CASCADE,
                  title TEXT NOT NULL,
                  kind TEXT NOT NULL DEFAULT 'file',
                  file_name TEXT NOT NULL DEFAULT '',
                  stored_path TEXT NOT NULL DEFAULT '',
                  mime_type TEXT NOT NULL DEFAULT '',
                  file_size INTEGER NOT NULL DEFAULT 0,
                  text_content TEXT NOT NULL DEFAULT '',
                  table_data_json TEXT NOT NULL DEFAULT '{}',
                  created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS approval_steps (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  letter_slug TEXT NOT NULL REFERENCES letters(slug) ON DELETE CASCADE,
                  step_order INTEGER NOT NULL,
                  phase TEXT NOT NULL DEFAULT 'tahap2',
                  mode TEXT NOT NULL DEFAULT 'sequential',
                  status TEXT NOT NULL DEFAULT 'WAITING',
                  activated_at TEXT,
                  completed_at TEXT
                );

                CREATE TABLE IF NOT EXISTS approval_decisions (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  step_id INTEGER NOT NULL REFERENCES approval_steps(id) ON DELETE CASCADE,
                  official_slug TEXT REFERENCES campus_officials(slug),
                  kbom_user_slug TEXT REFERENCES users(slug),
                  kbom_role TEXT NOT NULL DEFAULT '',
                  signer_name TEXT NOT NULL DEFAULT '',
                  signer_title TEXT NOT NULL DEFAULT '',
                  decision TEXT,
                  reject_category TEXT NOT NULL DEFAULT '',
                  note TEXT NOT NULL DEFAULT '',
                  decided_at TEXT
                );

                CREATE TABLE IF NOT EXISTS approval_qr_codes (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  decision_id INTEGER UNIQUE NOT NULL REFERENCES approval_decisions(id) ON DELETE CASCADE,
                  sig_code TEXT UNIQUE NOT NULL,
                  signer_name TEXT NOT NULL,
                  signer_title TEXT NOT NULL,
                  signer_nip TEXT NOT NULL DEFAULT '',
                  approved_after_text TEXT NOT NULL DEFAULT '',
                  approval_order INTEGER NOT NULL DEFAULT 1,
                  hmac_signature TEXT NOT NULL,
                  issued_at TEXT NOT NULL,
                  is_revoked INTEGER NOT NULL DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS final_verifications (
                  letter_slug TEXT PRIMARY KEY REFERENCES letters(slug) ON DELETE CASCADE,
                  token TEXT UNIQUE NOT NULL,
                  hmac_signature TEXT NOT NULL,
                  issued_at TEXT NOT NULL,
                  is_valid INTEGER NOT NULL DEFAULT 1
                );

                CREATE TABLE IF NOT EXISTS notifications (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  recipient_user_slug TEXT REFERENCES users(slug) ON DELETE CASCADE,
                  recipient_official_slug TEXT REFERENCES campus_officials(slug) ON DELETE CASCADE,
                  recipient_org_slug TEXT REFERENCES organizations(slug) ON DELETE CASCADE,
                  letter_slug TEXT REFERENCES letters(slug) ON DELETE CASCADE,
                  title TEXT NOT NULL,
                  message TEXT NOT NULL,
                  channels_json TEXT NOT NULL DEFAULT '["app"]',
                  route_target TEXT NOT NULL DEFAULT 'antrian',
                  is_read INTEGER NOT NULL DEFAULT 0,
                  created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS email_logs (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  idempotency_key TEXT UNIQUE NOT NULL,
                  letter_slug TEXT REFERENCES letters(slug) ON DELETE CASCADE,
                  recipient_email TEXT NOT NULL,
                  event_type TEXT NOT NULL,
                  subject TEXT NOT NULL,
                  status TEXT NOT NULL DEFAULT 'SENT',
                  retry_count INTEGER NOT NULL DEFAULT 0,
                  error_message TEXT NOT NULL DEFAULT '',
                  sent_at TEXT,
                  created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS facilities (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  name TEXT UNIQUE NOT NULL,
                  code TEXT NOT NULL,
                  is_active INTEGER NOT NULL DEFAULT 1
                );

                CREATE TABLE IF NOT EXISTS facility_bookings (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  facility_id INTEGER REFERENCES facilities(id) ON DELETE SET NULL,
                  facility_name TEXT NOT NULL,
                  letter_slug TEXT NOT NULL REFERENCES letters(slug) ON DELETE CASCADE,
                  org_slug TEXT NOT NULL REFERENCES organizations(slug) ON DELETE CASCADE,
                  start_date TEXT NOT NULL,
                  end_date TEXT NOT NULL,
                  start_time TEXT NOT NULL DEFAULT '08.00',
                  end_time TEXT NOT NULL DEFAULT '17.00',
                  status TEXT NOT NULL DEFAULT 'PENDING',
                  created_at TEXT NOT NULL,
                  updated_at TEXT NOT NULL,
                  UNIQUE(letter_slug, facility_name)
                );

                CREATE TABLE IF NOT EXISTS calendar_events (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  letter_slug TEXT REFERENCES letters(slug) ON DELETE CASCADE,
                  org_slug TEXT REFERENCES organizations(slug) ON DELETE CASCADE,
                  title TEXT NOT NULL,
                  start_date TEXT NOT NULL,
                  end_date TEXT,
                  start_time TEXT NOT NULL,
                  end_time TEXT NOT NULL,
                  place TEXT NOT NULL,
                  event_type TEXT NOT NULL DEFAULT 'b',
                  approved INTEGER NOT NULL DEFAULT 1
                );

                CREATE TABLE IF NOT EXISTS audit_logs (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  actor_slug TEXT REFERENCES users(slug) ON DELETE SET NULL,
                  actor_name TEXT NOT NULL DEFAULT 'System',
                  letter_slug TEXT REFERENCES letters(slug) ON DELETE CASCADE,
                  action TEXT NOT NULL,
                  entity_type TEXT NOT NULL,
                  entity_id TEXT NOT NULL,
                  note TEXT NOT NULL DEFAULT '',
                  metadata_json TEXT NOT NULL DEFAULT '{}',
                  ip_address TEXT NOT NULL DEFAULT '',
                  status TEXT NOT NULL DEFAULT 'SUCCESS',
                  created_at TEXT NOT NULL
                );
                """
            )
            self._ensure_column("campus_officials", "email", "TEXT NOT NULL DEFAULT ''")
            self._ensure_column("campus_officials", "authorities_json", "TEXT NOT NULL DEFAULT '[]'")
            self._ensure_column("organizations", "org_scope", "TEXT NOT NULL DEFAULT 'ORM'")
            self._ensure_column("organizations", "periode_kepengurusan", "TEXT NOT NULL DEFAULT ''")
            self._ensure_column("organizations", "secretary_user_slug", "TEXT")
            self._ensure_column("letter_templates", "allowed_categories_json", "TEXT NOT NULL DEFAULT '[]'")
            self._ensure_column("letter_templates", "layout_config_json", "TEXT NOT NULL DEFAULT '{}'")
            self._ensure_column("letters", "snapshot_meta_json", "TEXT NOT NULL DEFAULT '{}'")
            self._ensure_column("audit_logs", "metadata_json", "TEXT NOT NULL DEFAULT '{}'")
            self._ensure_column("audit_logs", "ip_address", "TEXT NOT NULL DEFAULT ''")
            self._ensure_column("audit_logs", "status", "TEXT NOT NULL DEFAULT 'SUCCESS'")

    def _ensure_column(self, table: str, col: str, ddl_type: str) -> None:
        cols = [r["name"] for r in self.conn.execute(f"PRAGMA table_info({table})").fetchall()]
        if col not in cols:
            self.conn.execute(f"ALTER TABLE {table} ADD COLUMN {col} {ddl_type}")

    def with_tx(self, fn):
        with self.lock:
            self.conn.execute("BEGIN IMMEDIATE")
            try:
                res = fn()
                self.conn.execute("COMMIT")
                return res
            except Exception:
                try:
                    self.conn.execute("ROLLBACK")
                except Exception:
                    pass
                raise

    # ── Crypto / JWT / QR ──────────────────────────────────────────
    def hash_password(self, password: str) -> str:
        salt = secrets.token_hex(16)
        derived = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1, dklen=32).hex()
        return f"{salt}:{derived}"

    def verify_password(self, password: str, stored: str) -> bool:
        if ":" not in stored:
            return False
        salt, expected = stored.split(":", 1)
        if not salt or not expected:
            return False
        actual = hashlib.scrypt(password.encode("utf-8"), salt=salt.encode("utf-8"), n=16384, r=8, p=1, dklen=32)
        try:
            expected_bytes = bytes.fromhex(expected)
        except ValueError:
            return False
        return len(actual) == len(expected_bytes) and hmac.compare_digest(actual, expected_bytes)

    def sign_jwt(self, payload: dict[str, Any], ttl_seconds: int) -> str:
        now = int(time.time())
        header = b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
        full_payload = {
            **payload,
            "iat": now,
            "exp": now + ttl_seconds,
            "jti": payload.get("jti") or secrets.token_hex(16),
        }
        body = b64url_encode(json.dumps(full_payload, separators=(",", ":")).encode("utf-8"))
        signing_input = f"{header}.{body}".encode("ascii")
        sig = hmac.new(self.secret_key.encode("utf-8"), signing_input, hashlib.sha256).digest()
        return f"{header}.{body}.{b64url_encode(sig)}"

    def verify_jwt(self, token: str, check_revocation: bool = True) -> dict[str, Any] | None:
        try:
            parts = token.split(".")
            if len(parts) != 3:
                return None
            h, b, s = parts
            expected = b64url_encode(
                hmac.new(self.secret_key.encode("utf-8"), f"{h}.{b}".encode("ascii"), hashlib.sha256).digest()
            )
            if not hmac.compare_digest(s, expected):
                return None
            payload = json.loads(b64url_decode(b).decode("utf-8"))
            exp = payload.get("exp")
            if isinstance(exp, (int, float)) and exp < int(time.time()):
                return None
            jti = payload.get("jti")
            if check_revocation and jti:
                row = self.conn.execute("SELECT 1 FROM revoked_tokens WHERE jti = ?", (str(jti),)).fetchone()
                if row is not None:
                    return None
            return payload
        except Exception:
            return None

    def revoke_token_str(self, token: str, fallback_type: str = "access") -> None:
        if not token:
            return
        payload = self.verify_jwt(token, check_revocation=False)
        if not payload or not payload.get("jti"):
            return
        jti = str(payload["jti"])
        exp = payload.get("exp")
        if isinstance(exp, (int, float)):
            exp_iso = datetime.fromtimestamp(float(exp), tz=timezone.utc).isoformat().replace("+00:00", "Z")
        else:
            exp_iso = utc_now_iso()
        tok_type = str(payload.get("kind") or payload.get("token_type") or fallback_type)
        user_slug = str(payload.get("sub") or "") or None
        user_exists = (
            user_slug is not None
            and self.conn.execute("SELECT 1 FROM users WHERE slug = ?", (user_slug,)).fetchone() is not None
        )
        self.conn.execute(
            "INSERT OR IGNORE INTO revoked_tokens (jti, token_type, user_slug, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?)",
            (jti, tok_type, user_slug if user_exists else None, exp_iso, utc_now_iso()),
        )

    def compute_qr_hmac(self, raw: str) -> str:
        return hmac.new(self.secret_key.encode("utf-8"), raw.encode("utf-8"), hashlib.sha256).hexdigest()

    # ── Audit & Membership Helpers ─────────────────────────────────
    def record_audit(
        self,
        actor_slug: str | None,
        actor_name: str,
        letter_slug: str | None,
        action: str,
        entity_type: str,
        entity_id: str,
        note: str = "",
        metadata: dict[str, Any] | None = None,
        ip_address: str = "",
        status: str = "SUCCESS",
    ) -> None:
        self.conn.execute(
            "INSERT INTO audit_logs (actor_slug, actor_name, letter_slug, action, entity_type, entity_id, note, metadata_json, ip_address, status, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (
                actor_slug,
                actor_name or "System",
                letter_slug,
                action,
                entity_type,
                entity_id,
                note,
                json.dumps(metadata or {}),
                ip_address[:64],
                status,
                utc_now_iso(),
            ),
        )

    def get_user_memberships(self, user_slug: str) -> list[sqlite3.Row]:
        return self.conn.execute(
            """SELECT m.*, o.name AS org_name, o.short AS org_short
               FROM user_org_memberships m
               JOIN organizations o ON o.slug = m.org_slug
               WHERE m.user_slug = ?
               ORDER BY m.is_primary DESC, m.id ASC""",
            (user_slug,),
        ).fetchall()

    def get_user_org_slugs(self, user: sqlite3.Row) -> set[str]:
        out: set[str] = set()
        if user["org_slug"]:
            out.add(str(user["org_slug"]))
        for m in self.get_user_memberships(str(user["slug"])):
            out.add(str(m["org_slug"]))
        return out

    def get_user_kbom_role_for_org(self, user: sqlite3.Row, org_slug: str) -> str:
        mem = self.conn.execute(
            "SELECT kbom_role FROM user_org_memberships WHERE user_slug = ? AND org_slug = ?",
            (str(user["slug"]), org_slug),
        ).fetchone()
        if mem and mem["kbom_role"]:
            return str(mem["kbom_role"])
        if str(user["org_slug"] or "") == org_slug and user["kbom_role"]:
            return str(user["kbom_role"])
        return str(user["kbom_role"] or "sekretaris")

    def sync_user_memberships(
        self,
        user_slug: str,
        memberships_input: Any,
        fallback_org_slug: str | None,
        fallback_kbom_role: str,
    ) -> None:
        if isinstance(memberships_input, list):
            self.conn.execute("DELETE FROM user_org_memberships WHERE user_slug = ?", (user_slug,))
            primary_org: str | None = None
            primary_role = ""
            has_explicit_primary = any(bool(x.get("is_primary")) for x in memberships_input if isinstance(x, dict))
            for idx, m in enumerate(memberships_input):
                if not isinstance(m, dict) or not m.get("orgId"):
                    continue
                org_id = str(m["orgId"])
                if not self.conn.execute("SELECT slug FROM organizations WHERE slug = ?", (org_id,)).fetchone():
                    continue
                is_pri = bool(m.get("is_primary")) or (idx == 0 and not has_explicit_primary)
                self.conn.execute(
                    "INSERT OR REPLACE INTO user_org_memberships (user_slug, org_slug, kbom_role, position_title, is_primary) VALUES (?, ?, ?, ?, ?)",
                    (user_slug, org_id, str(m.get("kbom_role") or ""), str(m.get("position_title") or ""), 1 if is_pri else 0),
                )
                if is_pri or not primary_org:
                    primary_org = org_id
                    primary_role = str(m.get("kbom_role") or "")
            self.conn.execute("UPDATE users SET org_slug = ?, kbom_role = ? WHERE slug = ?", (primary_org, primary_role, user_slug))
        elif fallback_org_slug:
            self.conn.execute(
                "INSERT OR REPLACE INTO user_org_memberships (user_slug, org_slug, kbom_role, position_title, is_primary) VALUES (?, ?, ?, ?, 1)",
                (user_slug, fallback_org_slug, fallback_kbom_role or "", fallback_kbom_role or ""),
            )

    # ── Serializers ────────────────────────────────────────────────
    def serialize_user(self, row: sqlite3.Row) -> dict[str, Any]:
        memberships = [
            {
                "id": int(m["id"]),
                "orgId": str(m["org_slug"]),
                "orgName": str(m["org_name"] or m["org_slug"]),
                "orgShort": str(m["org_short"] or m["org_slug"]),
                "kbom_role": str(m["kbom_role"] or ""),
                "position_title": str(m["position_title"] or ""),
                "is_primary": bool(m["is_primary"]),
            }
            for m in self.get_user_memberships(str(row["slug"]))
        ]
        return {
            "id": row["id"],
            "slug": row["slug"],
            "email": row["email"],
            "full_name": row["full_name"],
            "role": row["role"],
            "kbom_role": row["kbom_role"] or "",
            "org_id": row["org_slug"] or None,
            "official_id": row["official_slug"] or None,
            "memberships": memberships,
            "theme": row["theme"] or "light",
            "lang": row["lang"] or "id",
            "notif_prefs": json.loads(str(row["notif_prefs"] or '{"app":true,"email":true}')),
            "is_active": bool(row["is_active"]),
            "created_at": row["created_at"],
        }

    def serialize_org(self, row: sqlite3.Row) -> dict[str, Any]:
        members = [
            {
                "id": int(m["id"]),
                "name": m["name"],
                "role": m["member_role"],
                "nim": m["nim"],
                "phone": m["phone"],
                "email": m["email"],
                "userId": m["user_slug"] or None,
            }
            for m in self.conn.execute("SELECT * FROM organization_members WHERE org_slug = ? ORDER BY id", (str(row["slug"]),)).fetchall()
        ]
        sec_user = (
            self.conn.execute("SELECT full_name FROM users WHERE slug = ?", (str(row["secretary_user_slug"]),)).fetchone()
            if row["secretary_user_slug"]
            else None
        )
        return {
            "id": row["slug"],
            "slug": row["slug"],
            "name": row["name"],
            "short": row["short"],
            "code": row["code"],
            "orgScope": str(row["org_scope"] or ("UKM" if row["category"] == "UKM" else "ORM")),
            "periodeKepengurusan": str(row["periode_kepengurusan"] or ""),
            "secretaryUserId": str(row["secretary_user_slug"]) if row["secretary_user_slug"] else None,
            "secretaryName": sec_user["full_name"] if sec_user else "",
            "category": row["category"],
            "facultyUnitId": row["faculty_unit_slug"] or None,
            "email": row["email"],
            "address": row["address"],
            "phone": row["phone"],
            "logoUrl": row["logo_url"] or None,
            "is_active": bool(row["is_active"]),
            "members": members,
        }

    def serialize_template(self, t: sqlite3.Row) -> dict[str, Any]:
        return {
            "id": t["slug"],
            "slug": t["slug"],
            "name": t["name"],
            "code": t["code"],
            "active": bool(t["is_active"]),
            "target": t["target_summary"],
            "desc": t["description"],
            "body": t["default_body"],
            "allowedCategories": json.loads(str(t["allowed_categories_json"] or "[]")),
            "layoutConfig": json.loads(str(t["layout_config_json"] or "{}")),
            "questions": json.loads(str(t["questions_json"] or "[]")),
            "fields": json.loads(str(t["fields_json"] or "[]")),
        }

    def serialize_letter(self, row: sqlite3.Row) -> dict[str, Any]:
        org = self.conn.execute("SELECT name, category FROM organizations WHERE slug = ?", (str(row["org_slug"]),)).fetchone()
        tpl = self.conn.execute("SELECT name FROM letter_templates WHERE slug = ?", (str(row["template_slug"]),)).fetchone()
        fv = self.conn.execute("SELECT token FROM final_verifications WHERE letter_slug = ? AND is_valid = 1", (str(row["slug"]),)).fetchone()

        files = [
            {
                "id": int(a["id"]),
                "title": a["title"],
                "kind": a["kind"],
                "file_name": a["file_name"],
                "mime_type": a["mime_type"],
                "file_size": int(a["file_size"]),
                "text_content": a["text_content"],
                "table_data": json.loads(str(a["table_data_json"] or "{}")),
                "downloadUrl": f"/api/letters/{row['slug']}/attachments/{a['id']}/download/" if a["stored_path"] else None,
                "created_at": a["created_at"],
            }
            for a in self.conn.execute("SELECT * FROM letter_attachments WHERE letter_slug = ? ORDER BY id", (str(row["slug"]),)).fetchall()
        ]

        steps = []
        for s in self.conn.execute(
            "SELECT * FROM approval_steps WHERE letter_slug = ? ORDER BY step_order, id", (str(row["slug"]),)
        ).fetchall():
            approvers = []
            for d in self.conn.execute(
                """SELECT d.*, q.sig_code, q.approved_after_text, q.approval_order
                   FROM approval_decisions d
                   LEFT JOIN approval_qr_codes q ON q.decision_id = d.id
                   WHERE d.step_id = ? ORDER BY d.id""",
                (int(s["id"]),),
            ).fetchall():
                approvers.append(
                    {
                        "decisionId": int(d["id"]),
                        "officialId": str(d["official_slug"]) if d["official_slug"] else None,
                        "kbomUserId": str(d["kbom_user_slug"]) if d["kbom_user_slug"] else None,
                        "kbomRole": str(d["kbom_role"]) if d["kbom_role"] else None,
                        "name": str(d["signer_name"] or ""),
                        "title": str(d["signer_title"] or ""),
                        "decision": str(d["decision"]) if d["decision"] else None,
                        "rejectCategory": str(d["reject_category"]) if d["reject_category"] else None,
                        "note": str(d["note"] or ""),
                        "at": str(d["decided_at"]) if d["decided_at"] else None,
                        "sigCode": str(d["sig_code"]) if d["sig_code"] else None,
                        "approvedAfter": str(d["approved_after_text"]) if d["approved_after_text"] else None,
                        "approvalOrder": int(d["approval_order"]) if d["approval_order"] is not None else None,
                    }
                )
            steps.append(
                {
                    "id": int(s["id"]),
                    "order": int(s["step_order"]),
                    "phase": str(s["phase"]),
                    "mode": str(s["mode"]),
                    "status": str(s["status"]),
                    "activatedAt": str(s["activated_at"]) if s["activated_at"] else None,
                    "completedAt": str(s["completed_at"]) if s["completed_at"] else None,
                    "approvers": approvers,
                }
            )

        audit_rows = self.conn.execute(
            "SELECT * FROM audit_logs WHERE letter_slug = ? ORDER BY created_at, id", (str(row["slug"]),)
        ).fetchall()
        history = [
            {"at": str(h["created_at"]), "by": str(h["actor_name"]), "action": str(h["action"]), "tx": str(h["note"])}
            for h in audit_rows
        ]
        revision_history = []
        for h in audit_rows:
            if str(h["action"]) == "DECIDE_REVISI":
                meta = json.loads(str(h["metadata_json"] or "{}"))
                revision_history.append(
                    {
                        "at": str(h["created_at"]),
                        "by": str(h["actor_name"]),
                        "title": str(meta.get("signerTitle") or ""),
                        "rejectCategory": str(meta.get("rejectCategory") or ""),
                        "note": str(h["note"] or ""),
                    }
                )
        snapshot_meta = json.loads(str(row["snapshot_meta_json"] or "{}"))

        return {
            "id": str(row["slug"]),
            "slug": str(row["slug"]),
            "nomor": str(row["nomor"]) if row["nomor"] else None,
            "orgId": str(row["org_slug"]),
            "orgName": org["name"] if org else str(row["org_slug"]),
            "orgCategory": org["category"] if org else "HIMA",
            "typeId": str(row["template_slug"]),
            "typeName": tpl["name"] if tpl else str(row["template_slug"]),
            "targetId": str(row["target_official_slug"]) if row["target_official_slug"] else None,
            "ketupelUserId": str(row["ketupel_user_slug"]) if row["ketupel_user_slug"] else None,
            "supersedesId": str(row["supersedes_slug"]) if row["supersedes_slug"] else None,
            "subject": str(row["subject"]),
            "status": str(row["status"]),
            "reject_category": str(row["reject_category"] or ""),
            "sekretarisSig": str(row["sekretaris_sig"] or ""),
            "sekretaris_signed_at": str(row["sekretaris_signed_at"]) if row["sekretaris_signed_at"] else None,
            "submitted_at": str(row["submitted_at"]) if row["submitted_at"] else None,
            "completed_at": str(row["completed_at"]) if row["completed_at"] else None,
            "created_at": str(row["created_at"]),
            "updated_at": str(row["updated_at"]),
            "data": json.loads(str(row["form_data_json"] or "{}")),
            "renderedBody": str(row["rendered_body"] or ""),
            "extraBody": str(row["extra_body"] or ""),
            "files": files,
            "steps": steps,
            "history": history,
            "revisionCount": len(revision_history),
            "revisionHistory": revision_history,
            "workflowSnapshot": snapshot_meta if snapshot_meta else None,
            "verificationCode": str(fv["token"]) if fv else None,
        }

    def can_view_letter(self, user: sqlite3.Row, letter_slug: str) -> bool:
        if user["role"] == "admin":
            return True
        letter = self.conn.execute("SELECT * FROM letters WHERE slug = ?", (letter_slug,)).fetchone()
        if not letter:
            return False
        if user["role"] == "kbom":
            allowed_orgs = self.get_user_org_slugs(user)
            if str(letter["org_slug"]) not in allowed_orgs:
                return False
            kr = self.get_user_kbom_role_for_org(user, str(letter["org_slug"]))
            if kr == "ketupel":
                if letter["ketupel_user_slug"] == user["slug"]:
                    return True
                in_step = self.conn.execute(
                    """SELECT 1 FROM approval_decisions d
                       JOIN approval_steps s ON s.id = d.step_id
                       WHERE s.letter_slug = ? AND d.kbom_user_slug = ?""",
                    (letter_slug, str(user["slug"])),
                ).fetchone()
                return in_step is not None
            return True
        if user["role"] == "pejabat" and user["official_slug"]:
            if letter["target_official_slug"] == user["official_slug"] and letter["status"] == "SELESAI":
                return True
            assigned = self.conn.execute(
                """SELECT 1 FROM approval_decisions d
                   JOIN approval_steps s ON s.id = d.step_id
                   WHERE s.letter_slug = ? AND d.official_slug = ?""",
                (letter_slug, str(user["official_slug"])),
            ).fetchone()
            return assigned is not None
        return False

    # ── Notifications & Facility Conflicts ─────────────────────────
    def find_facility_conflicts(
        self,
        facility_name: str,
        start_date: str,
        end_date: str,
        start_time: str,
        end_time: str,
        exclude_letter_slug: str = "",
    ) -> list[dict[str, Any]]:
        if not facility_name or facility_name == "__other" or not start_date:
            return []
        rows = self.conn.execute(
            """SELECT fb.*, o.name AS org_name, l.nomor AS letter_nomor, l.subject AS letter_subject
               FROM facility_bookings fb
               LEFT JOIN organizations o ON o.slug = fb.org_slug
               LEFT JOIN letters l ON l.slug = fb.letter_slug
               WHERE LOWER(fb.facility_name) = LOWER(?) AND fb.status IN ('APPROVED', 'PENDING') AND fb.letter_slug != ?""",
            (facility_name, exclude_letter_slug),
        ).fetchall()
        out = []
        for r in rows:
            if schedules_overlap(
                start_date,
                end_date or start_date,
                start_time or "08.00",
                end_time or "17.00",
                str(r["start_date"]),
                str(r["end_date"] or r["start_date"]),
                str(r["start_time"] or "08.00"),
                str(r["end_time"] or "17.00"),
            ):
                out.append(
                    {
                        "id": int(r["id"]),
                        "facilityId": int(r["facility_id"]) if r["facility_id"] is not None else None,
                        "facilityName": str(r["facility_name"]),
                        "letterSlug": str(r["letter_slug"]),
                        "letterNomor": str(r["letter_nomor"]) if r["letter_nomor"] else None,
                        "letterSubject": str(r["letter_subject"] or ""),
                        "orgSlug": str(r["org_slug"]),
                        "orgName": str(r["org_name"] or r["org_slug"]),
                        "startDate": str(r["start_date"]),
                        "endDate": str(r["end_date"]),
                        "startTime": str(r["start_time"]),
                        "endTime": str(r["end_time"]),
                        "status": str(r["status"]),
                    }
                )
        return out

    def notify_active_stage(self, letter_slug: str, step_id: int, event_tag: str) -> None:
        letter = self.conn.execute("SELECT slug, nomor, subject FROM letters WHERE slug = ?", (letter_slug,)).fetchone()
        decisions = self.conn.execute(
            "SELECT * FROM approval_decisions WHERE step_id = ? AND decision IS NULL", (step_id,)
        ).fetchall()
        now_iso = utc_now_iso()
        for d in decisions:
            target_user = None
            if d["official_slug"]:
                target_user = self.conn.execute(
                    "SELECT slug, email FROM users WHERE official_slug = ? AND is_active = 1", (str(d["official_slug"]),)
                ).fetchone()
            elif d["kbom_user_slug"]:
                target_user = self.conn.execute(
                    "SELECT slug, email FROM users WHERE slug = ? AND is_active = 1", (str(d["kbom_user_slug"]),)
                ).fetchone()
            if not target_user:
                continue
            self.conn.execute(
                "INSERT INTO notifications (recipient_user_slug, recipient_official_slug, letter_slug, title, message, channels_json, route_target, is_read, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)",
                (
                    target_user["slug"],
                    str(d["official_slug"]) if d["official_slug"] else None,
                    letter_slug,
                    "Perlu persetujuan",
                    f"{letter['subject']} ({letter['nomor'] or letter['slug']}) menunggu keputusan Anda.",
                    '["app","email"]',
                    "antrian",
                    now_iso,
                ),
            )
            idem_key = f"mail:{letter_slug}:{step_id}:{target_user['slug']}:{event_tag}"
            self.conn.execute(
                "INSERT OR IGNORE INTO email_logs (idempotency_key, letter_slug, recipient_email, event_type, subject, status, sent_at, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (idem_key, letter_slug, target_user["email"], event_tag, f"[KOMETA] Menunggu Persetujuan: {letter['subject']}", "SENT", now_iso, now_iso),
            )

    def notify_secretary_outcome(
        self, letter_slug: str, org_slug: str, title: str, message: str, route_target: str, event_type: str
    ) -> None:
        org = self.conn.execute("SELECT secretary_user_slug, email FROM organizations WHERE slug = ?", (org_slug,)).fetchone()
        sec_ref = org["secretary_user_slug"] if org and org["secretary_user_slug"] else "__none__"
        sec_users = self.conn.execute(
            """SELECT DISTINCT u.slug, u.email FROM users u
               LEFT JOIN user_org_memberships m ON m.user_slug = u.slug AND m.org_slug = ?
               WHERE u.is_active = 1 AND (
                 u.slug = ? OR
                 (u.org_slug = ? AND u.role = 'kbom' AND u.kbom_role = 'sekretaris') OR
                 (m.org_slug = ? AND m.kbom_role = 'sekretaris')
               )""",
            (org_slug, sec_ref, org_slug, org_slug),
        ).fetchall()
        now_iso = utc_now_iso()
        for su in sec_users:
            self.conn.execute(
                "INSERT INTO notifications (recipient_user_slug, recipient_org_slug, letter_slug, title, message, channels_json, route_target, is_read, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)",
                (su["slug"], org_slug, letter_slug, title, message, '["app","email"]', route_target, now_iso),
            )
            idem_key = f"{event_type}:{letter_slug}:{su['slug']}:{int(time.time() * 1000)}"
            self.conn.execute(
                "INSERT OR IGNORE INTO email_logs (idempotency_key, letter_slug, recipient_email, event_type, subject, status, sent_at, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (idem_key, letter_slug, su["email"], event_type, f"[KOMETA] {title}", "SENT", now_iso, now_iso),
            )
        if not sec_users:
            self.conn.execute(
                "INSERT INTO notifications (recipient_org_slug, letter_slug, title, message, channels_json, route_target, is_read, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, 0, ?)",
                (org_slug, letter_slug, title, message, '["app","email"]', route_target, now_iso),
            )

    def submit_letter_with_snapshot(self, letter_slug: str, actor: sqlite3.Row, client_ip: str = "") -> None:
        def _op() -> None:
            letter = self.conn.execute("SELECT * FROM letters WHERE slug = ?", (letter_slug,)).fetchone()
            org = self.conn.execute("SELECT * FROM organizations WHERE slug = ?", (str(letter["org_slug"]),)).fetchone()
            tpl = self.conn.execute("SELECT * FROM letter_templates WHERE slug = ?", (str(letter["template_slug"]),)).fetchone()
            allowed_cats = json.loads(str(tpl["allowed_categories_json"] or "[]"))
            if allowed_cats and org["category"] not in allowed_cats:
                raise ApiError(400, f"Template '{tpl['name']}' tidak diizinkan untuk kategori {org['category']}.")

            fdata = json.loads(str(letter["form_data_json"] or "{}"))
            place = fdata.get("Tempat / Fasilitas") or fdata.get("Tempat") or ""
            start_date = fdata.get("Tanggal mulai") or fdata.get("Tanggal") or ""
            end_date = fdata.get("Tanggal selesai") or start_date
            start_time = fdata.get("Waktu mulai") or "08.00"
            end_time = fdata.get("Waktu selesai") or "17.00"

            if place and place != "__other" and start_date:
                fac_row = self.conn.execute("SELECT id, name FROM facilities WHERE LOWER(name) = LOWER(?)", (place,)).fetchone()
                if fac_row:
                    conflicts = self.find_facility_conflicts(fac_row["name"], start_date, end_date, start_time, end_time, letter_slug)
                    if conflicts:
                        c = conflicts[0]
                        raise ApiError(
                            400,
                            f"Jadwal fasilitas '{fac_row['name']}' bentrok dengan peminjaman terkonfirmasi milik {c['orgName']} ({c['startDate']} {c['startTime']}-{c['endTime']}).",
                        )

            now_iso = utc_now_iso()
            is_resubmit = str(letter["status"]) == "REVISI"
            existing_steps = self.conn.execute(
                "SELECT * FROM approval_steps WHERE letter_slug = ? ORDER BY step_order, id", (letter_slug,)
            ).fetchall()

            if is_resubmit and existing_steps:
                revised_step = next((s for s in existing_steps if s["status"] == "REVISED"), None) or next(
                    (s for s in existing_steps if s["status"] == "WAITING"), None
                )
                if revised_step:
                    self.conn.execute("UPDATE approval_steps SET status = 'ACTIVE', activated_at = ? WHERE id = ?", (now_iso, int(revised_step["id"])))
                    self.conn.execute(
                        "UPDATE approval_decisions SET decision = NULL, reject_category = '', note = '', decided_at = NULL WHERE step_id = ? AND decision = 'revisi'",
                        (int(revised_step["id"]),),
                    )
                self.conn.execute(
                    "UPDATE letters SET status = 'MENUNGGU_PERSETUJUAN', reject_category = '', updated_at = ? WHERE slug = ?",
                    (now_iso, letter_slug),
                )
                if place and place != "__other" and start_date:
                    fac_row = self.conn.execute("SELECT id, name FROM facilities WHERE LOWER(name) = LOWER(?)", (place,)).fetchone()
                    if fac_row:
                        self.conn.execute(
                            """INSERT INTO facility_bookings (facility_id, facility_name, letter_slug, org_slug, start_date, end_date, start_time, end_time, status, created_at, updated_at)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
                               ON CONFLICT(letter_slug, facility_name) DO UPDATE SET start_date = excluded.start_date, end_date = excluded.end_date, start_time = excluded.start_time, end_time = excluded.end_time, status = 'PENDING', updated_at = excluded.updated_at""",
                            (fac_row["id"], fac_row["name"], letter_slug, str(org["slug"]), start_date, end_date or start_date, start_time, end_time, now_iso, now_iso),
                        )
                self.record_audit(
                    str(actor["slug"]),
                    str(actor["full_name"]),
                    letter_slug,
                    "RESUBMIT_LETTER",
                    "Letter",
                    letter_slug,
                    f"Diajukan ulang setelah revisi ({letter['nomor']})",
                    {},
                    client_ip,
                )
                if revised_step:
                    self.notify_active_stage(letter_slug, int(revised_step["id"]), f"RESUBMIT_{int(time.time() * 1000)}")
                return

            wf = self.conn.execute("SELECT * FROM workflow_configs WHERE org_slug = ?", (str(org["slug"]),)).fetchone()
            by_type = json.loads(str(wf["by_type_json"] or "{}")) if wf else {}
            type_ov = by_type.get(str(tpl["slug"])) if isinstance(by_type, dict) else None
            ov_stages = type_ov.get("stages") if isinstance(type_ov, dict) else None
            base_stages = ov_stages if ov_stages else (json.loads(str(wf["stages_json"] or "[]")) if wf else [])

            if not wf or not wf["is_active"] or not base_stages:
                raise ApiError(400, f"Alur persetujuan aktif untuk {org['short']} belum dikonfigurasi oleh Administrator.")

            now_dt = datetime.now(timezone.utc)
            year = now_dt.year
            month = f"{now_dt.month:02d}"
            org_scope = str(org["org_scope"] or ("UKM" if org["category"] == "UKM" else "ORM"))

            nomor = letter["nomor"]
            if not nomor:
                self.conn.execute("INSERT OR IGNORE INTO letter_sequences (org_slug, year, last_seq) VALUES (?, ?, 0)", (str(org["slug"]), year))
                self.conn.execute("UPDATE letter_sequences SET last_seq = last_seq + 1 WHERE org_slug = ? AND year = ?", (str(org["slug"]), year))
                seq_row = self.conn.execute(
                    "SELECT last_seq FROM letter_sequences WHERE org_slug = ? AND year = ?", (str(org["slug"]), year)
                ).fetchone()
                nomor = f"{tpl['code']}/UBL/{org_scope}/{org['code']}/{int(seq_row['last_seq']):03d}/{month}/{year}"

            self.conn.execute("DELETE FROM approval_steps WHERE letter_slug = ?", (letter_slug,))
            bem_u_override = type_ov.get("bemU", "") if isinstance(type_ov, dict) else ""
            order_counter = 1
            created_steps: list[int] = []

            if letter["ketupel_user_slug"]:
                ku = self.conn.execute(
                    "SELECT slug, full_name FROM users WHERE slug = ? AND is_active = 1", (str(letter["ketupel_user_slug"]),)
                ).fetchone()
                if ku:
                    cur = self.conn.execute(
                        "INSERT INTO approval_steps (letter_slug, step_order, phase, mode, status, activated_at) VALUES (?, ?, ?, ?, ?, ?)",
                        (letter_slug, order_counter, "internal", "sequential", "ACTIVE" if order_counter == 1 else "WAITING", now_iso if order_counter == 1 else None),
                    )
                    step_id = int(cur.lastrowid)
                    created_steps.append(step_id)
                    self.conn.execute(
                        "INSERT INTO approval_decisions (step_id, kbom_user_slug, kbom_role, signer_name, signer_title) VALUES (?, ?, ?, ?, ?)",
                        (step_id, ku["slug"], "ketupel", ku["full_name"], f"Ketua Pelaksana {org['short']}"),
                    )
                    order_counter += 1

            ketua_user = self.conn.execute(
                """SELECT DISTINCT u.slug, u.full_name FROM users u
                   LEFT JOIN user_org_memberships m ON m.user_slug = u.slug AND m.org_slug = ?
                   WHERE u.is_active = 1 AND u.role = 'kbom' AND ((u.org_slug = ? AND u.kbom_role = 'ketua') OR (m.org_slug = ? AND m.kbom_role = 'ketua'))
                   LIMIT 1""",
                (str(org["slug"]), str(org["slug"]), str(org["slug"])),
            ).fetchone()
            if ketua_user:
                cur = self.conn.execute(
                    "INSERT INTO approval_steps (letter_slug, step_order, phase, mode, status, activated_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (letter_slug, order_counter, "internal", "sequential", "ACTIVE" if order_counter == 1 else "WAITING", now_iso if order_counter == 1 else None),
                )
                step_id = int(cur.lastrowid)
                created_steps.append(step_id)
                self.conn.execute(
                    "INSERT INTO approval_decisions (step_id, kbom_user_slug, kbom_role, signer_name, signer_title) VALUES (?, ?, ?, ?, ?)",
                    (step_id, ketua_user["slug"], "ketua", ketua_user["full_name"], f"Ketua Umum {org['short']}"),
                )
                order_counter += 1

            for st in base_stages:
                mode = "parallel" if st.get("mode") == "parallel" else "sequential"
                phase = st.get("phase") or "tahap2"
                cur = self.conn.execute(
                    "INSERT INTO approval_steps (letter_slug, step_order, phase, mode, status, activated_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (letter_slug, order_counter, phase, mode, "ACTIVE" if order_counter == 1 else "WAITING", now_iso if order_counter == 1 else None),
                )
                step_id = int(cur.lastrowid)
                created_steps.append(step_id)
                for raw_off in st.get("approvers") or []:
                    off = self.conn.execute("SELECT slug, name, title FROM campus_officials WHERE slug = ? AND is_active = 1", (str(raw_off),)).fetchone()
                    if off and bem_u_override and ("presma" in off["slug"].lower() or "presiden mahasiswa" in off["title"].lower()):
                        sub_off = self.conn.execute("SELECT slug, name, title FROM campus_officials WHERE slug = ? AND is_active = 1", (str(bem_u_override),)).fetchone()
                        if sub_off:
                            off = sub_off
                    if off:
                        self.conn.execute(
                            "INSERT INTO approval_decisions (step_id, official_slug, signer_name, signer_title) VALUES (?, ?, ?, ?)",
                            (step_id, off["slug"], off["name"], off["title"]),
                        )
                order_counter += 1

            tpl_suffix = f" ({tpl['code']})" if type_ov else ""
            snapshot_meta = {
                "workflowName": f"Alur {org['short']}{tpl_suffix}",
                "orgCategory": str(org["category"]),
                "templateSlug": str(tpl["slug"]),
                "totalSteps": len(created_steps),
                "snapshotAt": now_iso,
            }
            self.conn.execute(
                """UPDATE letters
                   SET nomor = ?, status = 'MENUNGGU_PERSETUJUAN', reject_category = '',
                       sekretaris_sig = ?, sekretaris_signed_at = ?,
                       submitted_at = COALESCE(submitted_at, ?),
                       snapshot_meta_json = ?, updated_at = ?
                   WHERE slug = ?""",
                (nomor, f"SG-{letter_slug}SEC", now_iso, now_iso, json.dumps(snapshot_meta), now_iso, letter_slug),
            )
            if place and place != "__other" and start_date:
                fac_row = self.conn.execute("SELECT id, name FROM facilities WHERE LOWER(name) = LOWER(?)", (place,)).fetchone()
                if fac_row:
                    self.conn.execute(
                        """INSERT INTO facility_bookings (facility_id, facility_name, letter_slug, org_slug, start_date, end_date, start_time, end_time, status, created_at, updated_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)
                           ON CONFLICT(letter_slug, facility_name) DO UPDATE SET start_date = excluded.start_date, end_date = excluded.end_date, start_time = excluded.start_time, end_time = excluded.end_time, status = 'PENDING', updated_at = excluded.updated_at""",
                        (fac_row["id"], fac_row["name"], letter_slug, str(org["slug"]), start_date, end_date or start_date, start_time, end_time, now_iso, now_iso),
                    )
            self.record_audit(
                str(actor["slug"]),
                str(actor["full_name"]),
                letter_slug,
                "SUBMIT_LETTER",
                "Letter",
                letter_slug,
                f"Diajukan resmi dengan nomor {nomor}",
                {"steps": len(created_steps)},
                client_ip,
            )
            if created_steps:
                self.notify_active_stage(letter_slug, created_steps[0], f"SUBMIT_{int(time.time() * 1000)}")

        self.with_tx(_op)

    def compute_analytics(self, user: sqlite3.Row, period: str, org_slug: str, category: str = "all") -> dict[str, Any]:
        all_rows = self.conn.execute("SELECT * FROM letters").fetchall()
        org_cat_lookup = {
            str(o["slug"]): str(o["category"]) for o in self.conn.execute("SELECT slug, category FROM organizations").fetchall()
        }
        scoped = [r for r in all_rows if self.can_view_letter(user, str(r["slug"]))]
        if user["role"] == "admin" and org_slug and org_slug != "all":
            scoped = [r for r in scoped if r["org_slug"] == org_slug]
        if category and category != "all":
            scoped = [r for r in scoped if org_cat_lookup.get(str(r["org_slug"]), "") == category]

        now_ts = time.time()
        now_year = datetime.now(timezone.utc).year

        def parse_iso_ts(val: str) -> float:
            try:
                return datetime.fromisoformat(str(val).replace("Z", "+00:00")).timestamp()
            except Exception:
                return now_ts

        if period == "30":
            scoped = [r for r in scoped if (now_ts - parse_iso_ts(r["created_at"])) <= 30 * 86400]
        elif period == "90":
            scoped = [r for r in scoped if (now_ts - parse_iso_ts(r["created_at"])) <= 90 * 86400]
        elif period == "year":
            scoped = [r for r in scoped if str(r["created_at"])[:4] == str(now_year)]

        letters = [self.serialize_letter(r) for r in scoped]
        total = len(letters)
        selesai = sum(1 for l in letters if l["status"] == "SELESAI")
        ditolak = sum(1 for l in letters if l["status"] == "DITOLAK")
        revisi = sum(1 for l in letters if l["status"] == "REVISI")
        draft = sum(1 for l in letters if l["status"] == "DRAFT")
        in_progress = sum(1 for l in letters if l["status"] in ("DIAJUKAN", "MENUNGGU_PERSETUJUAN", "ON_PROGRESS"))
        decided = selesai + ditolak
        success_rate = round((selesai / decided) * 100, 1) if decided else 0
        rejection_rate = round((ditolak / decided) * 100, 1) if decided else 0
        total_revisions = sum(int(l.get("revisionCount") or 0) for l in letters)

        hrs = []
        for l in letters:
            if l["status"] == "SELESAI" and l.get("submitted_at") and l.get("completed_at"):
                hrs.append((parse_iso_ts(l["completed_at"]) - parse_iso_ts(l["submitted_at"])) / 3600.0)
        avg_hours = round(sum(hrs) / len(hrs), 1) if hrs else 0

        months_map: dict[str, dict[str, int]] = {}
        type_map: dict[str, int] = {}
        rej_map: dict[str, int] = {}
        org_map: dict[str, dict[str, int]] = {}
        cat_map: dict[str, dict[str, int]] = {
            "HIMA": {"total": 0, "selesai": 0, "ditolak": 0, "revisi": 0},
            "BEM": {"total": 0, "selesai": 0, "ditolak": 0, "revisi": 0},
            "UKM": {"total": 0, "selesai": 0, "ditolak": 0, "revisi": 0},
            "Komunitas": {"total": 0, "selesai": 0, "ditolak": 0, "revisi": 0},
        }
        wait_map: dict[str, list[float]] = {}

        for l in letters:
            ym = str(l["created_at"])[:7]
            m = months_map.setdefault(ym, {"submitted": 0, "selesai": 0, "ditolak": 0})
            m["submitted"] += 1
            if l["status"] == "SELESAI":
                m["selesai"] += 1
            if l["status"] == "DITOLAK":
                m["ditolak"] += 1

            tname = l["typeName"]
            type_map[tname] = type_map.get(tname, 0) + 1
            if l["status"] == "DITOLAK" or (l["status"] == "REVISI" and l.get("reject_category")):
                rc = l.get("reject_category") or "lainnya"
                rej_map[rc] = rej_map.get(rc, 0) + 1

            oname = l["orgName"]
            og = org_map.setdefault(oname, {"total": 0, "selesai": 0, "ditolak": 0})
            og["total"] += 1
            if l["status"] == "SELESAI":
                og["selesai"] += 1
            if l["status"] == "DITOLAK":
                og["ditolak"] += 1

            ocat = l["orgCategory"]
            ce = cat_map.setdefault(ocat, {"total": 0, "selesai": 0, "ditolak": 0, "revisi": 0})
            ce["total"] += 1
            if l["status"] == "SELESAI":
                ce["selesai"] += 1
            if l["status"] == "DITOLAK":
                ce["ditolak"] += 1
            if l["status"] == "REVISI":
                ce["revisi"] += 1

            for st in l["steps"]:
                if st.get("activatedAt"):
                    end_t = parse_iso_ts(st["completedAt"]) if st.get("completedAt") else now_ts
                    diff_h = max(0.5, (end_t - parse_iso_ts(st["activatedAt"])) / 3600.0)
                    for ap in st["approvers"]:
                        wait_map.setdefault(ap["title"], []).append(diff_h)

        fac_map: dict[str, int] = {}
        for fe in self.conn.execute("SELECT place FROM calendar_events WHERE approved = 1").fetchall():
            if fe["place"]:
                fac_map[str(fe["place"])] = fac_map.get(str(fe["place"]), 0) + 1

        need_action = 0
        if user["role"] == "pejabat" and user["official_slug"]:
            need_action = int(
                self.conn.execute(
                    """SELECT COUNT(*) AS c FROM approval_decisions d
                       JOIN approval_steps s ON s.id = d.step_id
                       WHERE d.official_slug = ? AND d.decision IS NULL AND s.status = 'ACTIVE'""",
                    (str(user["official_slug"]),),
                ).fetchone()["c"]
            )
        elif user["role"] == "kbom":
            if user["kbom_role"] in ("ketua", "ketupel"):
                need_action = int(
                    self.conn.execute(
                        """SELECT COUNT(*) AS c FROM approval_decisions d
                           JOIN approval_steps s ON s.id = d.step_id
                           WHERE d.kbom_user_slug = ? AND d.decision IS NULL AND s.status = 'ACTIVE'""",
                        (str(user["slug"]),),
                    ).fetchone()["c"]
                )
            else:
                need_action = sum(1 for l in letters if l["status"] == "REVISI")

        return {
            "generatedAt": utc_now_iso(),
            "period": period,
            "scopeOrg": org_slug,
            "scopeCategory": category,
            "kpi": {
                "total": total,
                "selesai": selesai,
                "ditolak": ditolak,
                "revisi": revisi,
                "draft": draft,
                "inProgress": in_progress,
                "needAction": need_action,
                "successRate": success_rate,
                "rejectionRate": rejection_rate,
                "totalRevisions": total_revisions,
                "avgHours": avg_hours,
            },
            "monthlySeries": [{"month": k, **months_map[k]} for k in sorted(months_map.keys())],
            "byType": [{"name": k, "count": v} for k, v in sorted(type_map.items(), key=lambda x: -x[1])],
            "byCategory": [{"category": k, **v} for k, v in cat_map.items()],
            "rejectBreakdown": [{"category": k, "count": v} for k, v in sorted(rej_map.items(), key=lambda x: -x[1])],
            "bottlenecks": sorted(
                [{"role": r, "avgHours": round(sum(arr) / len(arr), 1), "samples": len(arr)} for r, arr in wait_map.items()],
                key=lambda x: -x["avgHours"],
            ),
            "byOrg": [{"org": k, **v} for k, v in sorted(org_map.items(), key=lambda x: -x[1]["total"])],
            "facilities": [{"facility": k, "bookings": v} for k, v in sorted(fac_map.items(), key=lambda x: -x[1])],
        }


OPENAPI_SPEC = {
    "openapi": "3.0.3",
    "info": {
        "title": "KOMETA API — Universitas Budi Luhur",
        "version": "2.0.0",
        "description": "REST API Korespondensi (Python/Django), Alur Persetujuan Sequential/Parallel, Dual-Layer QR HMAC-SHA256, HttpOnly JWT Cookie Auth, Kalender Peminjaman Fasilitas, Email Outbox, Audit Log Immutable, dan Analitik Eksekutif.",
    },
    "servers": [{"url": "/api"}],
    "paths": {
        "/health/": {"get": {"summary": "Database & server health check", "tags": ["System"]}},
        "/auth/bootstrap-status/": {"get": {"summary": "Check if first-run admin setup is required", "tags": ["Auth"]}},
        "/auth/bootstrap-admin/": {"post": {"summary": "Create first Administrator account (one-time atomic)", "tags": ["Auth"]}},
        "/auth/login/": {"post": {"summary": "Authenticate and set HttpOnly JWT cookies", "tags": ["Auth"]}},
        "/auth/refresh/": {"post": {"summary": "Rotate HttpOnly refresh/access JWT cookies", "tags": ["Auth"]}},
        "/auth/logout/": {"post": {"summary": "Revoke active JWT JTIs and clear cookies", "tags": ["Auth"]}},
        "/auth/me/": {"get": {"summary": "Current user profile & memberships", "tags": ["Auth"]}},
        "/users/": {"get": {"summary": "List users (Admin)", "tags": ["Admin"]}, "post": {"summary": "Create user with multi-org memberships", "tags": ["Admin"]}},
        "/organizations/": {"get": {"summary": "List KBOM organizations", "tags": ["Organizations"]}, "post": {"summary": "Create KBOM organization", "tags": ["Organizations"]}},
        "/workflows/": {"get": {"summary": "List organization approval workflows", "tags": ["Workflows"]}},
        "/workflows/{orgSlug}/": {"put": {"summary": "Configure sequential/parallel stages & overrides", "tags": ["Workflows"]}},
        "/letters/": {"get": {"summary": "List visible letters", "tags": ["Letters"]}, "post": {"summary": "Create draft or submit letter", "tags": ["Letters"]}},
        "/letters/{slug}/submit/": {"post": {"summary": "Submit letter with atomic numbering & workflow snapshot", "tags": ["Letters"]}},
        "/letters/{slug}/decide/": {"post": {"summary": "Approve, request revision, or reject active step", "tags": ["Approvals"]}},
        "/letters/{slug}/pdf/": {"get": {"summary": "Download A4 official PDF", "tags": ["Letters"]}},
        "/verify/{token}/": {"get": {"summary": "Public HMAC-SHA256 QR verification (Final or Per-Approver)", "tags": ["Verification"]}},
        "/facilities/check-conflict/": {"get": {"summary": "Check schedule overlap against confirmed facility bookings", "tags": ["Calendar"]}},
        "/facility-bookings/": {"get": {"summary": "List facility booking statuses & history", "tags": ["Calendar"]}},
        "/calendar/events/": {"get": {"summary": "List approved campus calendar events", "tags": ["Calendar"]}},
        "/audit-logs/": {"get": {"summary": "Admin read-only immutable system audit trail", "tags": ["Audit"]}},
        "/email-logs/": {"get": {"summary": "Email outbox & delivery audit logs", "tags": ["Notifications"]}},
        "/analytics/overview/": {"get": {"summary": "Real-time analytics with period, org, and category filters", "tags": ["Analytics"]}},
        "/analytics/export/pdf/": {"get": {"summary": "Export analytics report as PDF", "tags": ["Analytics"]}},
        "/analytics/export/xlsx/": {"get": {"summary": "Export analytics workbook as Excel (.xlsx)", "tags": ["Analytics"]}},
    },
}


class KometaPreviewHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "KOMETA-Python/2.0"

    def log_message(self, format: str, *args: Any) -> None:
        if os.environ.get("KOMETA_QUIET_LOG") != "1":
            super().log_message(format, *args)

    @property
    def db(self) -> KometaDatabase:
        return self.server.kometa_db  # type: ignore[attr-defined]

    @property
    def frontend_dir(self) -> Path:
        return self.server.frontend_dir  # type: ignore[attr-defined]

    def _is_https(self) -> bool:
        proto = (self.headers.get("X-Forwarded-Proto") or "").split(",")[0].strip().lower()
        return proto == "https"

    def _get_client_ip(self) -> str:
        fwd = self.headers.get("X-Forwarded-For") or ""
        if fwd:
            return fwd.split(",")[0].strip()[:64]
        return str(self.client_address[0])[:64]

    def _parse_cookies(self) -> dict[str, str]:
        raw = self.headers.get("Cookie")
        if not raw:
            return {}
        jar = cookies.SimpleCookie()
        try:
            jar.load(raw)
        except Exception:
            return {}
        return {k: v.value for k, v in jar.items()}

    def _make_cookie_header(self, name: str, value: str, max_age: int) -> str:
        secure = self._is_https()
        samesite = "None" if secure else "Lax"
        parts = [f"{name}={value}", "Path=/", f"Max-Age={max_age}", "HttpOnly", f"SameSite={samesite}"]
        if secure:
            parts.append("Secure")
        return "; ".join(parts)

    def _set_auth_cookies(self, headers_list: list[tuple[str, str]], access: str | None, refresh: str | None) -> None:
        if access is not None:
            headers_list.append(("Set-Cookie", self._make_cookie_header(ACCESS_COOKIE_NAME, access, ACCESS_TTL_SECONDS)))
        if refresh is not None:
            headers_list.append(("Set-Cookie", self._make_cookie_header(REFRESH_COOKIE_NAME, refresh, REFRESH_TTL_SECONDS)))

    def _clear_auth_cookies(self, headers_list: list[tuple[str, str]]) -> None:
        headers_list.append(("Set-Cookie", self._make_cookie_header(ACCESS_COOKIE_NAME, "", 0)))
        headers_list.append(("Set-Cookie", self._make_cookie_header(REFRESH_COOKIE_NAME, "", 0)))

    @staticmethod
    def _extract_origin(value: str | None) -> str:
        raw = (value or "").strip()
        if not raw or raw == "null":
            return ""
        parsed = urllib.parse.urlparse(raw)
        if parsed.scheme and parsed.netloc:
            return f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"
        return ""

    def _allowed_cookie_origins(self) -> set[str]:
        allowed = {
            "http://localhost:3000",
            "http://127.0.0.1:3000",
            "http://localhost:8000",
            "http://127.0.0.1:8000",
        }
        for env_key in ("FRONTEND_URL", "CORS_ALLOWED_ORIGINS", "CSRF_TRUSTED_ORIGINS"):
            for part in (os.environ.get(env_key) or "").split(","):
                orig = self._extract_origin(part)
                if orig:
                    allowed.add(orig)
        host = (self.headers.get("Host") or "").strip().lower()
        if host:
            allowed.add(f"http://{host}")
            allowed.add(f"https://{host}")
        return allowed

    def _validate_cookie_request_origin(self) -> None:
        if self.command.upper() in ("GET", "HEAD", "OPTIONS", "TRACE"):
            return
        origin_hdr = self.headers.get("Origin")
        referer_hdr = self.headers.get("Referer")
        sec_fetch_site = (self.headers.get("Sec-Fetch-Site") or "").strip().lower()
        allowed = self._allowed_cookie_origins()
        if origin_hdr is not None:
            origin = self._extract_origin(origin_hdr)
            if not origin or origin not in allowed:
                raise ApiError(403, "Origin permintaan tidak diizinkan untuk sesi cookie.")
            return
        if referer_hdr:
            ref_origin = self._extract_origin(referer_hdr)
            if not ref_origin or ref_origin not in allowed:
                raise ApiError(403, "Referer permintaan tidak diizinkan untuk sesi cookie.")
            return
        if sec_fetch_site in ("cross-site", "same-site"):
            raise ApiError(403, "Permintaan lintas situs tanpa header Origin yang sah ditolak.")

    def _cors_headers(self) -> list[tuple[str, str]]:
        raw_origin = self.headers.get("Origin")
        if not raw_origin:
            return []
        origin = self._extract_origin(raw_origin)
        if not origin or origin not in self._allowed_cookie_origins():
            return [("Vary", "Origin")]
        return [
            ("Access-Control-Allow-Origin", raw_origin.strip()),
            ("Access-Control-Allow-Credentials", "true"),
            ("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS"),
            ("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With"),
            ("Vary", "Origin"),
        ]

    def _read_raw_body(self) -> bytes:
        self._body_consumed = True
        cl = self.headers.get("Content-Length")
        if not cl:
            return b""
        try:
            length = int(cl)
        except ValueError:
            return b""
        if length <= 0:
            return b""
        if length > 20 * 1024 * 1024:
            raise ApiError(413, "Ukuran request melebihi batas.")
        return self.rfile.read(length)

    def _drain_unread_body(self) -> None:
        if getattr(self, "_body_consumed", False):
            return
        self._body_consumed = True
        cl = self.headers.get("Content-Length")
        if not cl:
            return
        try:
            length = int(cl)
        except ValueError:
            return
        if 0 < length <= 1024 * 1024:
            try:
                self.rfile.read(length)
            except Exception:
                pass
        elif length > 1024 * 1024:
            self.close_connection = True

    def _read_json(self) -> dict[str, Any]:
        raw = self._read_raw_body()
        if not raw:
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def _send_bytes(
        self,
        status: int,
        body: bytes,
        content_type: str,
        extra_headers: list[tuple[str, str]] | None = None,
    ) -> None:
        self._drain_unread_body()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store" if content_type.startswith("application/json") else "no-cache")
        for k, v in self._cors_headers():
            self.send_header(k, v)
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD" and body:
            self.wfile.write(body)

    def _send_json(self, status: int, data: Any, extra_headers: list[tuple[str, str]] | None = None) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self._send_bytes(status, body, "application/json; charset=utf-8", extra_headers=extra_headers)

    def _send_no_content(self, status: int = 204, extra_headers: list[tuple[str, str]] | None = None) -> None:
        self._drain_unread_body()
        self.send_response(status)
        self.send_header("Content-Length", "0")
        for k, v in self._cors_headers():
            self.send_header(k, v)
        if extra_headers:
            for k, v in extra_headers:
                self.send_header(k, v)
        self.end_headers()

    def _get_auth_user(self, required: bool = True) -> sqlite3.Row | None:
        auth_hdr = self.headers.get("Authorization") or ""
        token = ""
        used_cookie = False
        if auth_hdr.startswith("Bearer "):
            token = auth_hdr[7:].strip()
        if not token:
            token = self._parse_cookies().get(ACCESS_COOKIE_NAME, "")
            used_cookie = bool(token)
        decoded = self.db.verify_jwt(token) if token else None
        if not decoded or decoded.get("kind") != "access" or not isinstance(decoded.get("sub"), str):
            if required:
                raise ApiError(401, "Autentikasi diperlukan atau token kedaluwarsa.")
            return None
        user = self.db.conn.execute("SELECT * FROM users WHERE slug = ?", (decoded["sub"],)).fetchone()
        if not user or not user["is_active"]:
            if required:
                raise ApiError(401, "Akun tidak ditemukan atau dinonaktifkan.")
            return None
        if used_cookie:
            self._validate_cookie_request_origin()
        return user

    def _require_admin(self, user: sqlite3.Row) -> None:
        if user["role"] != "admin":
            raise ApiError(403, "Hak akses khusus Administrator.")

    def do_OPTIONS(self) -> None:
        self._send_no_content(204)

    def do_HEAD(self) -> None:
        self.do_GET()

    def do_GET(self) -> None:
        self._dispatch()

    def do_POST(self) -> None:
        self._dispatch()

    def do_PATCH(self) -> None:
        self._dispatch()

    def do_PUT(self) -> None:
        self._dispatch()

    def do_DELETE(self) -> None:
        self._dispatch()

    def _dispatch(self) -> None:
        self._body_consumed = False
        parsed = urllib.parse.urlsplit(self.path)
        raw_path = urllib.parse.unquote(parsed.path)
        qs = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)

        def q1(key: str, default: str = "") -> str:
            vals = qs.get(key)
            return vals[0] if vals else default

        try:
            if raw_path in ("/health", "/healthz"):
                self._send_json(200, {"status": "ok"})
                return
            if raw_path.startswith("/api/"):
                self._handle_api(raw_path, q1)
                return
            if raw_path.startswith("/uploads/") or raw_path.startswith("/media/"):
                self._serve_upload(raw_path)
                return
            self._serve_frontend(raw_path)
        except ApiError as err:
            self._send_json(err.status, {"detail": err.detail})
        except Exception as exc:
            self._send_json(500, {"detail": f"Kesalahan server internal: {exc}"})

    # ── Static Frontend & Upload Serving ───────────────────────────
    def _serve_upload(self, raw_path: str) -> None:
        rel = raw_path.split("/", 2)[-1]
        filename = os.path.basename(rel)
        target = (self.db.upload_dir / filename).resolve()
        if not target.is_file() or self.db.upload_dir.resolve() not in target.parents:
            self._send_json(404, {"detail": "File tidak ditemukan."})
            return
        ctype, _ = mimetypes.guess_type(str(target))
        self._send_bytes(200, target.read_bytes(), ctype or "application/octet-stream")

    def _serve_frontend(self, raw_path: str) -> None:
        norm = raw_path.rstrip("/") or "/"
        # Direct static asset lookup (CSS, JS, images, HTML)
        rel = norm.lstrip("/")
        candidate = (self.frontend_dir / rel).resolve()
        if rel and self.frontend_dir.resolve() in candidate.parents and candidate.is_file():
            ctype, _ = mimetypes.guess_type(str(candidate))
            self._send_bytes(200, candidate.read_bytes(), ctype or "application/octet-stream")
            return
        if rel and not rel.endswith(".html"):
            html_cand = (self.frontend_dir / f"{rel}.html").resolve()
            if self.frontend_dir.resolve() in html_cand.parents and html_cand.is_file():
                self._send_bytes(200, html_cand.read_bytes(), "text/html; charset=utf-8")
                return

        # Clean-URL & dynamic detail route mapping
        route_map = {
            "/": "index.html",
            "/login": "login.html",
            "/dashboard": "dashboard.html",
            "/antrian": "surat/daftar.html",
            "/draft": "surat/daftar.html",
            "/riwayat": "surat/daftar.html",
            "/arsip": "surat/daftar.html",
            "/buat": "surat/buat.html",
            "/surat/buat": "surat/buat.html",
            "/surat/daftar": "surat/daftar.html",
            "/pejabat/persetujuan": "pejabat/persetujuan.html",
            "/workflow": "admin/workflow.html",
            "/admin/workflow": "admin/workflow.html",
            "/pengguna": "admin/pengguna.html",
            "/admin/pengguna": "admin/pengguna.html",
            "/unit": "admin/organisasi.html",
            "/admin/unit": "admin/organisasi.html",
            "/kbom": "admin/organisasi.html",
            "/admin/organisasi": "admin/organisasi.html",
            "/template": "admin/template.html",
            "/admin/template": "admin/template.html",
            "/admin/analytics": "admin/analytics.html",
            "/kalender": "kalender.html",
            "/notifikasi": "notifikasi.html",
            "/pengaturan": "pengaturan.html",
            "/audit-log": "audit-log.html",
            "/verifikasi": "verifikasi/index.html",
        }
        target_rel = route_map.get(norm)
        if not target_rel:
            if re.match(r"^/verifikasi/[^/]+$", norm):
                target_rel = "verifikasi/index.html"
            elif re.match(r"^/surat/[^/]+$", norm):
                target_rel = "surat/detail.html"
            elif re.match(r"^/(?:admin/)?pengguna/[^/]+$", norm):
                target_rel = "admin/pengguna.html"
            elif re.match(r"^/(?:admin/)?(?:unit|kbom|organisasi)(?:/.*)?$", norm):
                target_rel = "admin/organisasi.html"
            elif re.match(r"^/(?:admin/)?template/[^/]+$", norm):
                target_rel = "admin/template.html"

        if target_rel:
            html_file = self.frontend_dir / target_rel
            if html_file.is_file():
                self._send_bytes(200, html_file.read_bytes(), "text/html; charset=utf-8")
                return

        self._send_bytes(404, b"<h1>404 - Halaman tidak ditemukan</h1>", "text/html; charset=utf-8")

    # ── REST API Dispatcher ────────────────────────────────────────
    def _handle_api(self, raw_path: str, q1) -> None:
        path = raw_path.rstrip("/") or "/"
        method = self.command.upper()

        with self.db.lock:
            # ── Health & OpenAPI ────────────────────────────────────
            if path == "/api/health" and method == "GET":
                try:
                    self.db.conn.execute("SELECT 1").fetchone()
                    self._send_json(200, {"status": "ok", "database": True})
                except Exception:
                    self._send_json(
                        503,
                        {
                            "status": "unhealthy",
                            "database": False,
                            "detail": "Layanan basis data sedang tidak tersedia.",
                        },
                    )
                return

            if path in ("/api/openapi.json", "/api/schema") and method == "GET":
                self._send_json(200, OPENAPI_SPEC)
                return

            if path == "/api/docs" and method == "GET":
                rows_html = []
                for p, methods in OPENAPI_SPEC["paths"].items():
                    for m, meta in methods.items():
                        rows_html.append(
                            f"<tr><td><code>{m.upper()}</code></td><td><code>/api{html.escape(p)}</code></td>"
                            f"<td>{html.escape(meta['summary'])}</td><td>{html.escape(', '.join(meta.get('tags', [])))}</td></tr>"
                        )
                doc_html = (
                    "<!doctype html><html lang='id'><head><meta charset='utf-8'><title>KOMETA OpenAPI Docs</title>"
                    "<style>body{font-family:system-ui,sans-serif;max-width:980px;margin:32px auto;padding:0 16px;color:#0f172a}"
                    "h1{font-size:22px}table{width:100%;border-collapse:collapse;margin-top:16px}"
                    "th,td{border:1px solid #cbd5e1;padding:8px 10px;text-align:left;font-size:13px}"
                    "th{background:#f1f5f9}code{background:#f8fafc;padding:2px 5px;border-radius:4px}</style></head>"
                    f"<body><h1>KOMETA REST API Documentation (OpenAPI 3.0.3)</h1><p>{html.escape(OPENAPI_SPEC['info']['description'])}</p>"
                    "<p>Spec JSON: <a href='/api/openapi.json'>/api/openapi.json</a></p>"
                    f"<table><thead><tr><th>Method</th><th>Endpoint</th><th>Summary</th><th>Tag</th></tr></thead><tbody>{''.join(rows_html)}</tbody></table></body></html>"
                )
                self._send_bytes(200, doc_html.encode("utf-8"), "text/html; charset=utf-8")
                return

            # ── Bootstrap & Auth ───────────────────────────────────
            if path == "/api/auth/bootstrap-status" and method == "GET":
                admin_count = int(self.db.conn.execute("SELECT COUNT(*) AS c FROM users WHERE role = 'admin' AND is_active = 1").fetchone()["c"])
                user_count = int(self.db.conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()["c"])
                auth_user = self._get_auth_user(required=False)
                self._send_json(
                    200,
                    {
                        "needsAdminSetup": admin_count == 0,
                        "adminCount": admin_count,
                        "userCount": user_count,
                        "authenticated": auth_user is not None,
                        "bootstrapSecretRequired": bool((os.environ.get("ADMIN_BOOTSTRAP_SECRET") or "").strip()),
                    },
                )
                return

            if path == "/api/auth/bootstrap-admin" and method == "POST":
                existing = int(self.db.conn.execute("SELECT COUNT(*) AS c FROM users WHERE role = 'admin'").fetchone()["c"])
                if existing > 0:
                    raise ApiError(403, "Administrator awal sudah dikonfigurasi. Silakan masuk melalui form Login menggunakan akun Administrator Anda.")
                body = self._read_json()
                configured_bootstrap_secret = (os.environ.get("ADMIN_BOOTSTRAP_SECRET") or "").strip()
                if configured_bootstrap_secret:
                    provided_secret = (
                        self.headers.get("X-Bootstrap-Secret")
                        or str(body.get("bootstrap_secret") or "")
                    ).strip()
                    if not provided_secret or not hmac.compare_digest(provided_secret, configured_bootstrap_secret):
                        raise ApiError(403, "Kode bootstrap Administrator tidak valid atau tidak disertakan.")
                email = str(body.get("email") or "").strip().lower()
                full_name = str(body.get("full_name") or "").strip()
                pw = str(body.get("password") or "")
                if not email or "@" not in email:
                    raise ApiError(400, "Alamat email universitas yang valid wajib diisi.")
                if not full_name:
                    raise ApiError(400, "Nama lengkap Administrator wajib diisi.")
                if len(pw) < 8:
                    raise ApiError(400, "Kata sandi Administrator minimal 8 karakter.")
                slug = f"u-adm-{int(time.time() * 1000):x}"
                now_iso = utc_now_iso()
                try:
                    self.db.conn.execute(
                        "INSERT INTO users (slug, email, password_hash, full_name, role, kbom_role, org_slug, official_slug, is_active, created_at) "
                        "VALUES (?, ?, ?, ?, 'admin', '', NULL, NULL, 1, ?)",
                        (slug, email, self.db.hash_password(pw), full_name, now_iso),
                    )
                except sqlite3.IntegrityError:
                    raise ApiError(400, "Email sudah digunakan.")
                self.db.record_audit(slug, full_name, None, "BOOTSTRAP_ADMIN", "User", slug, f"Administrator awal dibuat: {email}", {}, self._get_client_ip())
                user = self.db.conn.execute("SELECT * FROM users WHERE slug = ?", (slug,)).fetchone()
                access = self.db.sign_jwt({"sub": user["slug"], "kind": "access"}, ACCESS_TTL_SECONDS)
                refresh = self.db.sign_jwt({"sub": user["slug"], "kind": "refresh"}, REFRESH_TTL_SECONDS)
                hdrs: list[tuple[str, str]] = []
                self._set_auth_cookies(hdrs, access, refresh)
                self._send_json(201, {"user": self.db.serialize_user(user)}, extra_headers=hdrs)
                return

            if path == "/api/auth/login" and method == "POST":
                body = self._read_json()
                email = str(body.get("email") or "").strip().lower()
                pw = str(body.get("password") or "")
                if not email or not pw:
                    raise ApiError(400, "Email dan kata sandi wajib diisi.")
                user = self.db.conn.execute("SELECT * FROM users WHERE LOWER(email) = ?", (email,)).fetchone()
                if not user or not self.db.verify_password(pw, str(user["password_hash"])):
                    self.db.record_audit(str(user["slug"]) if user else None, email, None, "LOGIN", "User", email, "Percobaan login gagal", {}, self._get_client_ip(), "FAILED")
                    raise ApiError(401, "Email atau kata sandi salah.")
                if not user["is_active"]:
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "LOGIN", "User", str(user["slug"]), "Akun dinonaktifkan", {}, self._get_client_ip(), "FAILED")
                    raise ApiError(403, "Akun Anda dinonaktifkan. Hubungi Administrator.")
                self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "LOGIN", "User", str(user["slug"]), f"Login berhasil ({user['email']})", {}, self._get_client_ip(), "SUCCESS")
                access = self.db.sign_jwt({"sub": user["slug"], "kind": "access"}, ACCESS_TTL_SECONDS)
                refresh = self.db.sign_jwt({"sub": user["slug"], "kind": "refresh"}, REFRESH_TTL_SECONDS)
                hdrs: list[tuple[str, str]] = []
                self._set_auth_cookies(hdrs, access, refresh)
                self._send_json(200, {"user": self.db.serialize_user(user)}, extra_headers=hdrs)
                return

            if path == "/api/auth/refresh" and method == "POST":
                body = self._read_json()
                cookie_map = self._parse_cookies()
                if not body.get("refresh") and cookie_map.get(REFRESH_COOKIE_NAME):
                    self._validate_cookie_request_origin()
                ref = str(body.get("refresh") or cookie_map.get(REFRESH_COOKIE_NAME) or "")
                decoded = self.db.verify_jwt(ref) if ref else None
                if not decoded or decoded.get("kind") != "refresh" or not isinstance(decoded.get("sub"), str):
                    hdrs: list[tuple[str, str]] = []
                    self._clear_auth_cookies(hdrs)
                    self._send_json(401, {"detail": "Refresh token tidak valid atau kedaluwarsa."}, extra_headers=hdrs)
                    return
                user = self.db.conn.execute("SELECT * FROM users WHERE slug = ? AND is_active = 1", (decoded["sub"],)).fetchone()
                if not user:
                    raise ApiError(401, "Akun tidak ditemukan atau dinonaktifkan.")
                # Rotate refresh token & revoke previous JTI
                self.db.revoke_token_str(ref, "refresh")
                new_access = self.db.sign_jwt({"sub": user["slug"], "kind": "access"}, ACCESS_TTL_SECONDS)
                new_refresh = self.db.sign_jwt({"sub": user["slug"], "kind": "refresh"}, REFRESH_TTL_SECONDS)
                hdrs = []
                self._set_auth_cookies(hdrs, new_access, new_refresh)
                self._send_json(200, {"detail": "Sesi diperbarui.", "user": self.db.serialize_user(user)}, extra_headers=hdrs)
                return

            if path == "/api/auth/logout" and method == "POST":
                body = self._read_json()
                cookie_map = self._parse_cookies()
                auth_hdr = self.headers.get("Authorization") or ""
                if not auth_hdr.startswith("Bearer ") and (cookie_map.get(ACCESS_COOKIE_NAME) or cookie_map.get(REFRESH_COOKIE_NAME)):
                    self._validate_cookie_request_origin()
                bearer = auth_hdr[7:].strip() if auth_hdr.startswith("Bearer ") else ""
                for tok, ttype in (
                    (bearer, "access"),
                    (cookie_map.get(ACCESS_COOKIE_NAME, ""), "access"),
                    (str(body.get("refresh") or cookie_map.get(REFRESH_COOKIE_NAME) or ""), "refresh"),
                ):
                    if tok:
                        self.db.revoke_token_str(tok, ttype)
                hdrs: list[tuple[str, str]] = []
                self._clear_auth_cookies(hdrs)
                self._send_json(200, {"detail": "Berhasil keluar."}, extra_headers=hdrs)
                return

            if path == "/api/auth/me" and method == "GET":
                user = self._get_auth_user(required=True)
                assert user is not None
                self._send_json(200, self.db.serialize_user(user))
                return

            if path == "/api/auth/me/preferences" and method == "PATCH":
                user = self._get_auth_user(required=True)
                assert user is not None
                body = self._read_json()
                full_name = str(body.get("full_name")).strip() if body.get("full_name") else str(user["full_name"])
                theme = body.get("theme") if body.get("theme") in ("light", "dark") else str(user["theme"])
                lang = body.get("lang") if body.get("lang") in ("id", "en") else str(user["lang"])
                prefs = json.dumps(body.get("notif_prefs")) if body.get("notif_prefs") is not None else str(user["notif_prefs"])
                self.db.conn.execute(
                    "UPDATE users SET full_name = ?, theme = ?, lang = ?, notif_prefs = ? WHERE slug = ?",
                    (full_name, theme, lang, prefs, str(user["slug"])),
                )
                updated = self.db.conn.execute("SELECT * FROM users WHERE slug = ?", (str(user["slug"]),)).fetchone()
                self._send_json(200, self.db.serialize_user(updated))
                return

            if path == "/api/auth/change-password" and method == "POST":
                user = self._get_auth_user(required=True)
                assert user is not None
                body = self._read_json()
                old_pw = str(body.get("old_password") or "")
                new_pw = str(body.get("new_password") or "")
                if not self.db.verify_password(old_pw, str(user["password_hash"])):
                    raise ApiError(400, "Kata sandi lama tidak sesuai.")
                if len(new_pw) < 8:
                    raise ApiError(400, "Kata sandi baru minimal 8 karakter.")
                self.db.conn.execute("UPDATE users SET password_hash = ? WHERE slug = ?", (self.db.hash_password(new_pw), str(user["slug"])))
                self._send_json(200, {"detail": "Kata sandi berhasil diperbarui."})
                return

            # ── Public QR Verify ───────────────────────────────────
            m_ver = re.match(r"^/api/verify/([^/]+)$", path)
            if m_ver and method == "GET":
                tok = urllib.parse.unquote(m_ver.group(1)).strip()
                fv = self.db.conn.execute("SELECT * FROM final_verifications WHERE token = ?", (tok,)).fetchone()
                if fv:
                    ltr = self.db.conn.execute("SELECT * FROM letters WHERE slug = ?", (str(fv["letter_slug"]),)).fetchone()
                    if not ltr or ltr["status"] != "SELESAI" or not fv["is_valid"]:
                        self._send_json(400, {"valid": False, "kind": "final", "token": tok, "status": ltr["status"] if ltr else "INVALID", "detail": "Dokumen tidak sah / dibatalkan / ditolak."})
                        return
                    org = self.db.conn.execute("SELECT name, category FROM organizations WHERE slug = ?", (str(ltr["org_slug"]),)).fetchone()
                    tpl = self.db.conn.execute("SELECT name FROM letter_templates WHERE slug = ?", (str(ltr["template_slug"]),)).fetchone()
                    approvers = [
                        {
                            "name": a["signer_name"],
                            "title": a["signer_title"],
                            "approvedAt": a["decided_at"],
                            "order": a["approval_order"],
                            "approvedAfter": a["approved_after_text"],
                            "sigCode": a["sig_code"],
                        }
                        for a in self.db.conn.execute(
                            """SELECT q.signer_name, q.signer_title, d.decided_at, q.approval_order, q.approved_after_text, q.sig_code
                               FROM approval_decisions d
                               JOIN approval_steps s ON s.id = d.step_id
                               LEFT JOIN approval_qr_codes q ON q.decision_id = d.id
                               WHERE s.letter_slug = ? AND d.decision = 'setuju'
                               ORDER BY s.step_order, d.id""",
                            (str(ltr["slug"]),),
                        ).fetchall()
                    ]
                    self._send_json(
                        200,
                        {
                            "valid": True,
                            "kind": "final",
                            "token": fv["token"],
                            "nomor": ltr["nomor"],
                            "subject": ltr["subject"],
                            "templateName": tpl["name"],
                            "orgName": org["name"],
                            "orgCategory": org["category"],
                            "letterDate": ltr["submitted_at"] or ltr["created_at"],
                            "completedAt": ltr["completed_at"],
                            "status": ltr["status"],
                            "approvers": approvers,
                        },
                    )
                    return

                qr = self.db.conn.execute(
                    """SELECT q.*, s.letter_slug
                       FROM approval_qr_codes q
                       JOIN approval_decisions d ON d.id = q.decision_id
                       JOIN approval_steps s ON s.id = d.step_id
                       WHERE q.sig_code = ?""",
                    (tok,),
                ).fetchone()
                if qr:
                    ltr = self.db.conn.execute("SELECT * FROM letters WHERE slug = ?", (str(qr["letter_slug"]),)).fetchone()
                    if not ltr or qr["is_revoked"] or ltr["status"] == "DITOLAK":
                        self._send_json(400, {"valid": False, "kind": "signer", "token": tok, "status": ltr["status"] if ltr else "REVOKED", "detail": "Tanda tangan QR ini dicabut atau surat berstatus Ditolak."})
                        return
                    org = self.db.conn.execute("SELECT name, category FROM organizations WHERE slug = ?", (str(ltr["org_slug"]),)).fetchone()
                    self._send_json(
                        200,
                        {
                            "valid": True,
                            "kind": "signer",
                            "token": qr["sig_code"],
                            "nomor": ltr["nomor"],
                            "subject": ltr["subject"],
                            "orgName": org["name"],
                            "orgCategory": org["category"],
                            "letterDate": ltr["submitted_at"] or ltr["created_at"],
                            "status": ltr["status"],
                            "signer": {
                                "name": qr["signer_name"],
                                "title": qr["signer_title"],
                                "nip": qr["signer_nip"],
                                "approvedAt": qr["issued_at"],
                                "order": qr["approval_order"],
                                "approvedAfter": qr["approved_after_text"],
                                "sigCode": qr["sig_code"],
                            },
                        },
                    )
                    return

                self._send_json(404, {"valid": False, "token": tok, "detail": "Kode verifikasi tidak ditemukan dalam database KOMETA."})
                return

            # All routes below require authenticated user
            user = self._get_auth_user(required=True)
            assert user is not None

            # ── Users (Admin) ──────────────────────────────────────
            if path == "/api/users":
                self._require_admin(user)
                if method == "GET":
                    rows = [self.db.serialize_user(r) for r in self.db.conn.execute("SELECT * FROM users ORDER BY id").fetchall()]
                    self._send_json(200, rows)
                    return
                if method == "POST":
                    body = self._read_json()
                    email = str(body.get("email") or "").strip().lower()
                    full_name = str(body.get("full_name") or "").strip()
                    pw = str(body.get("password") or "")
                    role = str(body.get("role") or body.get("role_code") or "kbom")
                    if not email or not full_name:
                        raise ApiError(400, "Email dan nama lengkap wajib diisi.")
                    if len(pw) < 8:
                        raise ApiError(400, "Kata sandi wajib diisi minimal 8 karakter.")
                    slug = str(body.get("slug") or f"u-{int(time.time() * 1000)}-{secrets.token_hex(2)}")
                    org_id = body.get("org_id") or body.get("org_slug") or None
                    off_id = body.get("official_id") or body.get("official_slug") or None
                    kbom_role = str(body.get("kbom_role") or "")
                    try:
                        self.db.conn.execute(
                            "INSERT INTO users (slug, email, password_hash, full_name, role, kbom_role, org_slug, official_slug, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)",
                            (slug, email, self.db.hash_password(pw), full_name, role, kbom_role, org_id, off_id, utc_now_iso()),
                        )
                        self.db.sync_user_memberships(slug, body.get("memberships_input"), str(org_id) if org_id else None, kbom_role)
                        self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "CREATE_USER", "User", slug, f"Membuat pengguna {email}")
                    except sqlite3.IntegrityError:
                        raise ApiError(400, "Email atau slug sudah terdaftar.")
                    created = self.db.conn.execute("SELECT * FROM users WHERE slug = ?", (slug,)).fetchone()
                    self._send_json(201, self.db.serialize_user(created))
                    return

            m_usr_act = re.match(r"^/api/users/([^/]+)/activity$", path)
            if m_usr_act and method == "GET":
                self._require_admin(user)
                slug = m_usr_act.group(1)
                logs = self.db.conn.execute(
                    """SELECT a.*, l.subject AS letter_subject
                       FROM audit_logs a
                       LEFT JOIN letters l ON l.slug = a.letter_slug
                       WHERE a.actor_slug = ? OR (a.entity_type = 'User' AND a.entity_id = ?)
                       ORDER BY a.created_at DESC, a.id DESC LIMIT 100""",
                    (slug, slug),
                ).fetchall()
                self._send_json(
                    200,
                    [
                        {
                            "id": l["id"],
                            "action": l["action"],
                            "entityType": l["entity_type"],
                            "entityId": l["entity_id"],
                            "letterSlug": l["letter_slug"] or None,
                            "letterSubject": l["letter_subject"] or None,
                            "actorEmail": None,
                            "note": l["note"],
                            "metadata": json.loads(str(l["metadata_json"] or "{}")),
                            "createdAt": l["created_at"],
                        }
                        for l in logs
                    ],
                )
                return

            m_usr_pw = re.match(r"^/api/users/([^/]+)/reset-password$", path)
            if m_usr_pw and method == "POST":
                self._require_admin(user)
                target = self.db.conn.execute("SELECT * FROM users WHERE slug = ?", (m_usr_pw.group(1),)).fetchone()
                if not target:
                    raise ApiError(404, "Pengguna tidak ditemukan.")
                body = self._read_json()
                new_pw = str(body.get("new_password") or "")
                if len(new_pw) < 8:
                    raise ApiError(400, "Kata sandi baru minimal 8 karakter.")
                self.db.conn.execute("UPDATE users SET password_hash = ? WHERE slug = ?", (self.db.hash_password(new_pw), str(target["slug"])))
                self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "RESET_USER_PASSWORD", "User", str(target["slug"]), f"Reset kata sandi {target['email']}")
                self._send_json(200, {"detail": f"Kata sandi untuk {target['email']} berhasil direset."})
                return

            m_usr = re.match(r"^/api/users/([^/]+)$", path)
            if m_usr:
                self._require_admin(user)
                slug = m_usr.group(1)
                target = self.db.conn.execute("SELECT * FROM users WHERE slug = ?", (slug,)).fetchone()
                if not target:
                    raise ApiError(404, "Pengguna tidak ditemukan.")
                if method == "GET":
                    self._send_json(200, self.db.serialize_user(target))
                    return
                if method == "PATCH":
                    body = self._read_json()
                    next_active = (1 if body["is_active"] else 0) if isinstance(body.get("is_active"), bool) else int(target["is_active"])
                    if target["slug"] == user["slug"] and next_active == 0:
                        raise ApiError(400, "Tidak dapat menonaktifkan akun Anda sendiri.")
                    next_role = str(body.get("role") or body.get("role_code") or target["role"])
                    next_email = str(body["email"]).strip().lower() if body.get("email") else str(target["email"])
                    next_name = str(body["full_name"]).strip() if body.get("full_name") else str(target["full_name"])
                    next_kbom_role = str(body["kbom_role"]) if "kbom_role" in body else str(target["kbom_role"] or "")
                    if "org_id" in body:
                        next_org = body["org_id"] or None
                    elif "org_slug" in body:
                        next_org = body["org_slug"] or None
                    else:
                        next_org = target["org_slug"]
                    if "official_id" in body:
                        next_off = body["official_id"] or None
                    elif "official_slug" in body:
                        next_off = body["official_slug"] or None
                    else:
                        next_off = target["official_slug"]

                    self.db.conn.execute(
                        "UPDATE users SET email = ?, full_name = ?, role = ?, kbom_role = ?, org_slug = ?, official_slug = ?, is_active = ? WHERE slug = ?",
                        (next_email, next_name, next_role, next_kbom_role, next_org, next_off, next_active, str(target["slug"])),
                    )
                    if body.get("password") and len(str(body["password"])) >= 8:
                        self.db.conn.execute("UPDATE users SET password_hash = ? WHERE slug = ?", (self.db.hash_password(str(body["password"])), str(target["slug"])))
                    self.db.sync_user_memberships(str(target["slug"]), body.get("memberships_input"), str(next_org) if next_org else None, next_kbom_role)
                    role_changed = str(target["role"]) != next_role or str(target["kbom_role"] or "") != next_kbom_role
                    self.db.record_audit(
                        str(user["slug"]),
                        str(user["full_name"]),
                        None,
                        "CHANGE_ROLE" if role_changed else "UPDATE_USER",
                        "User",
                        str(target["slug"]),
                        f"Mengubah role {next_email}: {target['role']}/{target['kbom_role'] or '-'} -> {next_role}/{next_kbom_role or '-'}" if role_changed else f"Memperbarui pengguna {next_email}",
                        {"previousRole": target["role"], "nextRole": next_role, "previousKbomRole": target["kbom_role"], "nextKbomRole": next_kbom_role},
                        self._get_client_ip(),
                    )
                    updated = self.db.conn.execute("SELECT * FROM users WHERE slug = ?", (str(target["slug"]),)).fetchone()
                    self._send_json(200, self.db.serialize_user(updated))
                    return
                if method == "DELETE":
                    if target["slug"] == user["slug"]:
                        raise ApiError(400, "Tidak dapat menghapus atau menonaktifkan akun Anda sendiri.")
                    if q1("mode") == "deactivate":
                        self.db.conn.execute("UPDATE users SET is_active = 0 WHERE slug = ?", (str(target["slug"]),))
                        self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "DEACTIVATE_USER", "User", str(target["slug"]), f"Menonaktifkan {target['email']}")
                        self._send_no_content(204)
                        return
                    used_l = int(self.db.conn.execute("SELECT COUNT(*) AS c FROM letters WHERE created_by_slug = ? OR ketupel_user_slug = ?", (slug, slug)).fetchone()["c"])
                    used_d = int(self.db.conn.execute("SELECT COUNT(*) AS c FROM approval_decisions WHERE kbom_user_slug = ?", (slug,)).fetchone()["c"])
                    if used_l > 0 or used_d > 0:
                        raise ApiError(400, "Pengguna memiliki riwayat surat atau persetujuan sehingga tidak dapat dihapus permanen. Nonaktifkan akun sebagai gantinya.")
                    self.db.conn.execute("UPDATE organizations SET secretary_user_slug = NULL WHERE secretary_user_slug = ?", (slug,))
                    self.db.conn.execute("DELETE FROM users WHERE slug = ?", (slug,))
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "DELETE_USER", "User", slug, f"Menghapus pengguna {target['email']}")
                    self._send_no_content(204)
                    return

            # ── Campus Units ───────────────────────────────────────
            if path == "/api/units":
                if method == "GET":
                    rows = [
                        {"id": u["slug"], "slug": u["slug"], "name": u["name"], "code": u["code"], "kind": u["kind"], "is_active": bool(u["is_active"])}
                        for u in self.db.conn.execute("SELECT * FROM campus_units ORDER BY rowid").fetchall()
                    ]
                    self._send_json(200, rows)
                    return
                if method == "POST":
                    self._require_admin(user)
                    body = self._read_json()
                    name = str(body.get("name") or "").strip()
                    code = str(body.get("code") or "").strip().upper()
                    kind = str(body.get("kind") or "Fakultas").strip()
                    if not name or not code:
                        raise ApiError(400, "Nama dan kode unit/fakultas wajib diisi.")
                    slug = str(body.get("slug") or f"unit-{int(time.time() * 1000):x}")
                    self.db.conn.execute("INSERT INTO campus_units (slug, name, code, kind, is_active) VALUES (?, ?, ?, ?, 1)", (slug, name, code, kind))
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "CREATE_UNIT", "CampusUnit", slug, f"Membuat unit {name}")
                    self._send_json(201, {"id": slug, "slug": slug, "name": name, "code": code, "kind": kind, "is_active": True})
                    return

            m_unit = re.match(r"^/api/units/([^/]+)$", path)
            if m_unit:
                self._require_admin(user)
                slug = m_unit.group(1)
                if method == "PATCH":
                    unit = self.db.conn.execute("SELECT * FROM campus_units WHERE slug = ?", (slug,)).fetchone()
                    if not unit:
                        raise ApiError(404, "Unit/Fakultas tidak ditemukan.")
                    body = self._read_json()
                    name = str(body["name"]).strip() if body.get("name") else str(unit["name"])
                    code = str(body["code"]).strip().upper() if body.get("code") else str(unit["code"])
                    kind = str(body["kind"]).strip() if body.get("kind") else str(unit["kind"])
                    is_active = (1 if body["is_active"] else 0) if isinstance(body.get("is_active"), bool) else int(unit["is_active"])
                    self.db.conn.execute("UPDATE campus_units SET name = ?, code = ?, kind = ?, is_active = ? WHERE slug = ?", (name, code, kind, is_active, slug))
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "UPDATE_UNIT", "CampusUnit", slug, f"Memperbarui unit {name}")
                    self._send_json(200, {"id": slug, "slug": slug, "name": name, "code": code, "kind": kind, "is_active": bool(is_active)})
                    return
                if method == "DELETE":
                    has_off = int(self.db.conn.execute("SELECT COUNT(*) AS c FROM campus_officials WHERE unit_slug = ?", (slug,)).fetchone()["c"])
                    has_org = int(self.db.conn.execute("SELECT COUNT(*) AS c FROM organizations WHERE faculty_unit_slug = ?", (slug,)).fetchone()["c"])
                    if has_off > 0 or has_org > 0:
                        raise ApiError(400, "Unit/Fakultas masih digunakan oleh data Pejabat atau Organisasi KBOM.")
                    self.db.conn.execute("DELETE FROM campus_units WHERE slug = ?", (slug,))
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "DELETE_UNIT", "CampusUnit", slug, "Menghapus unit")
                    self._send_no_content(204)
                    return

            # ── Campus Officials ───────────────────────────────────
            if path == "/api/officials":
                if method == "GET":
                    rows = [
                        {
                            "id": o["slug"],
                            "slug": o["slug"],
                            "name": o["name"],
                            "title": o["title"],
                            "unit": o["unit_name"] or "",
                            "unitId": o["unit_slug"] or None,
                            "nip": o["nip"],
                            "email": o["email"] or "",
                            "tahap": o["tahap"],
                            "authorities": json.loads(str(o["authorities_json"] or "[]")),
                            "is_active": bool(o["is_active"]),
                        }
                        for o in self.db.conn.execute(
                            "SELECT o.*, u.name AS unit_name FROM campus_officials o LEFT JOIN campus_units u ON u.slug = o.unit_slug ORDER BY o.rowid"
                        ).fetchall()
                    ]
                    self._send_json(200, rows)
                    return
                if method == "POST":
                    self._require_admin(user)
                    body = self._read_json()
                    name = str(body.get("name") or "").strip()
                    title = str(body.get("title") or "").strip()
                    if not name or not title:
                        raise ApiError(400, "Nama dan jabatan pejabat wajib diisi.")
                    slug = str(body.get("slug") or f"of-{int(time.time() * 1000):x}")
                    authorities = body.get("authorities") if isinstance(body.get("authorities"), list) else []
                    self.db.conn.execute(
                        "INSERT INTO campus_officials (slug, name, title, unit_slug, nip, email, tahap, authorities_json, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)",
                        (slug, name, title, body.get("unitId") or None, str(body.get("nip") or ""), str(body.get("email") or ""), str(body.get("tahap") or "tahap2"), json.dumps(authorities)),
                    )
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "CREATE_OFFICIAL", "CampusOfficial", slug, f"Menambah pejabat {name}")
                    created = self.db.conn.execute(
                        "SELECT o.*, u.name AS unit_name FROM campus_officials o LEFT JOIN campus_units u ON u.slug = o.unit_slug WHERE o.slug = ?", (slug,)
                    ).fetchone()
                    self._send_json(
                        201,
                        {
                            "id": created["slug"],
                            "slug": created["slug"],
                            "name": created["name"],
                            "title": created["title"],
                            "unit": created["unit_name"] or "",
                            "unitId": created["unit_slug"] or None,
                            "nip": created["nip"],
                            "email": created["email"] or "",
                            "tahap": created["tahap"],
                            "authorities": json.loads(str(created["authorities_json"] or "[]")),
                            "is_active": True,
                        },
                    )
                    return

            m_off_ltr = re.match(r"^/api/officials/([^/]+)/letters$", path)
            if m_off_ltr and method == "GET":
                slug = m_off_ltr.group(1)
                rows = self.db.conn.execute(
                    """SELECT DISTINCT l.slug, l.nomor, l.subject, l.status, l.created_at, o.name AS org_name, o.short AS org_short, t.name AS tpl_name
                       FROM letters l
                       JOIN organizations o ON o.slug = l.org_slug
                       JOIN letter_templates t ON t.slug = l.template_slug
                       LEFT JOIN approval_steps s ON s.letter_slug = l.slug
                       LEFT JOIN approval_decisions d ON d.step_id = s.id
                       WHERE l.target_official_slug = ? OR d.official_slug = ?
                       ORDER BY l.created_at DESC LIMIT 100""",
                    (slug, slug),
                ).fetchall()
                self._send_json(
                    200,
                    [
                        {
                            "id": r["slug"],
                            "nomor": r["nomor"],
                            "subject": r["subject"],
                            "status": r["status"],
                            "orgName": r["org_name"],
                            "orgShort": r["org_short"],
                            "templateName": r["tpl_name"],
                            "createdAt": r["created_at"],
                        }
                        for r in rows
                    ],
                )
                return

            m_off = re.match(r"^/api/officials/([^/]+)$", path)
            if m_off:
                self._require_admin(user)
                slug = m_off.group(1)
                if method == "PATCH":
                    off = self.db.conn.execute("SELECT * FROM campus_officials WHERE slug = ?", (slug,)).fetchone()
                    if not off:
                        raise ApiError(404, "Pejabat tidak ditemukan.")
                    body = self._read_json()
                    name = str(body["name"]).strip() if body.get("name") else str(off["name"])
                    title = str(body["title"]).strip() if body.get("title") else str(off["title"])
                    unit_id = (body["unitId"] or None) if "unitId" in body else off["unit_slug"]
                    nip = str(body["nip"]) if "nip" in body else str(off["nip"])
                    email = str(body["email"]) if "email" in body else str(off["email"] or "")
                    tahap = str(body["tahap"]) if body.get("tahap") else str(off["tahap"])
                    authorities = json.dumps(body["authorities"]) if isinstance(body.get("authorities"), list) else str(off["authorities_json"] or "[]")
                    is_active = (1 if body["is_active"] else 0) if isinstance(body.get("is_active"), bool) else int(off["is_active"])
                    self.db.conn.execute(
                        "UPDATE campus_officials SET name = ?, title = ?, unit_slug = ?, nip = ?, email = ?, tahap = ?, authorities_json = ?, is_active = ? WHERE slug = ?",
                        (name, title, unit_id, nip, email, tahap, authorities, is_active, slug),
                    )
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "UPDATE_OFFICIAL", "CampusOfficial", slug, f"Memperbarui pejabat {name}")
                    updated = self.db.conn.execute(
                        "SELECT o.*, u.name AS unit_name FROM campus_officials o LEFT JOIN campus_units u ON u.slug = o.unit_slug WHERE o.slug = ?", (slug,)
                    ).fetchone()
                    self._send_json(
                        200,
                        {
                            "id": updated["slug"],
                            "slug": updated["slug"],
                            "name": updated["name"],
                            "title": updated["title"],
                            "unit": updated["unit_name"] or "",
                            "unitId": updated["unit_slug"] or None,
                            "nip": updated["nip"],
                            "email": updated["email"] or "",
                            "tahap": updated["tahap"],
                            "authorities": json.loads(str(updated["authorities_json"] or "[]")),
                            "is_active": bool(updated["is_active"]),
                        },
                    )
                    return
                if method == "DELETE":
                    used_dec = int(self.db.conn.execute("SELECT COUNT(*) AS c FROM approval_decisions WHERE official_slug = ?", (slug,)).fetchone()["c"])
                    used_tgt = int(self.db.conn.execute("SELECT COUNT(*) AS c FROM letters WHERE target_official_slug = ?", (slug,)).fetchone()["c"])
                    used_usr = int(self.db.conn.execute("SELECT COUNT(*) AS c FROM users WHERE official_slug = ?", (slug,)).fetchone()["c"])
                    used_wf = any(f'"{slug}"' in str(w["stages_json"]) for w in self.db.conn.execute("SELECT stages_json FROM workflow_configs").fetchall())
                    if used_dec > 0 or used_tgt > 0 or used_usr > 0 or used_wf:
                        raise ApiError(400, "Pejabat masih terikat dengan akun pengguna, workflow persetujuan, atau histori surat. Nonaktifkan pejabat sebagai gantinya.")
                    self.db.conn.execute("DELETE FROM campus_officials WHERE slug = ?", (slug,))
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "DELETE_OFFICIAL", "CampusOfficial", slug, "Menghapus pejabat")
                    self._send_no_content(204)
                    return

            # ── Organizations & Members ────────────────────────────
            if path == "/api/organizations":
                if method == "GET":
                    rows = [self.db.serialize_org(o) for o in self.db.conn.execute("SELECT * FROM organizations ORDER BY rowid").fetchall()]
                    self._send_json(200, rows)
                    return
                if method == "POST":
                    self._require_admin(user)
                    body = self._read_json()
                    name = str(body.get("name") or "").strip()
                    short = str(body.get("short") or "").strip()
                    code = str(body.get("code") or "001").strip()
                    category = str(body.get("category") or "HIMA")
                    if not name or not short:
                        raise ApiError(400, "Nama lengkap dan singkatan organisasi wajib diisi.")
                    slug = str(body.get("slug") or f"org-{int(time.time() * 1000):x}")
                    org_scope = str(body.get("orgScope") or ("UKM" if category == "UKM" else "ORM"))
                    try:
                        self.db.conn.execute(
                            """INSERT INTO organizations (slug, name, short, code, org_scope, periode_kepengurusan, secretary_user_slug, category, faculty_unit_slug, email, address, phone, is_active)
                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)""",
                            (
                                slug,
                                name,
                                short,
                                code,
                                org_scope,
                                str(body.get("periodeKepengurusan") or ""),
                                body.get("secretaryUserId") or None,
                                category,
                                body.get("facultyUnitId") or None,
                                str(body.get("email") or ""),
                                str(body.get("address") or ""),
                                str(body.get("phone") or ""),
                            ),
                        )
                        self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "CREATE_ORG", "Organization", slug, f"Membuat organisasi {name}")
                    except sqlite3.Error:
                        raise ApiError(400, "Gagal membuat organisasi KBOM.")
                    created = self.db.conn.execute("SELECT * FROM organizations WHERE slug = ?", (slug,)).fetchone()
                    self._send_json(201, self.db.serialize_org(created))
                    return

            m_org_mem_id = re.match(r"^/api/organizations/([^/]+)/members/(\d+)$", path)
            if m_org_mem_id:
                org_slug, mem_id = m_org_mem_id.group(1), int(m_org_mem_id.group(2))
                allowed = user["role"] == "admin" or (
                    user["role"] == "kbom" and org_slug in self.db.get_user_org_slugs(user) and self.db.get_user_kbom_role_for_org(user, org_slug) == "ketua"
                )
                if not allowed:
                    raise ApiError(403, "Tidak berwenang.")
                if method == "PATCH":
                    m_row = self.db.conn.execute("SELECT * FROM organization_members WHERE id = ? AND org_slug = ?", (mem_id, org_slug)).fetchone()
                    if not m_row:
                        raise ApiError(404, "Anggota tidak ditemukan.")
                    body = self._read_json()
                    name = str(body["name"]) if body.get("name") else str(m_row["name"])
                    role = str(body["role"]) if body.get("role") else str(m_row["member_role"])
                    nim = str(body["nim"]) if "nim" in body else str(m_row["nim"])
                    phone = str(body["phone"]) if "phone" in body else str(m_row["phone"])
                    email = str(body["email"]) if "email" in body else str(m_row["email"])
                    uid = (body["userId"] or None) if "userId" in body else m_row["user_slug"]
                    self.db.conn.execute(
                        "UPDATE organization_members SET name = ?, member_role = ?, nim = ?, phone = ?, email = ?, user_slug = ? WHERE id = ?",
                        (name, role, nim, phone, email, uid, mem_id),
                    )
                    self._send_json(200, {"id": mem_id, "name": name, "role": role, "nim": nim, "phone": phone, "email": email, "userId": uid})
                    return
                if method == "DELETE":
                    self.db.conn.execute("DELETE FROM organization_members WHERE id = ? AND org_slug = ?", (mem_id, org_slug))
                    self._send_no_content(204)
                    return

            m_org_mem = re.match(r"^/api/organizations/([^/]+)/members$", path)
            if m_org_mem and method == "POST":
                org_slug = m_org_mem.group(1)
                allowed = user["role"] == "admin" or (
                    user["role"] == "kbom" and org_slug in self.db.get_user_org_slugs(user) and self.db.get_user_kbom_role_for_org(user, org_slug) == "ketua"
                )
                if not allowed:
                    raise ApiError(403, "Tidak berwenang mengelola anggota.")
                body = self._read_json()
                cur = self.db.conn.execute(
                    "INSERT INTO organization_members (org_slug, name, member_role, nim, phone, email, user_slug) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (org_slug, str(body.get("name") or ""), str(body.get("role") or "Anggota"), str(body.get("nim") or ""), str(body.get("phone") or ""), str(body.get("email") or ""), body.get("userId") or None),
                )
                self._send_json(
                    201,
                    {
                        "id": int(cur.lastrowid),
                        "name": body.get("name"),
                        "role": body.get("role") or "Anggota",
                        "nim": body.get("nim") or "",
                        "phone": body.get("phone") or "",
                        "email": body.get("email") or "",
                        "userId": body.get("userId") or None,
                    },
                )
                return

            m_org = re.match(r"^/api/organizations/([^/]+)$", path)
            if m_org:
                slug = m_org.group(1)
                if method == "PATCH":
                    org = self.db.conn.execute("SELECT * FROM organizations WHERE slug = ?", (slug,)).fetchone()
                    if not org:
                        raise ApiError(404, "Organisasi tidak ditemukan.")
                    allowed = user["role"] == "admin" or (
                        user["role"] == "kbom" and slug in self.db.get_user_org_slugs(user) and self.db.get_user_kbom_role_for_org(user, slug) == "ketua"
                    )
                    if not allowed:
                        raise ApiError(403, "Hanya Admin atau Ketua Umum organisasi yang dapat mengubah profil organisasi.")
                    name = str(org["name"])
                    short = str(org["short"])
                    code = str(org["code"])
                    category = str(org["category"])
                    org_scope = str(org["org_scope"] or "ORM")
                    periode = str(org["periode_kepengurusan"] or "")
                    sec_user_slug = str(org["secretary_user_slug"]) if org["secretary_user_slug"] else None
                    fac_unit_slug = str(org["faculty_unit_slug"]) if org["faculty_unit_slug"] else None
                    is_active = int(org["is_active"])
                    email = str(org["email"])
                    address = str(org["address"])
                    phone = str(org["phone"])
                    logo_url = str(org["logo_url"]) if org["logo_url"] else None

                    ctype = self.headers.get("Content-Type") or ""
                    if "multipart/form-data" in ctype:
                        raw = self._read_raw_body()
                        fields, files = parse_multipart(ctype, raw)
                        if "email" in fields:
                            email = fields["email"]
                        if "address" in fields:
                            address = fields["address"]
                        if "phone" in fields:
                            phone = fields["phone"]
                        if "logo" in files:
                            logo = files["logo"]
                            ext = (logo["filename"].rsplit(".", 1)[-1] if "." in logo["filename"] else "").lower()
                            if ext not in ALLOWED_LOGO_EXTS or len(logo["data"]) > 2 * 1024 * 1024:
                                raise ApiError(400, "Logo harus PNG/JPG/WEBP dan maksimal 2 MB.")
                            safe_name = f"logo_{org['slug']}_{int(time.time() * 1000)}.{ext}"
                            (self.db.upload_dir / safe_name).write_bytes(logo["data"])
                            logo_url = f"/uploads/{safe_name}"
                    else:
                        body = self._read_json()
                        if user["role"] == "admin":
                            if body.get("name"):
                                name = str(body["name"]).strip()
                            if body.get("short"):
                                short = str(body["short"]).strip()
                            if body.get("code"):
                                code = str(body["code"]).strip()
                            if body.get("category"):
                                category = str(body["category"])
                            if body.get("orgScope"):
                                org_scope = str(body["orgScope"])
                            if "periodeKepengurusan" in body:
                                periode = str(body["periodeKepengurusan"] or "")
                            if "secretaryUserId" in body:
                                sec_user_slug = body["secretaryUserId"] or None
                            if "facultyUnitId" in body:
                                fac_unit_slug = body["facultyUnitId"] or None
                            if isinstance(body.get("is_active"), bool):
                                is_active = 1 if body["is_active"] else 0
                        if "email" in body:
                            email = str(body["email"] or "")
                        if "address" in body:
                            address = str(body["address"] or "")
                        if "phone" in body:
                            phone = str(body["phone"] or "")

                    self.db.conn.execute(
                        """UPDATE organizations
                           SET name = ?, short = ?, code = ?, category = ?, org_scope = ?, periode_kepengurusan = ?, secretary_user_slug = ?, faculty_unit_slug = ?, email = ?, address = ?, phone = ?, logo_url = ?, is_active = ?
                           WHERE slug = ?""",
                        (name, short, code, category, org_scope, periode, sec_user_slug, fac_unit_slug, email, address, phone, logo_url, is_active, slug),
                    )
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "UPDATE_ORG", "Organization", slug, f"Memperbarui organisasi {short}")
                    updated = self.db.conn.execute("SELECT * FROM organizations WHERE slug = ?", (slug,)).fetchone()
                    self._send_json(200, self.db.serialize_org(updated))
                    return
                if method == "DELETE":
                    self._require_admin(user)
                    if q1("mode") == "deactivate":
                        self.db.conn.execute("UPDATE organizations SET is_active = 0 WHERE slug = ?", (slug,))
                        self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "DEACTIVATE_ORG", "Organization", slug, "Menonaktifkan organisasi")
                        self._send_no_content(204)
                        return
                    used_l = int(self.db.conn.execute("SELECT COUNT(*) AS c FROM letters WHERE org_slug = ?", (slug,)).fetchone()["c"])
                    used_u = int(self.db.conn.execute("SELECT COUNT(*) AS c FROM users WHERE org_slug = ?", (slug,)).fetchone()["c"])
                    if used_l > 0 or used_u > 0:
                        raise ApiError(400, "Organisasi masih memiliki surat atau akun pengguna terhubung. Nonaktifkan organisasi sebagai gantinya.")
                    self.db.conn.execute("DELETE FROM organizations WHERE slug = ?", (slug,))
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "DELETE_ORG", "Organization", slug, "Menghapus organisasi")
                    self._send_no_content(204)
                    return

            # ── Templates ──────────────────────────────────────────
            if path == "/api/templates":
                if method == "GET":
                    category = q1("category").strip()
                    active = q1("active")
                    rows = [self.db.serialize_template(t) for t in self.db.conn.execute("SELECT * FROM letter_templates ORDER BY rowid").fetchall()]
                    if active == "true":
                        rows = [t for t in rows if t["active"]]
                    elif active == "false":
                        rows = [t for t in rows if not t["active"]]
                    if category:
                        rows = [t for t in rows if not t["allowedCategories"] or category in t["allowedCategories"]]
                    self._send_json(200, rows)
                    return
                if method == "POST":
                    self._require_admin(user)
                    body = self._read_json()
                    name = str(body.get("name") or "").strip()
                    if not name:
                        raise ApiError(400, "Nama template wajib diisi.")
                    slug = str(body.get("slug") or f"tpl-{int(time.time() * 1000):x}")
                    allowed_cats = body.get("allowedCategories") if isinstance(body.get("allowedCategories"), list) else []
                    layout_cfg = body.get("layoutConfig") if isinstance(body.get("layoutConfig"), dict) else {}
                    questions = body.get("questions_input") if isinstance(body.get("questions_input"), list) else (body.get("questions") if isinstance(body.get("questions"), list) else [])
                    fields = body.get("fields_input") if isinstance(body.get("fields_input"), list) else (body.get("fields") if isinstance(body.get("fields"), list) else [])
                    self.db.conn.execute(
                        "INSERT INTO letter_templates (slug, name, code, target_summary, description, default_body, is_active, allowed_categories_json, layout_config_json, questions_json, fields_json) "
                        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                        (
                            slug,
                            name,
                            str(body.get("code") or "K").upper(),
                            str(body.get("target") or ""),
                            str(body.get("desc") or ""),
                            str(body.get("body") or ""),
                            0 if body.get("active") is False else 1,
                            json.dumps(allowed_cats),
                            json.dumps(layout_cfg),
                            json.dumps(questions),
                            json.dumps(fields),
                        ),
                    )
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "CREATE_TEMPLATE", "LetterTemplate", slug, f"Membuat template {name}")
                    created = self.db.conn.execute("SELECT * FROM letter_templates WHERE slug = ?", (slug,)).fetchone()
                    self._send_json(201, self.db.serialize_template(created))
                    return

            m_tpl = re.match(r"^/api/templates/([^/]+)$", path)
            if m_tpl:
                self._require_admin(user)
                slug = m_tpl.group(1)
                if method == "PATCH":
                    tpl = self.db.conn.execute("SELECT * FROM letter_templates WHERE slug = ?", (slug,)).fetchone()
                    if not tpl:
                        raise ApiError(404, "Template tidak ditemukan.")
                    body = self._read_json()
                    next_active = (1 if body["active"] else 0) if isinstance(body.get("active"), bool) else int(tpl["is_active"])
                    name = str(body["name"]).strip() if body.get("name") else str(tpl["name"])
                    code = str(body["code"]).strip().upper() if body.get("code") else str(tpl["code"])
                    target = str(body["target"]) if "target" in body else str(tpl["target_summary"])
                    desc = str(body["desc"]) if "desc" in body else str(tpl["description"])
                    tpl_body = str(body["body"]) if "body" in body else str(tpl["default_body"])
                    allowed_cats = json.dumps(body["allowedCategories"]) if isinstance(body.get("allowedCategories"), list) else str(tpl["allowed_categories_json"] or "[]")
                    layout_cfg = json.dumps(body["layoutConfig"]) if isinstance(body.get("layoutConfig"), dict) else str(tpl["layout_config_json"] or "{}")
                    if isinstance(body.get("questions_input"), list):
                        questions = json.dumps(body["questions_input"])
                    elif isinstance(body.get("questions"), list):
                        questions = json.dumps(body["questions"])
                    else:
                        questions = str(tpl["questions_json"] or "[]")
                    if isinstance(body.get("fields_input"), list):
                        fields = json.dumps(body["fields_input"])
                    elif isinstance(body.get("fields"), list):
                        fields = json.dumps(body["fields"])
                    else:
                        fields = str(tpl["fields_json"] or "[]")
                    self.db.conn.execute(
                        "UPDATE letter_templates SET name = ?, code = ?, target_summary = ?, is_active = ?, description = ?, default_body = ?, allowed_categories_json = ?, layout_config_json = ?, questions_json = ?, fields_json = ? WHERE slug = ?",
                        (name, code, target, next_active, desc, tpl_body, allowed_cats, layout_cfg, questions, fields, slug),
                    )
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "UPDATE_TEMPLATE", "LetterTemplate", slug, f"Memperbarui template {name}")
                    updated = self.db.conn.execute("SELECT * FROM letter_templates WHERE slug = ?", (slug,)).fetchone()
                    self._send_json(200, self.db.serialize_template(updated))
                    return
                if method == "DELETE":
                    used = int(self.db.conn.execute("SELECT COUNT(*) AS c FROM letters WHERE template_slug = ?", (slug,)).fetchone()["c"])
                    if used > 0:
                        raise ApiError(400, "Template sudah digunakan pada surat yang tersimpan. Nonaktifkan template sebagai gantinya.")
                    self.db.conn.execute("DELETE FROM letter_templates WHERE slug = ?", (slug,))
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "DELETE_TEMPLATE", "LetterTemplate", slug, "Menghapus template")
                    self._send_no_content(204)
                    return

            # ── Workflows ──────────────────────────────────────────
            if path == "/api/workflows" and method == "GET":
                rows = []
                for w in self.db.conn.execute(
                    "SELECT w.*, o.slug AS org_ref, o.name AS org_name, o.category FROM organizations o LEFT JOIN workflow_configs w ON w.org_slug = o.slug ORDER BY o.rowid"
                ).fetchall():
                    stages = json.loads(str(w["stages_json"] or "[]"))
                    has_config = bool(w["org_slug"]) and len(stages) > 0
                    rows.append(
                        {
                            "orgId": w["org_ref"],
                            "orgName": w["org_name"],
                            "category": w["category"],
                            "isActive": bool(w["is_active"] if w["is_active"] is not None else 0),
                            "configured": has_config,
                            "allowedTargets": json.loads(str(w["allowed_targets_json"] or "[]")),
                            "chain": [ap for s in stages for ap in (s.get("approvers") or [])],
                            "stages": stages,
                            "byType": json.loads(str(w["by_type_json"] or "{}")),
                        }
                    )
                self._send_json(200, rows)
                return

            m_wf = re.match(r"^/api/workflows/([^/]+)$", path)
            if m_wf:
                self._require_admin(user)
                org_slug = m_wf.group(1)
                if method == "PUT":
                    org = self.db.conn.execute("SELECT * FROM organizations WHERE slug = ?", (org_slug,)).fetchone()
                    if not org:
                        raise ApiError(404, "Organisasi tidak ditemukan.")
                    body = self._read_json()
                    stages = body.get("stages") if isinstance(body.get("stages"), list) else []
                    allowed_targets = body.get("allowedTargets") if isinstance(body.get("allowedTargets"), list) else []
                    by_type = body.get("byType") if isinstance(body.get("byType"), dict) else {}
                    is_active = 0 if body.get("isActive") is False else 1
                    if is_active == 1:
                        if not stages:
                            raise ApiError(400, "Alur persetujuan tidak dapat diaktifkan dalam kondisi kosong. Tambahkan minimal 1 tahap & pejabat.")
                        for st in stages:
                            approvers = st.get("approvers") if isinstance(st, dict) else None
                            if not isinstance(approvers, list) or not approvers:
                                raise ApiError(400, "Setiap tahapan pada alur aktif wajib memiliki minimal 1 pejabat penyetuju.")
                            for off_slug in approvers:
                                off = self.db.conn.execute("SELECT name, is_active FROM campus_officials WHERE slug = ?", (str(off_slug),)).fetchone()
                                if not off or not off["is_active"]:
                                    raise ApiError(400, f"Pejabat '{off_slug}' tidak ditemukan atau berstatus nonaktif.")
                    self.db.conn.execute(
                        """INSERT INTO workflow_configs (org_slug, is_active, allowed_targets_json, stages_json, by_type_json)
                           VALUES (?, ?, ?, ?, ?)
                           ON CONFLICT(org_slug) DO UPDATE SET is_active = excluded.is_active, allowed_targets_json = excluded.allowed_targets_json, stages_json = excluded.stages_json, by_type_json = excluded.by_type_json""",
                        (org_slug, is_active, json.dumps(allowed_targets), json.dumps(stages), json.dumps(by_type)),
                    )
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "UPDATE_WORKFLOW", "ApprovalWorkflow", org_slug, f"Memperbarui alur ({len(stages)} tahap)")
                    self._send_json(
                        200,
                        {
                            "orgId": org_slug,
                            "orgName": org["name"],
                            "category": org["category"],
                            "isActive": bool(is_active),
                            "configured": len(stages) > 0,
                            "allowedTargets": allowed_targets,
                            "chain": [ap for s in stages for ap in (s.get("approvers") or [])],
                            "stages": stages,
                            "byType": by_type,
                        },
                    )
                    return
                if method == "DELETE":
                    self.db.conn.execute("DELETE FROM workflow_configs WHERE org_slug = ?", (org_slug,))
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "DELETE_WORKFLOW", "ApprovalWorkflow", org_slug, "Menghapus alur persetujuan")
                    self._send_no_content(204)
                    return

            # ── Letters CRUD, Submit, Decide, Remind, Attachments, PDF ──
            if path == "/api/archives" and method == "GET":
                rows = self.db.conn.execute(
                    "SELECT * FROM letters WHERE status IN ('SELESAI', 'DITOLAK') ORDER BY completed_at DESC, updated_at DESC"
                ).fetchall()
                self._send_json(200, [self.db.serialize_letter(r) for r in rows if self.db.can_view_letter(user, str(r["slug"]))])
                return

            if path == "/api/letters":
                if method == "GET":
                    org_filter = q1("org")
                    rows = self.db.conn.execute("SELECT * FROM letters ORDER BY updated_at DESC, rowid DESC").fetchall()
                    out = [
                        self.db.serialize_letter(r)
                        for r in rows
                        if self.db.can_view_letter(user, str(r["slug"])) and (not org_filter or r["org_slug"] == org_filter)
                    ]
                    self._send_json(200, out)
                    return
                if method == "POST":
                    body = self._read_json()
                    allowed_orgs = self.db.get_user_org_slugs(user)
                    target_org_slug = str(body["orgId"]) if body.get("orgId") else (str(user["org_slug"]) if user["org_slug"] else "")
                    if user["role"] != "kbom" or not target_org_slug or target_org_slug not in allowed_orgs:
                        raise ApiError(403, "Hanya Sekretaris organisasi KBOM yang dapat membuat surat untuk organisasinya.")
                    if self.db.get_user_kbom_role_for_org(user, target_org_slug) != "sekretaris":
                        raise ApiError(403, "Hanya Sekretaris organisasi KBOM yang dapat membuat surat.")
                    type_id = str(body.get("typeId") or "")
                    subject = str(body.get("subject") or "").strip()
                    if not type_id or not subject:
                        raise ApiError(400, "Jenis surat dan perihal wajib diisi.")
                    slug = f"L-{int(time.time() * 1000)}-{secrets.token_hex(2)}"
                    now_iso = utc_now_iso()
                    self.db.conn.execute(
                        """INSERT INTO letters (slug, org_slug, template_slug, created_by_slug, target_official_slug, ketupel_user_slug, supersedes_slug, subject, status, form_data_json, rendered_body, extra_body, created_at, updated_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?)""",
                        (
                            slug,
                            target_org_slug,
                            type_id,
                            str(user["slug"]),
                            body.get("targetId") or None,
                            body.get("ketupelUserId") or None,
                            body.get("supersedesId") or None,
                            subject,
                            json.dumps(body.get("data") or {}),
                            str(body.get("renderedBody") or ""),
                            str(body.get("extraBody") or ""),
                            now_iso,
                            now_iso,
                        ),
                    )
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), slug, "CREATE_DRAFT", "Letter", slug, f"Draft surat dibuat: {subject}", {}, self._get_client_ip())
                    if body.get("submit"):
                        try:
                            self.db.submit_letter_with_snapshot(slug, user, self._get_client_ip())
                        except Exception as exc:
                            self.db.conn.execute("DELETE FROM letters WHERE slug = ?", (slug,))
                            if isinstance(exc, ApiError):
                                raise
                            raise ApiError(400, str(exc))
                    created = self.db.conn.execute("SELECT * FROM letters WHERE slug = ?", (slug,)).fetchone()
                    self._send_json(201, self.db.serialize_letter(created))
                    return

            m_ltr_att_dl = re.match(r"^/api/letters/([^/]+)/attachments/(\d+)/download$", path)
            if m_ltr_att_dl and method == "GET":
                slug, att_id = m_ltr_att_dl.group(1), int(m_ltr_att_dl.group(2))
                if not self.db.can_view_letter(user, slug):
                    raise ApiError(403, "Tidak berwenang mengunduh lampiran.")
                att = self.db.conn.execute("SELECT * FROM letter_attachments WHERE id = ? AND letter_slug = ?", (att_id, slug)).fetchone()
                if not att or not att["stored_path"]:
                    raise ApiError(404, "Lampiran biner tidak ditemukan.")
                full_path = (self.db.upload_dir / os.path.basename(str(att["stored_path"]))).resolve()
                if not full_path.is_file():
                    raise ApiError(404, "File tidak ditemukan di penyimpanan.")
                fname = str(att["file_name"] or "lampiran").replace('"', "_")
                self._send_bytes(
                    200,
                    full_path.read_bytes(),
                    str(att["mime_type"] or "application/octet-stream"),
                    extra_headers=[("Content-Disposition", f'attachment; filename="{fname}"')],
                )
                return

            m_ltr_att = re.match(r"^/api/letters/([^/]+)/attachments$", path)
            if m_ltr_att and method == "POST":
                slug = m_ltr_att.group(1)
                ltr = self.db.conn.execute("SELECT * FROM letters WHERE slug = ?", (slug,)).fetchone()
                if not ltr or user["role"] != "kbom" or str(ltr["org_slug"]) not in self.db.get_user_org_slugs(user):
                    raise ApiError(403, "Tidak berwenang mengunggah lampiran.")
                now_iso = utc_now_iso()
                ctype = self.headers.get("Content-Type") or ""
                if "multipart/form-data" in ctype:
                    raw = self._read_raw_body()
                    fields, files = parse_multipart(ctype, raw)
                    upload = files.get("file")
                    if not upload:
                        raise ApiError(400, "File lampiran wajib disertakan.")
                    ext = (upload["filename"].rsplit(".", 1)[-1] if "." in upload["filename"] else "").lower()
                    if ext not in ALLOWED_ATT_EXTS:
                        raise ApiError(400, f"Ekstensi .{ext} tidak diizinkan. Format valid: PDF, DOC/X, XLS/X, PPT/X, JPG, PNG.")
                    if len(upload["data"]) > 10 * 1024 * 1024:
                        raise ApiError(400, "Ukuran file maksimal 10 MB.")
                    safe_base = re.sub(r"[^a-zA-Z0-9._-]", "_", upload["filename"])
                    safe_name = f"{slug}_{int(time.time() * 1000)}_{safe_base}"
                    (self.db.upload_dir / safe_name).write_bytes(upload["data"])
                    title = fields.get("title") or upload["filename"]
                    cur = self.db.conn.execute(
                        "INSERT INTO letter_attachments (letter_slug, title, kind, file_name, stored_path, mime_type, file_size, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                        (slug, title, "file", upload["filename"], safe_name, upload["contentType"], len(upload["data"]), now_iso),
                    )
                    att_id = int(cur.lastrowid)
                    self._send_json(
                        201,
                        {
                            "id": att_id,
                            "title": title,
                            "kind": "file",
                            "file_name": upload["filename"],
                            "mime_type": upload["contentType"],
                            "file_size": len(upload["data"]),
                            "text_content": "",
                            "table_data": {},
                            "downloadUrl": f"/api/letters/{slug}/attachments/{att_id}/download/",
                            "created_at": now_iso,
                        },
                    )
                    return

                body = self._read_json()
                cur = self.db.conn.execute(
                    "INSERT INTO letter_attachments (letter_slug, title, kind, text_content, table_data_json, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (slug, str(body.get("title") or "Lampiran"), str(body.get("kind") or "text"), str(body.get("text_content") or ""), json.dumps(body.get("table_data") or {}), now_iso),
                )
                att_id = int(cur.lastrowid)
                self._send_json(
                    201,
                    {
                        "id": att_id,
                        "title": body.get("title") or "Lampiran",
                        "kind": body.get("kind") or "text",
                        "file_name": "",
                        "mime_type": "",
                        "file_size": 0,
                        "text_content": body.get("text_content") or "",
                        "table_data": body.get("table_data") or {},
                        "downloadUrl": None,
                        "created_at": now_iso,
                    },
                )
                return

            m_ltr_sub = re.match(r"^/api/letters/([^/]+)/submit$", path)
            if m_ltr_sub and method == "POST":
                slug = m_ltr_sub.group(1)
                ltr = self.db.conn.execute("SELECT * FROM letters WHERE slug = ?", (slug,)).fetchone()
                if not ltr:
                    raise ApiError(404, "Surat tidak ditemukan.")
                if user["role"] != "kbom" or str(ltr["org_slug"]) not in self.db.get_user_org_slugs(user) or self.db.get_user_kbom_role_for_org(user, str(ltr["org_slug"])) != "sekretaris":
                    raise ApiError(403, "Tidak berwenang mengajukan surat ini.")
                if ltr["status"] not in ("DRAFT", "REVISI"):
                    raise ApiError(400, f"Surat berstatus {ltr['status']} tidak dapat diajukan.")
                self.db.submit_letter_with_snapshot(slug, user, self._get_client_ip())
                updated = self.db.conn.execute("SELECT * FROM letters WHERE slug = ?", (slug,)).fetchone()
                self._send_json(200, self.db.serialize_letter(updated))
                return

            m_ltr_dec = re.match(r"^/api/letters/([^/]+)/decide$", path)
            if m_ltr_dec and method == "POST":
                if user["role"] == "admin":
                    raise ApiError(403, "Administrator dilarang memanipulasi keputusan persetujuan pejabat.")
                slug = m_ltr_dec.group(1)
                ltr = self.db.conn.execute("SELECT * FROM letters WHERE slug = ?", (slug,)).fetchone()
                if not ltr:
                    raise ApiError(404, "Surat tidak ditemukan.")
                if ltr["status"] not in ("DIAJUKAN", "MENUNGGU_PERSETUJUAN", "ON_PROGRESS"):
                    raise ApiError(400, f"Surat berstatus {ltr['status']} tidak menerima keputusan.")
                body = self._read_json()
                decision = str(body.get("decision") or "").lower()
                note = str(body.get("note") or "").strip()
                reject_cat = str(body.get("rejectCategory") or "lainnya")
                if decision not in ("setuju", "revisi", "tolak"):
                    raise ApiError(400, "Pilihan keputusan tidak valid.")
                if decision in ("revisi", "tolak") and not note:
                    raise ApiError(400, "Catatan alasan wajib diisi untuk Revisi atau Penolakan.")

                def _decide_tx() -> None:
                    fresh = self.db.conn.execute("SELECT * FROM letters WHERE slug = ?", (slug,)).fetchone()
                    if fresh["status"] not in ("DIAJUKAN", "MENUNGGU_PERSETUJUAN", "ON_PROGRESS"):
                        raise ApiError(400, f"Surat berstatus {fresh['status']} tidak menerima keputusan.")
                    active_step = self.db.conn.execute(
                        "SELECT * FROM approval_steps WHERE letter_slug = ? AND status = 'ACTIVE' ORDER BY step_order LIMIT 1", (slug,)
                    ).fetchone()
                    if not active_step:
                        raise ApiError(400, "Tidak ada tahap aktif pada surat ini.")
                    slot = self.db.conn.execute(
                        "SELECT * FROM approval_decisions WHERE step_id = ? AND (official_slug = ? OR kbom_user_slug = ?)",
                        (int(active_step["id"]), str(user["official_slug"] or "__none__"), str(user["slug"])),
                    ).fetchone()
                    if not slot:
                        raise ApiError(403, "Bukan giliran Anda menyetujui tahap ini.")
                    if slot["decision"] is not None:
                        raise ApiError(400, "Anda sudah memberikan keputusan pada tahap ini.")

                    now_iso = utc_now_iso()
                    self.db.conn.execute(
                        "UPDATE approval_decisions SET decision = ?, reject_category = ?, note = ?, decided_at = ? WHERE id = ?",
                        (decision, "" if decision == "setuju" else reject_cat, note, now_iso, int(slot["id"])),
                    )
                    if decision == "tolak":
                        self.db.conn.execute("UPDATE approval_steps SET status = 'REJECTED', completed_at = ? WHERE id = ?", (now_iso, int(active_step["id"])))
                        self.db.conn.execute(
                            "UPDATE approval_qr_codes SET is_revoked = 1 WHERE decision_id IN (SELECT d.id FROM approval_decisions d JOIN approval_steps s ON s.id = d.step_id WHERE s.letter_slug = ?)",
                            (slug,),
                        )
                        self.db.conn.execute(
                            "UPDATE letters SET status = 'DITOLAK', reject_category = ?, completed_at = ?, updated_at = ? WHERE slug = ?",
                            (reject_cat, now_iso, now_iso, slug),
                        )
                        self.db.conn.execute("UPDATE facility_bookings SET status = 'REJECTED', updated_at = ? WHERE letter_slug = ?", (now_iso, slug))
                        self.db.notify_secretary_outcome(slug, str(fresh["org_slug"]), "Surat Ditolak", f"{fresh['subject']} ditolak: {note}", "riwayat", "REJECTED")
                    elif decision == "revisi":
                        self.db.conn.execute("UPDATE approval_steps SET status = 'REVISED', completed_at = ? WHERE id = ?", (now_iso, int(active_step["id"])))
                        self.db.conn.execute(
                            "UPDATE letters SET status = 'REVISI', reject_category = ?, updated_at = ? WHERE slug = ?",
                            (reject_cat, now_iso, slug),
                        )
                        self.db.notify_secretary_outcome(slug, str(fresh["org_slug"]), "Perlu Revisi", f"{fresh['subject']} dikembalikan untuk revisi: {note}", "draft", "REVISION_REQUESTED")
                    else:
                        prev_qr = self.db.conn.execute(
                            """SELECT q.signer_name, q.signer_title FROM approval_qr_codes q
                               JOIN approval_decisions d ON d.id = q.decision_id
                               JOIN approval_steps s ON s.id = d.step_id
                               WHERE s.letter_slug = ? ORDER BY q.id DESC LIMIT 1""",
                            (slug,),
                        ).fetchone()
                        off_nip = ""
                        if user["official_slug"]:
                            off_row = self.db.conn.execute("SELECT nip FROM campus_officials WHERE slug = ?", (str(user["official_slug"]),)).fetchone()
                            if off_row:
                                off_nip = str(off_row["nip"] or "")
                        order_num = int(active_step["step_order"])
                        sig_code = f"SG-{slug}-{order_num}-{secrets.token_hex(2).upper()}"
                        after_text = (
                            f"Disetujui setelah {prev_qr['signer_name']} ({prev_qr['signer_title']})"
                            if prev_qr
                            else "Tahap pertama (tidak ada pejabat pendahulu)"
                        )
                        self.db.conn.execute(
                            "INSERT INTO approval_qr_codes (decision_id, sig_code, signer_name, signer_title, signer_nip, approved_after_text, approval_order, hmac_signature, issued_at, is_revoked) "
                            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)",
                            (
                                int(slot["id"]),
                                sig_code,
                                str(slot["signer_name"]),
                                str(slot["signer_title"]),
                                off_nip,
                                after_text,
                                order_num,
                                self.db.compute_qr_hmac(f"{sig_code}|{fresh['nomor']}|{order_num}"),
                                now_iso,
                            ),
                        )
                        remaining = int(
                            self.db.conn.execute(
                                "SELECT COUNT(*) AS c FROM approval_decisions WHERE step_id = ? AND decision IS NULL", (int(active_step["id"]),)
                            ).fetchone()["c"]
                        )
                        if remaining == 0:
                            self.db.conn.execute("UPDATE approval_steps SET status = 'APPROVED', completed_at = ? WHERE id = ?", (now_iso, int(active_step["id"])))
                            next_step = self.db.conn.execute(
                                "SELECT * FROM approval_steps WHERE letter_slug = ? AND status = 'WAITING' ORDER BY step_order LIMIT 1", (slug,)
                            ).fetchone()
                            if next_step:
                                self.db.conn.execute("UPDATE approval_steps SET status = 'ACTIVE', activated_at = ? WHERE id = ?", (now_iso, int(next_step["id"])))
                                self.db.conn.execute("UPDATE letters SET status = 'ON_PROGRESS', updated_at = ? WHERE slug = ?", (now_iso, slug))
                                self.db.notify_active_stage(slug, int(next_step["id"]), f"STAGE_{next_step['step_order']}")
                            else:
                                fdata = json.loads(str(fresh["form_data_json"] or "{}"))
                                start_date = fdata.get("Tanggal mulai") or fdata.get("Tanggal") or ""
                                end_date = fdata.get("Tanggal selesai") or start_date
                                start_time = fdata.get("Waktu mulai") or "08.00"
                                end_time = fdata.get("Waktu selesai") or "17.00"
                                raw_place = fdata.get("Tempat / Fasilitas") or ""
                                place = (fdata.get("Tempat (Luar Kampus)") or "Luar Kampus") if raw_place == "__other" else raw_place
                                if place and raw_place != "__other" and start_date:
                                    fac_row = self.db.conn.execute("SELECT id, name FROM facilities WHERE LOWER(name) = LOWER(?)", (place,)).fetchone()
                                    if fac_row:
                                        conflicts = self.db.find_facility_conflicts(fac_row["name"], start_date, end_date, start_time, end_time, slug)
                                        if conflicts:
                                            c = conflicts[0]
                                            raise ApiError(
                                                400,
                                                f"Tidak dapat menyelesaikan persetujuan: fasilitas '{fac_row['name']}' bentrok dengan agenda terkonfirmasi milik {c['orgName']} ({c['startDate']} {c['startTime']}-{c['endTime']}).",
                                            )
                                        self.db.conn.execute(
                                            """INSERT INTO facility_bookings (facility_id, facility_name, letter_slug, org_slug, start_date, end_date, start_time, end_time, status, created_at, updated_at)
                                               VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', ?, ?)
                                               ON CONFLICT(letter_slug, facility_name) DO UPDATE SET start_date = excluded.start_date, end_date = excluded.end_date, start_time = excluded.start_time, end_time = excluded.end_time, status = 'APPROVED', updated_at = excluded.updated_at""",
                                            (fac_row["id"], fac_row["name"], slug, str(fresh["org_slug"]), start_date, end_date or start_date, start_time, end_time, now_iso, now_iso),
                                        )
                                final_token = f"KM-{datetime.now(timezone.utc).year}-{secrets.token_hex(3).upper()}"
                                self.db.conn.execute(
                                    "INSERT OR REPLACE INTO final_verifications (letter_slug, token, hmac_signature, issued_at, is_valid) VALUES (?, ?, ?, ?, 1)",
                                    (slug, final_token, self.db.compute_qr_hmac(f"{final_token}|{fresh['nomor']}"), now_iso),
                                )
                                self.db.conn.execute("UPDATE letters SET status = 'SELESAI', completed_at = ?, updated_at = ? WHERE slug = ?", (now_iso, now_iso, slug))
                                if start_date:
                                    self.db.conn.execute(
                                        "INSERT INTO calendar_events (letter_slug, org_slug, title, start_date, end_date, start_time, end_time, place, event_type, approved) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'b', 1)",
                                        (slug, str(fresh["org_slug"]), fdata.get("Nama acara") or str(fresh["subject"]), start_date, end_date or start_date, start_time, end_time, place),
                                    )
                                self.db.notify_secretary_outcome(
                                    slug,
                                    str(fresh["org_slug"]),
                                    "Surat Disetujui Penuh",
                                    f"{fresh['subject']} telah disetujui seluruh pejabat. Token verifikasi: {final_token}",
                                    "arsip",
                                    "FINAL_APPROVED",
                                )
                        else:
                            self.db.conn.execute("UPDATE letters SET status = 'ON_PROGRESS', updated_at = ? WHERE slug = ?", (now_iso, slug))

                    self.db.record_audit(
                        str(user["slug"]),
                        str(user["full_name"]),
                        slug,
                        f"DECIDE_{decision.upper()}",
                        "Letter",
                        slug,
                        note or "Disetujui",
                        {"signerTitle": str(slot["signer_title"] or ""), "rejectCategory": "" if decision == "setuju" else reject_cat},
                        self._get_client_ip(),
                    )

                self.db.with_tx(_decide_tx)
                updated = self.db.conn.execute("SELECT * FROM letters WHERE slug = ?", (slug,)).fetchone()
                self._send_json(200, self.db.serialize_letter(updated))
                return

            m_ltr_rem = re.match(r"^/api/letters/([^/]+)/remind$", path)
            if m_ltr_rem and method == "POST":
                slug = m_ltr_rem.group(1)
                if not self.db.can_view_letter(user, slug):
                    raise ApiError(403, "Tidak berwenang.")
                active_step = self.db.conn.execute(
                    "SELECT * FROM approval_steps WHERE letter_slug = ? AND status = 'ACTIVE' LIMIT 1", (slug,)
                ).fetchone()
                if not active_step:
                    raise ApiError(400, "Tidak ada tahap aktif.")
                bucket = int(time.time() // 600)
                self.db.notify_active_stage(slug, int(active_step["id"]), f"REMIND_{bucket}")
                self._send_json(200, {"detail": "Pengingat email & notifikasi dikirim ke pejabat tahap aktif saat ini."})
                return

            m_ltr_pdf = re.match(r"^/api/letters/([^/]+)/pdf$", path)
            if m_ltr_pdf and method == "GET":
                slug = m_ltr_pdf.group(1)
                if not self.db.can_view_letter(user, slug):
                    raise ApiError(403, "Tidak berwenang mengunduh PDF.")
                row = self.db.conn.execute("SELECT * FROM letters WHERE slug = ?", (slug,)).fetchone()
                if not row:
                    raise ApiError(404, "Surat tidak ditemukan.")
                l = self.db.serialize_letter(row)
                lines = [
                    f"Nomor Surat : {l['nomor'] or '[Draft Belum Bernomor]'}",
                    f"Organisasi  : {l['orgName']} ({l['orgCategory']})",
                    f"Jenis Surat : {l['typeName']}",
                    f"Perihal     : {l['subject']}",
                    f"Status      : {l['status']}",
                    *(["Token QR    : " + str(l["verificationCode"])] if l.get("verificationCode") else []),
                    "",
                    "Rincian Kegiatan:",
                    *[f"  - {k}: {v}" for k, v in (l.get("data") or {}).items()],
                    "",
                    "Rantai Persetujuan:",
                    *[
                        f"  [{st['order']}] {ap['title']} ({ap['name']}) -> {ap['decision'] or 'MENUNGGU'}"
                        + (f" [{ap['sigCode']}]" if ap.get("sigCode") else "")
                        for st in l["steps"]
                        for ap in st["approvers"]
                    ],
                ]
                pdf = build_simple_pdf(f"KOMETA UNIVERSITAS BUDI LUHUR - {l['orgName']}", lines)
                safe_num = str(l["nomor"] or l["slug"]).replace("/", "_")
                self._send_bytes(200, pdf, "application/pdf", extra_headers=[("Content-Disposition", f'attachment; filename="KOMETA-{safe_num}.pdf"')])
                return

            m_ltr = re.match(r"^/api/letters/([^/]+)$", path)
            if m_ltr:
                slug = m_ltr.group(1)
                if method == "GET":
                    if not self.db.can_view_letter(user, slug):
                        raise ApiError(403, "Anda tidak memiliki akses untuk melihat surat ini.")
                    ltr = self.db.conn.execute("SELECT * FROM letters WHERE slug = ?", (slug,)).fetchone()
                    if not ltr:
                        raise ApiError(404, "Surat tidak ditemukan.")
                    self._send_json(200, self.db.serialize_letter(ltr))
                    return
                if method == "PATCH":
                    ltr = self.db.conn.execute("SELECT * FROM letters WHERE slug = ?", (slug,)).fetchone()
                    if not ltr:
                        raise ApiError(404, "Surat tidak ditemukan.")
                    if user["role"] != "kbom" or str(ltr["org_slug"]) not in self.db.get_user_org_slugs(user) or self.db.get_user_kbom_role_for_org(user, str(ltr["org_slug"])) != "sekretaris":
                        raise ApiError(403, "Hanya Sekretaris organisasi pengaju yang dapat mengubah surat.")
                    if ltr["status"] not in ("DRAFT", "REVISI"):
                        raise ApiError(400, f"Surat berstatus {ltr['status']} tidak dapat diubah.")
                    body = self._read_json()
                    now_iso = utc_now_iso()
                    self.db.conn.execute(
                        "UPDATE letters SET subject = ?, target_official_slug = ?, ketupel_user_slug = ?, form_data_json = ?, rendered_body = ?, extra_body = ?, updated_at = ? WHERE slug = ?",
                        (
                            str(body["subject"]).strip() if body.get("subject") else str(ltr["subject"]),
                            body["targetId"] if "targetId" in body else ltr["target_official_slug"],
                            body["ketupelUserId"] if "ketupelUserId" in body else ltr["ketupel_user_slug"],
                            json.dumps(body["data"]) if "data" in body else str(ltr["form_data_json"]),
                            str(body["renderedBody"]) if "renderedBody" in body else str(ltr["rendered_body"]),
                            str(body["extraBody"]) if "extraBody" in body else str(ltr["extra_body"]),
                            now_iso,
                            slug,
                        ),
                    )
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), slug, "UPDATE_DRAFT", "Letter", slug, f"Memperbarui draft/revisi: {body.get('subject') or ltr['subject']}", {}, self._get_client_ip())
                    updated = self.db.conn.execute("SELECT * FROM letters WHERE slug = ?", (slug,)).fetchone()
                    self._send_json(200, self.db.serialize_letter(updated))
                    return

            # ── Notifications & Email Outbox ───────────────────────
            if path == "/api/notifications" and method == "GET":
                if user["role"] == "admin":
                    rows = self.db.conn.execute("SELECT * FROM notifications ORDER BY created_at DESC, id DESC").fetchall()
                elif user["role"] == "pejabat":
                    rows = self.db.conn.execute(
                        "SELECT * FROM notifications WHERE recipient_user_slug = ? OR recipient_official_slug = ? ORDER BY created_at DESC, id DESC",
                        (str(user["slug"]), str(user["official_slug"] or "")),
                    ).fetchall()
                else:
                    org_slugs = list(self.db.get_user_org_slugs(user))
                    if org_slugs:
                        ph = ",".join("?" for _ in org_slugs)
                        rows = self.db.conn.execute(
                            f"SELECT * FROM notifications WHERE recipient_user_slug = ? OR recipient_org_slug IN ({ph}) ORDER BY created_at DESC, id DESC",
                            (str(user["slug"]), *org_slugs),
                        ).fetchall()
                    else:
                        rows = self.db.conn.execute(
                            "SELECT * FROM notifications WHERE recipient_user_slug = ? ORDER BY created_at DESC, id DESC", (str(user["slug"]),)
                        ).fetchall()
                self._send_json(
                    200,
                    [
                        {
                            "id": int(n["id"]),
                            "title": n["title"],
                            "message": n["message"],
                            "channels": json.loads(str(n["channels_json"] or '["app"]')),
                            "route_target": n["route_target"],
                            "letterId": n["letter_slug"] or None,
                            "read": bool(n["is_read"]),
                            "at": n["created_at"],
                        }
                        for n in rows
                    ],
                )
                return

            if path == "/api/notifications/read-all" and method == "POST":
                if user["role"] == "admin":
                    self.db.conn.execute("UPDATE notifications SET is_read = 1")
                else:
                    org_slugs = list(self.db.get_user_org_slugs(user))
                    if org_slugs:
                        ph = ",".join("?" for _ in org_slugs)
                        self.db.conn.execute(
                            f"UPDATE notifications SET is_read = 1 WHERE recipient_user_slug = ? OR recipient_official_slug = ? OR recipient_org_slug IN ({ph})",
                            (str(user["slug"]), str(user["official_slug"] or ""), *org_slugs),
                        )
                    else:
                        self.db.conn.execute(
                            "UPDATE notifications SET is_read = 1 WHERE recipient_user_slug = ? OR recipient_official_slug = ?",
                            (str(user["slug"]), str(user["official_slug"] or "")),
                        )
                self._send_json(200, {"detail": "Semua notifikasi ditandai sudah dibaca."})
                return

            m_not_r = re.match(r"^/api/notifications/(\d+)/read$", path)
            if m_not_r and method == "POST":
                self.db.conn.execute("UPDATE notifications SET is_read = 1 WHERE id = ?", (int(m_not_r.group(1)),))
                self._send_json(200, {"detail": "Ditandai sudah dibaca."})
                return

            if path == "/api/email-logs" and method == "GET":
                self._require_admin(user)
                rows = [
                    {
                        "id": int(e["id"]),
                        "idempotency_key": e["idempotency_key"],
                        "letterId": e["letter_slug"] or None,
                        "nomor": e["nomor"] or None,
                        "recipient_email": e["recipient_email"],
                        "event_type": e["event_type"],
                        "subject": e["subject"],
                        "status": e["status"],
                        "retry_count": int(e["retry_count"]),
                        "error_message": e["error_message"],
                        "sent_at": e["sent_at"],
                        "created_at": e["created_at"],
                    }
                    for e in self.db.conn.execute(
                        "SELECT e.*, l.nomor FROM email_logs e LEFT JOIN letters l ON l.slug = e.letter_slug ORDER BY e.created_at DESC, e.id DESC"
                    ).fetchall()
                ]
                self._send_json(200, rows)
                return

            m_eml_ret = re.match(r"^/api/email-logs/(\d+)/retry$", path)
            if m_eml_ret and method == "POST":
                self._require_admin(user)
                eid = int(m_eml_ret.group(1))
                now_iso = utc_now_iso()
                self.db.conn.execute("UPDATE email_logs SET status = 'SENT', retry_count = retry_count + 1, error_message = '', sent_at = ? WHERE id = ?", (now_iso, eid))
                e = self.db.conn.execute("SELECT e.*, l.nomor FROM email_logs e LEFT JOIN letters l ON l.slug = e.letter_slug WHERE e.id = ?", (eid,)).fetchone()
                self._send_json(
                    200,
                    {
                        "id": int(e["id"]),
                        "idempotency_key": e["idempotency_key"],
                        "letterId": e["letter_slug"] or None,
                        "nomor": e["nomor"] or None,
                        "recipient_email": e["recipient_email"],
                        "event_type": e["event_type"],
                        "subject": e["subject"],
                        "status": e["status"],
                        "retry_count": int(e["retry_count"]),
                        "error_message": e["error_message"],
                        "sent_at": e["sent_at"],
                        "created_at": e["created_at"],
                    },
                )
                return

            # ── Facilities, Conflict Check, Bookings & Calendar ────
            if path == "/api/facilities":
                if method == "GET":
                    sql = "SELECT * FROM facilities ORDER BY id" if q1("all") == "true" else "SELECT * FROM facilities WHERE is_active = 1 ORDER BY id"
                    rows = [{"id": int(f["id"]), "name": f["name"], "code": f["code"], "is_active": bool(f["is_active"])} for f in self.db.conn.execute(sql).fetchall()]
                    self._send_json(200, rows)
                    return
                if method == "POST":
                    self._require_admin(user)
                    body = self._read_json()
                    name = str(body.get("name") or "").strip()
                    code = str(body.get("code") or "").strip().upper()
                    if not name:
                        raise ApiError(400, "Nama fasilitas wajib diisi.")
                    try:
                        cur = self.db.conn.execute("INSERT INTO facilities (name, code, is_active) VALUES (?, ?, 1)", (name, code))
                        fid = int(cur.lastrowid)
                        self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "CREATE_FACILITY", "Facility", str(fid), f"Menambah fasilitas {name}")
                        self._send_json(201, {"id": fid, "name": name, "code": code, "is_active": True})
                    except sqlite3.IntegrityError:
                        raise ApiError(400, "Fasilitas sudah terdaftar.")
                    return

            if path == "/api/facilities/check-conflict" and method == "GET":
                facility = q1("facility").strip()
                start_date = q1("start_date").strip()
                end_date = q1("end_date", start_date).strip()
                start_time = q1("start_time", "08.00").strip()
                end_time = q1("end_time", "17.00").strip()
                exclude_letter = q1("exclude_letter").strip()
                conflicts = self.db.find_facility_conflicts(facility, start_date, end_date, start_time, end_time, exclude_letter)
                self._send_json(200, {"hasConflict": len(conflicts) > 0, "conflicts": conflicts})
                return

            m_fac = re.match(r"^/api/facilities/(\d+)$", path)
            if m_fac:
                self._require_admin(user)
                fid = int(m_fac.group(1))
                f = self.db.conn.execute("SELECT * FROM facilities WHERE id = ?", (fid,)).fetchone()
                if not f:
                    raise ApiError(404, "Fasilitas tidak ditemukan.")
                if method == "PATCH":
                    body = self._read_json()
                    name = str(body["name"]).strip() if body.get("name") else str(f["name"])
                    code = str(body["code"]).strip().upper() if "code" in body else str(f["code"])
                    is_active = (1 if body["is_active"] else 0) if isinstance(body.get("is_active"), bool) else int(f["is_active"])
                    self.db.conn.execute("UPDATE facilities SET name = ?, code = ?, is_active = ? WHERE id = ?", (name, code, is_active, fid))
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "UPDATE_FACILITY", "Facility", str(fid), f"Memperbarui fasilitas {name}")
                    self._send_json(200, {"id": fid, "name": name, "code": code, "is_active": bool(is_active)})
                    return
                if method == "DELETE":
                    used = int(self.db.conn.execute("SELECT COUNT(*) AS c FROM calendar_events WHERE place = ?", (str(f["name"]),)).fetchone()["c"])
                    if used > 0:
                        raise ApiError(400, "Fasilitas memiliki riwayat jadwal peminjaman. Nonaktifkan fasilitas sebagai gantinya.")
                    self.db.conn.execute("DELETE FROM facilities WHERE id = ?", (fid,))
                    self.db.record_audit(str(user["slug"]), str(user["full_name"]), None, "DELETE_FACILITY", "Facility", str(fid), f"Menghapus fasilitas {f['name']}")
                    self._send_no_content(204)
                    return

            if path == "/api/calendar/events" and method == "GET":
                rows = [
                    {
                        "id": int(c["id"]),
                        "title": c["title"],
                        "date": c["start_date"],
                        "endDate": c["end_date"],
                        "startTime": c["start_time"],
                        "endTime": c["end_time"],
                        "place": c["place"],
                        "type": c["event_type"],
                        "approved": bool(c["approved"]),
                        "letterId": c["letter_slug"] or None,
                        "orgId": c["org_slug"] or None,
                    }
                    for c in self.db.conn.execute("SELECT * FROM calendar_events WHERE approved = 1 ORDER BY start_date").fetchall()
                ]
                self._send_json(200, rows)
                return

            if path == "/api/facility-bookings" and method == "GET":
                status_f = q1("status").upper()
                fac_f = q1("facility").strip()
                rows = self.db.conn.execute(
                    """SELECT fb.*, o.name AS org_name, l.nomor AS letter_nomor, l.subject AS letter_subject
                       FROM facility_bookings fb
                       LEFT JOIN organizations o ON o.slug = fb.org_slug
                       LEFT JOIN letters l ON l.slug = fb.letter_slug
                       ORDER BY fb.start_date DESC, fb.id DESC"""
                ).fetchall()
                out = [
                    {
                        "id": int(r["id"]),
                        "facilityId": int(r["facility_id"]) if r["facility_id"] is not None else None,
                        "facilityName": str(r["facility_name"]),
                        "letterSlug": str(r["letter_slug"]),
                        "letterNomor": str(r["letter_nomor"]) if r["letter_nomor"] else None,
                        "letterSubject": str(r["letter_subject"] or ""),
                        "orgSlug": str(r["org_slug"]),
                        "orgName": str(r["org_name"] or r["org_slug"]),
                        "startDate": str(r["start_date"]),
                        "endDate": str(r["end_date"]),
                        "startTime": str(r["start_time"]),
                        "endTime": str(r["end_time"]),
                        "status": str(r["status"]),
                    }
                    for r in rows
                    if (not status_f or status_f == "ALL" or str(r["status"]) == status_f)
                    and (not fac_f or fac_f == "all" or str(r["facility_name"]) == fac_f)
                ]
                self._send_json(200, out)
                return

            # ── Immutable Audit Log ────────────────────────────────
            if path == "/api/audit-logs":
                if method != "GET":
                    raise ApiError(405, "AuditLog bersifat immutable (hanya baca).")
                self._require_admin(user)
                action_f = q1("action").strip()
                entity_f = q1("entity_type").strip()
                actor_f = q1("actor").strip()
                q_f = q1("q").strip().lower()
                try:
                    limit = min(500, max(10, int(q1("limit", "200") or "200")))
                except ValueError:
                    limit = 200
                rows = self.db.conn.execute(
                    """SELECT a.*, u.email AS actor_email, u.role AS actor_role, l.nomor AS letter_nomor, l.subject AS letter_subject
                       FROM audit_logs a
                       LEFT JOIN users u ON u.slug = a.actor_slug
                       LEFT JOIN letters l ON l.slug = a.letter_slug
                       ORDER BY a.created_at DESC, a.id DESC LIMIT ?""",
                    (limit,),
                ).fetchall()
                out = []
                for r in rows:
                    if action_f and str(r["action"]) != action_f:
                        continue
                    if entity_f and str(r["entity_type"]) != entity_f:
                        continue
                    if actor_f and str(r["actor_slug"] or "") != actor_f:
                        continue
                    if q_f:
                        hay = f"{r['actor_name']} {r['actor_email'] or ''} {r['action']} {r['entity_type']} {r['entity_id']} {r['note']} {r['letter_nomor'] or ''} {r['letter_subject'] or ''}".lower()
                        if q_f not in hay:
                            continue
                    out.append(
                        {
                            "id": int(r["id"]),
                            "actorSlug": str(r["actor_slug"]) if r["actor_slug"] else None,
                            "actorName": str(r["actor_name"] or "System"),
                            "actorEmail": str(r["actor_email"]) if r["actor_email"] else None,
                            "actorRole": str(r["actor_role"]) if r["actor_role"] else None,
                            "action": str(r["action"]),
                            "entityType": str(r["entity_type"]),
                            "entityId": str(r["entity_id"]),
                            "letterSlug": str(r["letter_slug"]) if r["letter_slug"] else None,
                            "letterNomor": str(r["letter_nomor"]) if r["letter_nomor"] else None,
                            "letterSubject": str(r["letter_subject"]) if r["letter_subject"] else None,
                            "note": str(r["note"] or ""),
                            "ipAddress": str(r["ip_address"] or ""),
                            "status": "FAILED" if str(r["status"] or "SUCCESS") == "FAILED" else "SUCCESS",
                            "metadata": json.loads(str(r["metadata_json"] or "{}")),
                            "createdAt": str(r["created_at"]),
                        }
                    )
                self._send_json(200, out)
                return

            # ── Analytics & Export ─────────────────────────────────
            if path == "/api/analytics/overview" and method == "GET":
                self._send_json(200, self.db.compute_analytics(user, q1("period", "all"), q1("org", "all"), q1("category", "all")))
                return

            if path == "/api/analytics/export/pdf" and method == "GET":
                period, org_s, cat = q1("period", "all"), q1("org", "all"), q1("category", "all")
                data = self.db.compute_analytics(user, period, org_s, cat)
                kpi = data["kpi"]
                lines = [
                    f"Dibuat: {data['generatedAt'][:19]} | Periode: {period} | Org: {org_s} | Kategori: {cat}",
                    "",
                    f"Total Surat: {kpi['total']} | Selesai: {kpi['selesai']} | Proses: {kpi['inProgress']} | Ditolak: {kpi['ditolak']}",
                    f"Tingkat Persetujuan: {kpi['successRate']}% | Penolakan: {kpi['rejectionRate']}% | Revisi: {kpi['totalRevisions']} | Rata-rata: {kpi['avgHours']} jam",
                    "",
                    "Statistik Kategori KBOM:",
                    *[f"  - {c['category']}: Total {c['total']} ({c['selesai']} selesai, {c['ditolak']} ditolak)" for c in data["byCategory"]],
                    "",
                    "Volume Jenis Surat:",
                    *[f"  - {t['name']}: {t['count']}" for t in data["byType"]],
                    "",
                    "Statistik Organisasi:",
                    *[f"  - {o['org']}: Total {o['total']} ({o['selesai']} selesai, {o['ditolak']} ditolak)" for o in data["byOrg"]],
                ]
                pdf = build_simple_pdf("LAPORAN ANALITIK KORESPONDENSI - KOMETA UBL", lines)
                self._send_bytes(
                    200,
                    pdf,
                    "application/pdf",
                    extra_headers=[("Content-Disposition", f'attachment; filename="KOMETA-Analytics-{period}-{org_s}-{cat}.pdf"')],
                )
                return

            if path == "/api/analytics/export/xlsx" and method == "GET":
                period, org_s, cat = q1("period", "all"), q1("org", "all"), q1("category", "all")
                data = self.db.compute_analytics(user, period, org_s, cat)
                xlsx_bytes = build_analytics_xlsx(data, period, org_s, cat)
                self._send_bytes(
                    200,
                    xlsx_bytes,
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                    extra_headers=[("Content-Disposition", f'attachment; filename="KOMETA-Analytics-{period}-{org_s}-{cat}.xlsx"')],
                )
                return

        raise ApiError(404, f"Endpoint tidak ditemukan: {path}")


class KometaPreviewServer(ThreadingHTTPServer):
    allow_reuse_address = True

    def __init__(
        self,
        server_address: tuple[str, int],
        db_path: Path = DEFAULT_DB_PATH,
        upload_dir: Path = DEFAULT_UPLOAD_DIR,
        frontend_dir: Path = FRONTEND_DIR,
        secret_key: str | None = None,
    ):
        self.secret_key = secret_key or os.environ.get("JWT_SECRET") or os.environ.get("SECRET_KEY") or secrets.token_hex(32)
        self.kometa_db = KometaDatabase(db_path=db_path, upload_dir=upload_dir, secret_key=self.secret_key)
        self.frontend_dir = Path(frontend_dir)
        super().__init__(server_address, KometaPreviewHandler)

    def server_close(self) -> None:
        self.kometa_db.close()
        super().server_close()


def _try_django_runserver(port: int) -> bool:
    if os.environ.get("KOMETA_USE_DJANGO_RUNSERVER") != "1" or os.environ.get("KOMETA_FORCE_PREVIEW") == "1":
        return False
    try:
        import django  # noqa: F401
        backend_dir = Path(__file__).resolve().parent
        sys.path.insert(0, str(backend_dir))
        os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.development")
        from django.core.management import execute_from_command_line

        execute_from_command_line(["manage.py", "runserver", f"0.0.0.0:{port}", "--noreload"])
        return True
    except Exception:
        return False


def _parse_env_port(default_port: int = 3000) -> int:
    raw = (os.environ.get("PORT") or "").strip()
    if not raw:
        return default_port
    try:
        val = int(raw)
        return val if val > 0 else default_port
    except ValueError:
        return default_port


def main() -> None:
    parser = argparse.ArgumentParser(description="KOMETA Python Backend & Static HTML/JS Runtime")
    parser.add_argument("--port", type=int, default=_parse_env_port(3000))
    parser.add_argument("--preview-only", action="store_true", help="Force Python stdlib SQLite preview server")
    args = parser.parse_args()

    if not args.preview_only and _try_django_runserver(args.port):
        return

    server = KometaPreviewServer(("0.0.0.0", args.port))
    print(f"KOMETA Python server listening on http://0.0.0.0:{args.port} (db: {server.kometa_db.db_path})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
