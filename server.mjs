import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.join(ROOT_DIR, "frontend");
const PORT = (() => {
  const parsed = Number.parseInt((process.env.PORT || "3000").trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 3000;
})();

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

const ROUTE_MAP = new Map([
  ["/", "index.html"],
  ["/login", "login.html"],
  ["/dashboard", "dashboard.html"],
  ["/antrian", "surat/daftar.html"],
  ["/draft", "surat/daftar.html"],
  ["/riwayat", "surat/daftar.html"],
  ["/arsip", "surat/daftar.html"],
  ["/buat", "surat/buat.html"],
  ["/surat/buat", "surat/buat.html"],
  ["/surat/daftar", "surat/daftar.html"],
  ["/pejabat/persetujuan", "pejabat/persetujuan.html"],
  ["/workflow", "admin/workflow.html"],
  ["/admin/workflow", "admin/workflow.html"],
  ["/pengguna", "admin/pengguna.html"],
  ["/admin/pengguna", "admin/pengguna.html"],
  ["/unit", "admin/organisasi.html"],
  ["/admin/unit", "admin/organisasi.html"],
  ["/kbom", "admin/organisasi.html"],
  ["/admin/organisasi", "admin/organisasi.html"],
  ["/template", "admin/template.html"],
  ["/admin/template", "admin/template.html"],
  ["/admin/analytics", "admin/analytics.html"],
  ["/kalender", "kalender.html"],
  ["/notifikasi", "notifikasi.html"],
  ["/pengaturan", "pengaturan.html"],
  ["/audit-log", "audit-log.html"],
  ["/verifikasi", "verifikasi/index.html"],
]);

function resolveStaticHtml(normPath) {
  if (ROUTE_MAP.has(normPath)) {
    return path.join(FRONTEND_DIR, ROUTE_MAP.get(normPath));
  }
  if (/^\/verifikasi\/[^/]+$/.test(normPath)) {
    return path.join(FRONTEND_DIR, "verifikasi/index.html");
  }
  if (/^\/surat\/[^/]+$/.test(normPath)) {
    return path.join(FRONTEND_DIR, "surat/detail.html");
  }
  if (/^\/(?:admin\/)?pengguna\/[^/]+$/.test(normPath)) {
    return path.join(FRONTEND_DIR, "admin/pengguna.html");
  }
  if (/^\/(?:admin\/)?(?:unit|kbom|organisasi)(?:\/.*)?$/.test(normPath)) {
    return path.join(FRONTEND_DIR, "admin/organisasi.html");
  }
  if (/^\/(?:admin\/)?template\/[^/]+$/.test(normPath)) {
    return path.join(FRONTEND_DIR, "admin/template.html");
  }
  return null;
}

function startStaticFallbackServer(reason) {
  console.warn(`[KOMETA] Python runtime unavailable (${reason}); serving static frontend on 0.0.0.0:${PORT}`);
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const rawPath = decodeURIComponent(reqUrl.pathname);

    if (rawPath === "/health" || rawPath === "/healthz") {
      const payload = Buffer.from(JSON.stringify({ status: "ok", mode: "static-frontend" }));
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Length": payload.length });
      res.end(payload);
      return;
    }

    if (rawPath.startsWith("/api/")) {
      const payload = Buffer.from(
        JSON.stringify({
          detail: "Backend Python/Django berjalan terpisah melalui URL HTTPS Tailscale Funnel yang dikonfigurasi pemilik project.",
        })
      );
      res.writeHead(503, { "Content-Type": "application/json; charset=utf-8", "Content-Length": payload.length });
      res.end(payload);
      return;
    }

    const norm = rawPath.replace(/\/+$/, "") || "/";
    const rel = norm.replace(/^\/+/, "");
    let targetFile = null;

    if (rel) {
      const direct = path.resolve(FRONTEND_DIR, rel);
      if (direct.startsWith(FRONTEND_DIR + path.sep) && fs.existsSync(direct) && fs.statSync(direct).isFile()) {
        targetFile = direct;
      } else if (!rel.endsWith(".html")) {
        const htmlCand = path.resolve(FRONTEND_DIR, `${rel}.html`);
        if (htmlCand.startsWith(FRONTEND_DIR + path.sep) && fs.existsSync(htmlCand) && fs.statSync(htmlCand).isFile()) {
          targetFile = htmlCand;
        }
      }
    }

    if (!targetFile) {
      const mapped = resolveStaticHtml(norm);
      if (mapped && fs.existsSync(mapped) && fs.statSync(mapped).isFile()) {
        targetFile = mapped;
      }
    }

    if (targetFile) {
      const ext = path.extname(targetFile).toLowerCase();
      const body = fs.readFileSync(targetFile);
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
        "Content-Length": body.length,
        "Cache-Control": "no-cache",
      });
      res.end(body);
      return;
    }

    const notFound = Buffer.from("<h1>404 - Halaman tidak ditemukan</h1>", "utf-8");
    res.writeHead(404, { "Content-Type": "text/html; charset=utf-8", "Content-Length": notFound.length });
    res.end(notFound);
  });

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`KOMETA static frontend server listening on http://0.0.0.0:${PORT}`);
  });
}

function launchPythonBackend() {
  const startTime = Date.now();
  let fellBack = false;
  let shuttingDown = false;

  const child = spawn("python3", [path.join(ROOT_DIR, "backend", "run_preview.py"), "--port", String(PORT)], {
    cwd: ROOT_DIR,
    env: { ...process.env, PORT: String(PORT) },
    stdio: "inherit",
  });

  const forwardSignal = (sig) => {
    shuttingDown = true;
    if (!child.killed) {
      child.kill(sig);
    }
    setTimeout(() => process.exit(0), 300).unref();
  };
  process.on("SIGINT", () => forwardSignal("SIGINT"));
  process.on("SIGTERM", () => forwardSignal("SIGTERM"));

  child.on("error", (err) => {
    if (fellBack || shuttingDown) return;
    fellBack = true;
    startStaticFallbackServer(err.code || err.message);
  });

  child.on("exit", (code, signal) => {
    if (shuttingDown) {
      process.exit(0);
    }
    if (fellBack) return;
    if (code !== 0 && Date.now() - startTime < 5000) {
      fellBack = true;
      startStaticFallbackServer(`python3 exited early with code ${code ?? signal}`);
      return;
    }
    process.exit(code ?? 0);
  });
}

launchPythonBackend();
