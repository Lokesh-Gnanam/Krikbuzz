import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { loadLocalEnv } from "../src/lib/env";
import { createSessionPool, formatConnectionError, getPostgresDiagnostics } from "../src/lib/db";

loadLocalEnv();

const MIGRATIONS_DIR = path.join(process.cwd(), "db", "migrations");

async function main(): Promise<void> {
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    throw new Error(`Migrations directory not found: ${MIGRATIONS_DIR}`);
  }

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const diag = getPostgresDiagnostics("session");
  console.log(
    `[db:migrate] Target env=${diag.envVar} host=${diag.host} port=${diag.port} tls=${diag.tlsEnabled} ca=${diag.caSource ?? "system"}`,
  );

  const pool = createSessionPool(1);
  const client = await pool.connect();

  try {
    // Ensure ledger exists before checking applied migrations.
    await client.query("CREATE SCHEMA IF NOT EXISTS krikbuzz");
    await client.query(`
      CREATE TABLE IF NOT EXISTS krikbuzz.schema_migrations (
        version TEXT PRIMARY KEY,
        checksum TEXT NOT NULL,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);

    const appliedRes = await client.query<{ version: string; checksum: string }>(
      "SELECT version, checksum FROM krikbuzz.schema_migrations",
    );
    const applied = new Map(appliedRes.rows.map((row) => [row.version, row.checksum]));

    let newlyApplied = 0;
    for (const file of files) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      const checksum = crypto.createHash("sha256").update(sql).digest("hex");

      const existingChecksum = applied.get(file);
      if (existingChecksum) {
        if (existingChecksum !== checksum) {
          throw new Error(
            `Checksum mismatch for already-applied migration ${file}. Never edit applied migrations; add a new file.`,
          );
        }
        console.log(`[skip] ${file} already applied`);
        continue;
      }

      console.log(`[apply] ${file}...`);
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query(
          "INSERT INTO krikbuzz.schema_migrations (version, checksum) VALUES ($1, $2)",
          [file, checksum],
        );
        await client.query("COMMIT");
        newlyApplied += 1;
        console.log(`[ok] ${file}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }

    console.log(`Migration complete. Applied ${newlyApplied} new migration(s).`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("db:migrate failed:", formatConnectionError("postgres", err));
  process.exit(1);
});
