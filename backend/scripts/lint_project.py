#!/usr/bin/env python3
"""Project-wide Python AST, Vanilla JS, HTML, and security policy linter."""
from __future__ import annotations

import ast
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent.parent
SKIP_DIRS = {".git", "node_modules", "__pycache__", "dist", "storage", ".playwright-cli"}


def walk_files(base: Path):
    for root, dirs, files in os.walk(base):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for fname in files:
            yield Path(root) / fname


def main() -> int:
    errors: list[str] = []

    for f in walk_files(ROOT_DIR):
        rel = f.relative_to(ROOT_DIR)
        if f.suffix.lower() in {".ts", ".tsx", ".jsx"}:
            errors.append(f"Prohibited TypeScript/JSX artifact: {rel}")
        if f.suffix.lower() == ".py":
            try:
                ast.parse(f.read_text(encoding="utf-8"), filename=str(rel))
            except SyntaxError as exc:
                errors.append(f"Python syntax error in {rel}:{exc.lineno}: {exc.msg}")

    frontend_dir = ROOT_DIR / "frontend"
    node_bin = shutil.which("node")
    token_storage_pat = re.compile(r"(localStorage|sessionStorage)\.(setItem|getItem)\s*\(\s*['\"][^'\"]*(access|refresh|kometa_tokens|jwt|token)['\"]", re.IGNORECASE)

    if frontend_dir.is_dir():
        for f in walk_files(frontend_dir):
            rel = f.relative_to(ROOT_DIR)
            if f.suffix.lower() in {".js", ".html"} and "vendor" not in f.parts:
                content = f.read_text(encoding="utf-8")
                if token_storage_pat.search(content):
                    errors.append(f"Security violation: token persisted in browser storage in {rel}")
            if f.suffix.lower() == ".js" and "vendor" not in f.parts and node_bin:
                res = subprocess.run([node_bin, "--check", str(f)], capture_output=True, text=True)
                if res.returncode != 0:
                    errors.append(f"JS parse error in {rel}: {res.stderr.strip()}")

    if errors:
        for err in errors:
            print(f"[LINT ERROR] {err}", file=sys.stderr)
        return 1

    print("KOMETA lint passed (0 errors).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
