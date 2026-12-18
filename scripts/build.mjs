import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pyRes = spawnSync("python3", [path.join(ROOT_DIR, "backend", "scripts", "verify_build.py")], {
  cwd: ROOT_DIR,
  stdio: "inherit",
});

if (!pyRes.error) {
  process.exit(pyRes.status ?? 1);
}

if (pyRes.error.code !== "ENOENT") {
  console.error(pyRes.error);
  process.exit(1);
}

// Node-only fallback when python3 is absent in slim build containers
const indexHtml = path.join(ROOT_DIR, "frontend", "index.html");
const vercelJson = path.join(ROOT_DIR, "frontend", "vercel.json");
if (!fs.existsSync(indexHtml) || !fs.existsSync(vercelJson)) {
  console.error("[BUILD ERROR] Missing frontend/index.html or frontend/vercel.json");
  process.exit(1);
}
JSON.parse(fs.readFileSync(vercelJson, "utf-8"));
console.log("KOMETA static asset build check passed.");
