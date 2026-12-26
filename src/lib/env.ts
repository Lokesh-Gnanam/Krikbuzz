/**
 * Loads `.env.local` (if present) into `process.env` without overriding existing vars.
 * Production deployments (Vercel, Railway) inject env vars directly into `process.env`.
 */
import fs from "node:fs";
import path from "node:path";

export function loadLocalEnv(cwd: string = process.cwd()): void {
  const candidates = [path.join(cwd, ".env.local"), path.join(cwd, ".env")];
  for (const filePath of candidates) {
    if (!fs.existsSync(filePath)) continue;
    const raw = fs.readFileSync(filePath, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      if (!key || key in process.env) continue;
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
  }
}
