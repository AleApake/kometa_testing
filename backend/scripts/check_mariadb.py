#!/usr/bin/env python3
"""Preflight validator for local XAMPP MariaDB 10.11 connection and version prior to Django startup."""
from __future__ import annotations

import os
import re
import socket
import sys
from pathlib import Path

try:
    from dotenv import load_dotenv
except ImportError:
    def load_dotenv(dotenv_path=None):
        p = Path(dotenv_path) if dotenv_path else Path(".env")
        if not p.is_file():
            return False
        for line in p.read_text(encoding="utf-8").splitlines():
            s = line.strip()
            if not s or s.startswith("#") or "=" not in s:
                continue
            k, v = s.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
        return True

BACKEND_DIR = Path(__file__).resolve().parent.parent
MIN_MARIADB_VERSION = (10, 11)


def parse_mariadb_version(version_str: str) -> tuple[int, int, int] | None:
    text = (version_str or "").strip()
    if "mariadb" not in text.lower():
        return None
    m = re.search(r"(\d+)\.(\d+)\.(\d+)", text)
    if not m:
        return None
    return (int(m.group(1)), int(m.group(2)), int(m.group(3)))


def is_supported_mariadb_version(version_str: str) -> bool:
    parsed = parse_mariadb_version(version_str)
    if not parsed:
        return False
    return (parsed[0], parsed[1]) >= MIN_MARIADB_VERSION


def _open_mysql_connection(host: str, port: int, user: str, password: str, database: str, timeout: int):
    try:
        import MySQLdb  # type: ignore

        return MySQLdb.connect(
            host=host,
            port=port,
            user=user,
            passwd=password,
            db=database,
            charset="utf8mb4",
            connect_timeout=timeout,
        )
    except ImportError:
        import pymysql  # type: ignore

        return pymysql.connect(
            host=host,
            port=port,
            user=user,
            password=password,
            database=database,
            charset="utf8mb4",
            connect_timeout=timeout,
        )


def get_db_config() -> dict[str, object]:
    return {
        "host": os.environ.get("DB_HOST", "127.0.0.1").strip() or "127.0.0.1",
        "port": int((os.environ.get("DB_PORT") or "3307").strip()),
        "user": os.environ.get("DB_USER", "kometa_django").strip() or "kometa_django",
        "password": os.environ.get("DB_PASSWORD", ""),
        "database": os.environ.get("DB_NAME", "kometa_db").strip() or "kometa_db",
        "timeout": int((os.environ.get("DB_CONNECT_TIMEOUT") or "10").strip()),
    }


def validate_mariadb() -> int:
    load_dotenv(BACKEND_DIR / ".env")
    if os.environ.get("DJANGO_TEST_SQLITE") == "1":
        print("[ERROR] DJANGO_TEST_SQLITE=1 tidak diperbolehkan pada validasi MariaDB produksi.", file=sys.stderr)
        return 2

    cfg = get_db_config()
    host = str(cfg["host"])
    port = int(cfg["port"])
    user = str(cfg["user"])
    password = str(cfg["password"])
    database = str(cfg["database"])
    timeout = int(cfg["timeout"])

    if not password:
        print("[ERROR] DB_PASSWORD belum diatur pada backend/.env.", file=sys.stderr)
        return 1

    try:
        with socket.create_connection((host, port), timeout=min(timeout, 5)):
            pass
    except OSError as exc:
        print(f"[ERROR] Gagal terhubung ke MariaDB di {host}:{port}: {exc}", file=sys.stderr)
        return 1

    conn = None
    try:
        conn = _open_mysql_connection(host, port, user, password, database, timeout)
        cur = conn.cursor()
        cur.execute("SELECT VERSION(), DATABASE(), @@character_set_database")
        row = cur.fetchone()
        version_str = str(row[0] or "")
        active_db = str(row[1] or "")
        charset = str(row[2] or "")

        if not is_supported_mariadb_version(version_str):
            print(
                f"[ERROR] Versi server database '{version_str}' tidak memenuhi syarat minimum MariaDB 10.11.",
                file=sys.stderr,
            )
            return 1

        if charset.lower() not in ("utf8mb4", "utf8mb4_unicode_ci"):
            print(f"[WARN] Charset database '{active_db}' saat ini '{charset}' (disarankan utf8mb4).", file=sys.stderr)

        print(f"[OK] MariaDB terhubung ({host}:{port}/{active_db}) — Versi: {version_str} · Charset: {charset}")
        return 0
    except Exception as exc:
        print(f"[ERROR] Validasi MariaDB gagal: {exc}", file=sys.stderr)
        return 1
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


if __name__ == "__main__":
    raise SystemExit(validate_mariadb())
