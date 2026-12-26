import { MatchCentreClient } from "@/components/MatchCentreClient";
import { getRuntimePool, isDatabaseConfigured } from "@/lib/db";
import { getMatchSnapshot } from "@/lib/queries/matches";
import type { MatchSnapshot } from "@/lib/cricket/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export default async function HomePage() {
  let initialSnapshot: MatchSnapshot | null = null;
  let dbError: string | null = null;

  if (!isDatabaseConfigured()) {
    dbError = "DATABASE_URL is not configured yet.";
  } else {
    try {
      initialSnapshot = await getMatchSnapshot(getRuntimePool(), "demo", 24);
      if (!initialSnapshot) {
        dbError = "Match 'demo' not found. Run npm run db:migrate and npm run db:seed.";
      }
    } catch (err) {
      dbError = err instanceof Error ? err.message : "Failed to connect to PostgreSQL.";
    }
  }

  return <MatchCentreClient initialSnapshot={initialSnapshot} dbError={dbError} />;
}
