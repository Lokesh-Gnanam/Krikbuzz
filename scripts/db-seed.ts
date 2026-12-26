import { loadLocalEnv } from "../src/lib/env";
import { createSessionPool, formatConnectionError, getPostgresDiagnostics } from "../src/lib/db";
import { DEMO_MATCH, TEAM_A_ROSTER, TEAM_B_ROSTER } from "../src/lib/cricket/demo-rosters";

loadLocalEnv();

/**
 * Seeds the `demo` match ONLY if absent.
 * Never resets `current_seq`, never deletes existing balls or replay history.
 */
async function main(): Promise<void> {
  const diag = getPostgresDiagnostics("session");
  console.log(
    `[db:seed] Target env=${diag.envVar} host=${diag.host} port=${diag.port} tls=${diag.tlsEnabled} ca=${diag.caSource ?? "system"}`,
  );

  const pool = createSessionPool(1);
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const existing = await client.query<{ id: string; current_seq: string }>(
      "SELECT id, current_seq::text FROM krikbuzz.matches WHERE id = $1 FOR UPDATE",
      [DEMO_MATCH.id],
    );

    if (existing.rows.length > 0) {
      await client.query("COMMIT");
      console.log(
        `[skip] Match '${DEMO_MATCH.id}' already exists (current_seq=${existing.rows[0]?.current_seq}). Never resetting seq.`,
      );
      return;
    }

    await client.query(
      `INSERT INTO krikbuzz.matches (
        id, title, format, venue, team_a_name, team_a_code, team_b_name, team_b_code,
        status, is_demo, current_seq, current_cycle, current_innings, next_ball_due_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'live',true,0,1,1,now())`,
      [
        DEMO_MATCH.id,
        DEMO_MATCH.title,
        DEMO_MATCH.format,
        DEMO_MATCH.venue,
        DEMO_MATCH.teamAName,
        DEMO_MATCH.teamACode,
        DEMO_MATCH.teamBName,
        DEMO_MATCH.teamBCode,
      ],
    );

    for (const [teamCode, roster] of [
      [DEMO_MATCH.teamACode, TEAM_A_ROSTER],
      [DEMO_MATCH.teamBCode, TEAM_B_ROSTER],
    ] as const) {
      for (const p of roster) {
        await client.query(
          `INSERT INTO krikbuzz.players (
            match_id, team_code, name, short_name, role, batting_order, is_bowler
          ) VALUES ($1,$2,$3,$4,$5,$6,$7)
          ON CONFLICT (match_id, team_code, name) DO NOTHING`,
          [DEMO_MATCH.id, teamCode, p.name, p.shortName, p.role, p.battingOrder, p.isBowler],
        );
      }
    }

    const batters = await client.query<{ id: string; batting_order: number }>(
      `SELECT id::text, batting_order FROM krikbuzz.players
       WHERE match_id = $1 AND team_code = $2 ORDER BY batting_order`,
      [DEMO_MATCH.id, DEMO_MATCH.teamACode],
    );
    const bowlers = await client.query<{ id: string; batting_order: number }>(
      `SELECT id::text, batting_order FROM krikbuzz.players
       WHERE match_id = $1 AND team_code = $2 AND is_bowler = true ORDER BY batting_order DESC`,
      [DEMO_MATCH.id, DEMO_MATCH.teamBCode],
    );

    const strikerId = batters.rows[0]?.id;
    const nonStrikerId = batters.rows[1]?.id;
    const bowlerId = bowlers.rows[0]?.id;

    if (!strikerId || !nonStrikerId || !bowlerId) {
      throw new Error("Failed to resolve initial demo strikers/bowler.");
    }

    await client.query(
      `INSERT INTO krikbuzz.match_cycles (match_id, cycle_no, status)
       VALUES ($1, 1, 'in_progress') ON CONFLICT DO NOTHING`,
      [DEMO_MATCH.id],
    );

    await client.query(
      `INSERT INTO krikbuzz.innings (
        match_id, cycle_no, innings_no, batting_team_code, bowling_team_code,
        striker_id, non_striker_id, bowler_id, next_batter_order, status
      ) VALUES ($1, 1, 1, $2, $3, $4, $5, $6, 3, 'in_progress')`,
      [DEMO_MATCH.id, DEMO_MATCH.teamACode, DEMO_MATCH.teamBCode, strikerId, nonStrikerId, bowlerId],
    );

    await client.query("COMMIT");
    console.log(`[ok] Seeded match '${DEMO_MATCH.id}' at cycle=1, innings=1, seq=0.`);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((err) => {
  console.error("db:seed failed:", formatConnectionError("postgres", err));
  process.exit(1);
});
