#!/usr/bin/env python3
"""Verify Python bytecode compilation, static JSON/HTML/JS integrity, and zero TS/React remnants."""
from __future__ import annotations

import compileall
import json
import os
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

    for py_file in walk_files(ROOT_DIR / "backend"):
        if py_file.suffix.lower() == ".py":
            try:
                src = py_file.read_text(encoding="utf-8")
                compile(src, str(py_file.relative_to(ROOT_DIR)), "exec")
            except SyntaxError as exc:
                errors.append(f"Python syntax error in {py_file.relative_to(ROOT_DIR)}:{exc.lineno}: {exc.msg}")

    if os.access(ROOT_DIR / "backend", os.W_OK):
        try:
            compileall.compile_dir(str(ROOT_DIR / "backend"), quiet=1)
        except PermissionError:
            pass

    forbidden_exts = {".ts", ".tsx", ".jsx"}
    for f in walk_files(ROOT_DIR):
        if f.suffix.lower() in forbidden_exts:
            errors.append(f"Forbidden TypeScript/JSX file present: {f.relative_to(ROOT_DIR)}")
        if f.name in {"server.ts", "vite.config.ts", "tsconfig.json"}:
            errors.append(f"Forbidden legacy config/server file present: {f.relative_to(ROOT_DIR)}")

    frontend_dir = ROOT_DIR / "frontend"
    if not (frontend_dir / "index.html").is_file():
        errors.append("Missing frontend/index.html")
    if not (frontend_dir / "vercel.json").is_file():
        errors.append("Missing frontend/vercel.json")

    for jf in walk_files(ROOT_DIR):
        if jf.suffix.lower() == ".json":
            try:
                json.loads(jf.read_text(encoding="utf-8"))
            except Exception as exc:
                errors.append(f"Invalid JSON in {jf.relative_to(ROOT_DIR)}: {exc}")

    node_bin = shutil.which("node")
    if node_bin and frontend_dir.is_dir():
        for js_file in walk_files(frontend_dir):
            if js_file.suffix.lower() == ".js" and "vendor" not in js_file.parts:
                res = subprocess.run([node_bin, "--check", str(js_file)], capture_output=True, text=True)
                if res.returncode != 0:
                    errors.append(f"JS syntax error in {js_file.relative_to(ROOT_DIR)}: {res.stderr.strip()}")

    if errors:
        for err in errors:
            print(f"[BUILD ERROR] {err}", file=sys.stderr)
        return 1

    print("KOMETA build verification passed (Python + Pure HTML5/CSS3/Vanilla JS).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
