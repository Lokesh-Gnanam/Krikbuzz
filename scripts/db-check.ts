import { loadLocalEnv } from "../src/lib/env";
import { createSessionPool, formatConnectionError, getPostgresDiagnostics } from "../src/lib/db";

loadLocalEnv();

async function main(): Promise<void> {
  const diag = getPostgresDiagnostics("session");
  console.log(
    `[db:check] Target env=${diag.envVar} host=${diag.host} port=${diag.port} tls=${diag.tlsEnabled} ca=${diag.caSource ?? "system"}`,
  );

  const pool = createSessionPool(1);
  const client = await pool.connect();

  try {
    const ping = await client.query<{ ok: number }>("SELECT 1 AS ok");
    console.log(`Database connection: OK (${ping.rows[0]?.ok})`);

    const migrations = await client.query<{ version: string; applied_at: string }>(
      "SELECT version, applied_at::text FROM krikbuzz.schema_migrations ORDER BY version",
    );
    console.log(`Applied migrations (${migrations.rows.length}):`);
    for (const row of migrations.rows) {
      console.log(`  - ${row.version} (${row.applied_at})`);
    }

    const demo = await client.query<{
      id: string;
      status: string;
      current_seq: string;
      current_cycle: number;
      current_innings: number;
    }>(
      "SELECT id, status, current_seq::text, current_cycle, current_innings FROM krikbuzz.matches WHERE id = 'demo'",
    );
    if (demo.rows[0]) {
      console.log("Demo match:", demo.rows[0]);
    } else {
      console.log("Demo match: not seeded yet (run npm run db:seed)");
    }

    // Measure disk footprint including indexes to track replay storage growth.
    const sizes = await client.query<{
      table_name: string;
      total_size: string;
      index_size: string;
      row_estimate: string;
    }>(`
      SELECT
        c.relname AS table_name,
        pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size,
        pg_size_pretty(pg_indexes_size(c.oid)) AS index_size,
        GREATEST(c.reltuples::BIGINT, 0)::TEXT AS row_estimate
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'krikbuzz' AND c.relkind = 'r'
      ORDER BY pg_total_relation_size(c.oid) DESC
    `);
    console.log("krikbuzz schema storage (tables + indexes):");
    for (const row of sizes.rows) {
      console.log(
        `  - ${row.table_name.padEnd(22)} total=${row.total_size.padEnd(10)} indexes=${row.index_size.padEnd(10)} est_rows=${row.row_estimate}`,
      );
    }
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("db:check failed:", formatConnectionError("postgres", err));
  process.exit(1);
});
