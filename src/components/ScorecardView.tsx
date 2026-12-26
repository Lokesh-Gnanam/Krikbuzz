"use client";

import type { BattingStatRow, BowlingStatRow } from "@/lib/cricket/types";

interface ScorecardViewProps {
  battingTeam: string;
  bowlingTeam: string;
  batting: BattingStatRow[];
  bowling: BowlingStatRow[];
}

export function ScorecardView({
  battingTeam,
  bowlingTeam,
  batting,
  bowling,
}: ScorecardViewProps) {
  return (
    <div className="space-y-4">
      {/* Batting table */}
      <section className="overflow-hidden rounded-2xl bg-[#FFFFFF] ring-1 ring-[#8EA8C3]/35">
        <header className="flex items-center justify-between border-b border-[#D4BEBE]/50 bg-[#ECF2F6]/65 px-4 py-2.5">
          <h2 className="text-sm font-bold text-[#142130]">{battingTeam} Batting</h2>
          <span className="text-[11px] font-medium text-[#586F85]">Live innings figures</span>
        </header>

        {batting.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-[#586F85]">
            Batting figures will appear as soon as the first delivery is committed.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[340px] text-left text-xs">
              <thead className="border-b border-[#ECF2F6] text-[10px] font-bold uppercase tracking-wider text-[#586F85]">
                <tr>
                  <th className="px-4 py-2">Batter</th>
                  <th className="px-2 py-2 text-right">R</th>
                  <th className="px-2 py-2 text-right">B</th>
                  <th className="px-2 py-2 text-right">4s</th>
                  <th className="px-2 py-2 text-right">6s</th>
                  <th className="px-4 py-2 text-right">SR</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECF2F6]">
                {batting.map((row) => (
                  <tr
                    key={row.name}
                    className={row.onStrike ? "bg-[#CDFFF9]/35" : "bg-white"}
                  >
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-[#142130]">
                        {row.name}
                        {row.onStrike && (
                          <span className="ml-1 text-[#FA9500]" aria-label="On strike">
                            *
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#586F85]">
                        {row.isOut ? row.dismissal ?? "out" : row.atCrease ? "batting" : "not out"}
                      </div>
                    </td>
                    <td className="tabular-nums px-2 py-2.5 text-right font-bold text-[#142130]">
                      {row.runs}
                    </td>
                    <td className="tabular-nums px-2 py-2.5 text-right text-[#3D5266]">
                      {row.balls}
                    </td>
                    <td className="tabular-nums px-2 py-2.5 text-right text-[#3D5266]">
                      {row.fours}
                    </td>
                    <td className="tabular-nums px-2 py-2.5 text-right text-[#3D5266]">
                      {row.sixes}
                    </td>
                    <td className="tabular-nums px-4 py-2.5 text-right text-[#3D5266]">
                      {row.strikeRate}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Bowling table */}
      <section className="overflow-hidden rounded-2xl bg-[#FFFFFF] ring-1 ring-[#8EA8C3]/35">
        <header className="flex items-center justify-between border-b border-[#D4BEBE]/50 bg-[#ECF2F6]/65 px-4 py-2.5">
          <h2 className="text-sm font-bold text-[#142130]">{bowlingTeam} Bowling</h2>
          <span className="text-[11px] font-medium text-[#586F85]">Includes extras</span>
        </header>

        {bowling.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-[#586F85]">
            Bowling figures will appear after the first delivery.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[340px] text-left text-xs">
              <thead className="border-b border-[#ECF2F6] text-[10px] font-bold uppercase tracking-wider text-[#586F85]">
                <tr>
                  <th className="px-4 py-2">Bowler</th>
                  <th className="px-2 py-2 text-right">O</th>
                  <th className="px-2 py-2 text-right">R</th>
                  <th className="px-2 py-2 text-right">W</th>
                  <th className="px-2 py-2 text-right">Wd/Nb</th>
                  <th className="px-4 py-2 text-right">Econ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#ECF2F6]">
                {bowling.map((row) => (
                  <tr
                    key={row.name}
                    className={row.isCurrent ? "bg-[#FFDAC6]/35" : "bg-white"}
                  >
                    <td className="px-4 py-2.5 font-semibold text-[#142130]">
                      {row.name}
                      {row.isCurrent && (
                        <span className="ml-1.5 rounded bg-[#FFDAC6] px-1 py-0.5 text-[10px] font-bold text-[#733900]">
                          Bowling
                        </span>
                      )}
                    </td>
                    <td className="tabular-nums px-2 py-2.5 text-right text-[#3D5266]">
                      {row.overs}
                    </td>
                    <td className="tabular-nums px-2 py-2.5 text-right text-[#3D5266]">
                      {row.runs}
                    </td>
                    <td className="tabular-nums px-2 py-2.5 text-right font-bold text-[#9E1F34]">
                      {row.wickets}
                    </td>
                    <td className="tabular-nums px-2 py-2.5 text-right text-[#586F85]">
                      {row.wides}/{row.noballs}
                    </td>
                    <td className="tabular-nums px-4 py-2.5 text-right text-[#3D5266]">
                      {row.economy}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
