"use client";

import type { BallEvent, MatchSummary } from "@/lib/cricket/types";
import { DeliveryChip } from "./DeliveryChip";
import { ConnectionPill, type ConnectionState } from "./KrikbuzzBrand";

interface ScoreHeaderProps {
  match: MatchSummary;
  recentBalls: BallEvent[];
  connectionState: ConnectionState;
  lastSeq: number;
  animateLatest: boolean;
  latestEventKind: "none" | "four" | "six" | "wicket";
  sticky?: boolean;
}

export function ScoreHeader({
  match,
  recentBalls,
  connectionState,
  lastSeq,
  animateLatest,
  latestEventKind,
  sticky = false,
}: ScoreHeaderProps) {
  const score = match.score;
  const displayBalls = recentBalls.slice(-10);
  const runsNeeded =
    score && score.target !== null ? Math.max(0, score.target - score.runs) : null;
  const ballsRemaining =
    score && score.target !== null ? Math.max(0, 120 - score.legalBalls) : null;

  if (sticky) {
    return (
      <div className="flex items-center justify-between gap-3 px-4 py-2">
        <div className="min-w-0">
          <div className="flex items-baseline gap-2">
            <span className="truncate text-xs font-bold uppercase tracking-wide text-[#3D5266]">
              {score?.battingTeam ?? match.teamACode} vs {score?.bowlingTeam ?? match.teamBCode}
            </span>
            <span
              key={score ? `${score.runs}-${score.wickets}` : "empty"}
              className={`tabular-nums text-lg font-extrabold text-[#142130] ${
                animateLatest ? "kb-animate-digit" : ""
              }`}
            >
              {score ? `${score.runs}/${score.wickets}` : "—/—"}
            </span>
            <span className="tabular-nums text-xs font-medium text-[#586F85]">
              ({score?.overs ?? "0.0"})
            </span>
          </div>
        </div>
        <ConnectionPill state={connectionState} />
      </div>
    );
  }

  return (
    <section
      aria-label="Live Match Score"
      className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#FFFFFF] via-[#F7FCFC] to-[#FFF2EA] p-4 shadow-[0_8px_28px_-14px_rgba(20,33,48,0.18)] ring-1 ring-[#8EA8C3]/35 sm:p-6"
    >
      {/* Subtle single SVG stadium arcs in #8EA8C3 */}
      <svg
        viewBox="0 0 640 240"
        fill="none"
        aria-hidden="true"
        className="pointer-events-none absolute -right-12 -top-8 h-[260px] w-[520px] opacity-35"
      >
        <circle cx="460" cy="120" r="95" stroke="#8EA8C3" strokeWidth="1.2" />
        <circle cx="460" cy="120" r="145" stroke="#8EA8C3" strokeWidth="1" strokeDasharray="4 6" />
        <circle cx="460" cy="120" r="195" stroke="#8EA8C3" strokeWidth="1" />
        <path d="M235 120H640" stroke="#8EA8C3" strokeWidth="0.9" strokeOpacity="0.6" />
      </svg>

      {/* Restrained boundary sweep — only on live events (never replay) */}
      {animateLatest && (latestEventKind === "four" || latestEventKind === "six") && (
        <div
          aria-hidden="true"
          className={`kb-boundary-sweep pointer-events-none absolute inset-y-0 left-0 w-2/3 ${
            latestEventKind === "six"
              ? "bg-gradient-to-r from-transparent via-[#FA9500]/22 to-transparent"
              : "bg-gradient-to-r from-transparent via-[#CDFFF9]/75 to-transparent"
          }`}
        />
      )}

      {/* Top metadata strip */}
      <div className="relative flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-[#3D5266]">
          <span className="rounded-md bg-[#E8EEF4] px-2 py-0.5 font-semibold text-[#23394F]">
            {match.format}
          </span>
          {match.isDemo && (
            <span className="rounded-md bg-[#FFDAC6] px-2 py-0.5 font-semibold text-[#733900]">
              Looping Demo • Cycle {match.currentCycle}
            </span>
          )}
          <span className="hidden sm:inline text-[#586F85]">• {match.venue}</span>
        </div>
        <ConnectionPill state={connectionState} />
      </div>

      {/* Team matchup + primary score */}
      <div className="relative mt-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-sm font-semibold text-[#3D5266]">
            <span className="text-[#142130]">{match.teamAName}</span>
            <span className="mx-1.5 text-[#8EA8C3]">vs</span>
            <span>{match.teamBName}</span>
          </p>

          <div className="mt-1 flex items-baseline gap-2.5">
            <span className="rounded-md bg-[#142130] px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-white">
              {score?.battingTeam ?? match.teamACode}
            </span>
            <h1
              key={score ? `${score.runs}-${score.wickets}` : "init"}
              className={`tabular-nums text-[44px] font-black leading-none tracking-tight text-[#142130] sm:text-[54px] ${
                animateLatest ? "kb-animate-digit" : ""
              }`}
            >
              {score ? `${score.runs}/${score.wickets}` : "0/0"}
            </h1>
            <span className="tabular-nums text-lg font-semibold text-[#3D5266]">
              {score?.overs ?? "0.0"} ov
            </span>
          </div>
        </div>

        {/* Run rate / Target cluster */}
        <div className="flex flex-wrap items-center gap-3 text-sm sm:justify-end">
          <div className="rounded-xl bg-[#CDFFF9]/75 px-3 py-1.5 ring-1 ring-[#085950]/15">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[#085950]">
              CRR
            </span>
            <span className="tabular-nums text-base font-extrabold text-[#142130]">
              {score?.runRate ?? "0.00"}
            </span>
          </div>

          {score?.target !== null && score?.target !== undefined && (
            <div className="rounded-xl bg-[#FFDAC6]/80 px-3 py-1.5 ring-1 ring-[#FA9500]/25">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-[#733900]">
                Target {score.target}
              </span>
              <span className="tabular-nums text-sm font-extrabold text-[#142130]">
                Need {runsNeeded} off {ballsRemaining}
              </span>
            </div>
          )}

          <div className="rounded-xl bg-[#ECF2F6] px-3 py-1.5 ring-1 ring-[#8EA8C3]/35">
            <span className="block text-[10px] font-bold uppercase tracking-wider text-[#3D5266]">
              Seq
            </span>
            <span className="tabular-nums text-sm font-bold text-[#142130]">
              #{lastSeq}
            </span>
          </div>
        </div>
      </div>

      {/* Striker / non-striker / bowler strip */}
      <div className="relative mt-4 grid grid-cols-1 gap-2 border-t border-[#D4BEBE]/55 pt-3 text-xs sm:grid-cols-3">
        <div className="flex items-center justify-between gap-2 sm:justify-start">
          <span className="font-semibold uppercase tracking-wide text-[#586F85]">Striker</span>
          <span className="truncate font-bold text-[#142130]">
            {score?.striker ? `${score.striker} *` : "Waiting for first ball"}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 sm:justify-start">
          <span className="font-semibold uppercase tracking-wide text-[#586F85]">Non-striker</span>
          <span className="truncate font-semibold text-[#3D5266]">
            {score?.nonStriker || "—"}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 sm:justify-start">
          <span className="font-semibold uppercase tracking-wide text-[#586F85]">Bowler</span>
          <span className="truncate font-bold text-[#142130]">
            {score?.bowler || "—"}
          </span>
        </div>
      </div>

      {/* Wicket callout — restrained text reveal */}
      {animateLatest && latestEventKind === "wicket" && (
        <div
          role="alert"
          className="relative mt-3 rounded-lg bg-[#F6E5E5] px-3 py-1.5 text-xs font-bold text-[#9E1F34] ring-1 ring-[#D4BEBE] kb-animate-digit"
        >
          WICKET! Check the commentary below for full dismissal details.
        </div>
      )}

      {/* Recent deliveries strip */}
      <div className="relative mt-4 flex items-center gap-2">
        <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-[#586F85]">
          Recent
        </span>
        <div
          className="flex flex-1 items-center gap-1.5 overflow-x-auto pb-0.5"
          aria-label="Recent deliveries"
        >
          {displayBalls.length === 0 ? (
            <span className="text-xs text-[#586F85]">No deliveries committed yet.</span>
          ) : (
            displayBalls.map((ball, idx) => (
              <DeliveryChip
                key={`${ball.matchId}-${ball.seq}`}
                ball={ball}
                animate={animateLatest && idx === displayBalls.length - 1}
              />
            ))
          )}
        </div>
      </div>

      {/* Polite screen-reader announcement for score changes */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {score
          ? `${score.battingTeam} ${score.runs} for ${score.wickets} after ${score.overs} overs.`
          : "Waiting for live score."}
      </div>
    </section>
  );
}
