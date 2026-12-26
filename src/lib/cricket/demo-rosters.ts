/**
 * Shared rosters for the clearly-labelled looping T20 demo match.
 * Used by `scripts/db-seed.ts` and fresh-cycle rotation inside the worker.
 */

export interface SeedPlayer {
  name: string;
  shortName: string;
  role: "batter" | "bowler" | "allrounder" | "keeper";
  battingOrder: number;
  isBowler: boolean;
}

export const DEMO_MATCH = {
  id: "demo",
  title: "Demo T20 • Mumbai vs Bengaluru",
  format: "T20",
  venue: "Krikbuzz Arena (Simulated Feed)",
  teamAName: "Mumbai Mariners",
  teamACode: "MUM",
  teamBName: "Bengaluru Blaze",
  teamBCode: "BLR",
} as const;

export const TEAM_A_ROSTER: SeedPlayer[] = [
  { name: "R. Deshmukh", shortName: "Deshmukh", role: "batter", battingOrder: 1, isBowler: false },
  { name: "A. Kulkarni", shortName: "Kulkarni", role: "keeper", battingOrder: 2, isBowler: false },
  { name: "S. Iyer-Patel", shortName: "Iyer-Patel", role: "batter", battingOrder: 3, isBowler: false },
  { name: "V. Nair", shortName: "Nair", role: "allrounder", battingOrder: 4, isBowler: true },
  { name: "K. Shetty", shortName: "Shetty", role: "batter", battingOrder: 5, isBowler: false },
  { name: "D. Sawant", shortName: "Sawant", role: "allrounder", battingOrder: 6, isBowler: true },
  { name: "P. Chawla", shortName: "Chawla", role: "bowler", battingOrder: 7, isBowler: true },
  { name: "T. Varma", shortName: "Varma", role: "bowler", battingOrder: 8, isBowler: true },
  { name: "N. Joshi", shortName: "Joshi", role: "bowler", battingOrder: 9, isBowler: true },
  { name: "H. Rawat", shortName: "Rawat", role: "bowler", battingOrder: 10, isBowler: true },
  { name: "M. Pathan", shortName: "Pathan", role: "bowler", battingOrder: 11, isBowler: true },
];

export const TEAM_B_ROSTER: SeedPlayer[] = [
  { name: "K. Gowda", shortName: "Gowda", role: "batter", battingOrder: 1, isBowler: false },
  { name: "D. Hegde", shortName: "Hegde", role: "batter", battingOrder: 2, isBowler: false },
  { name: "R. Subramanian", shortName: "Subramanian", role: "batter", battingOrder: 3, isBowler: false },
  { name: "A. Menon", shortName: "Menon", role: "keeper", battingOrder: 4, isBowler: false },
  { name: "S. Reddy", shortName: "Reddy", role: "allrounder", battingOrder: 5, isBowler: true },
  { name: "J. D'Souza", shortName: "D'Souza", role: "allrounder", battingOrder: 6, isBowler: true },
  { name: "Y. Rao", shortName: "Rao", role: "bowler", battingOrder: 7, isBowler: true },
  { name: "B. Prasad", shortName: "Prasad", role: "bowler", battingOrder: 8, isBowler: true },
  { name: "C. Venkatesh", shortName: "Venkatesh", role: "bowler", battingOrder: 9, isBowler: true },
  { name: "L. Murthy", shortName: "Murthy", role: "bowler", battingOrder: 10, isBowler: true },
  { name: "G. Bhat", shortName: "Bhat", role: "bowler", battingOrder: 11, isBowler: true },
];
