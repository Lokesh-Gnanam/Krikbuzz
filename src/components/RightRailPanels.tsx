"use client";

import { MessageSquare, Sparkles, Target, Trophy } from "lucide-react";

export function PredictAndLeaderboardPanel({ nextOver }: { nextOver: number }) {
  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-[#FFFFFF] p-4 ring-1 ring-[#8EA8C3]/35">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#FFDAC6] text-[#733900]">
              <Target className="h-4 w-4" aria-hidden="true" />
            </span>
            <div>
              <h2 className="text-sm font-bold text-[#142130]">Predict Next Over</h2>
              <p className="text-[11px] text-[#586F85]">
                Target: Over {nextOver + 1} (locks on first ball, incl. Wd/Nb)
              </p>
            </div>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2" role="group" aria-label="Prediction run buckets">
          {(["0-5", "6-10", "11+"] as const).map((bucket) => (
            <button
              key={bucket}
              type="button"
              disabled
              className="tabular-nums min-h-[44px] rounded-xl bg-[#ECF2F6] px-2 text-sm font-bold text-[#3D5266] ring-1 ring-[#8EA8C3]/40 disabled:cursor-not-allowed disabled:opacity-75"
            >
              {bucket}
            </button>
          ))}
        </div>

        <p className="mt-3 rounded-xl bg-[#ECF2F6]/70 px-3 py-2 text-[11px] text-[#3D5266]">
          Phase 2 endpoint (`POST /api/matches/:id/predictions`) unlocks live scoring: 10 pts exact, 3 pts adjacent, 0 otherwise.
        </p>
      </section>

      <section className="rounded-2xl bg-[#FFFFFF] p-4 ring-1 ring-[#8EA8C3]/35">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#CDFFF9] text-[#085950]">
            <Trophy className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-[#142130]">Leaderboard</h2>
            <p className="text-[11px] text-[#586F85]">Derived from settled PostgreSQL predictions</p>
          </div>
        </div>
        <p className="mt-3 rounded-xl bg-[#F3F8F9] px-3 py-4 text-center text-xs text-[#586F85]">
          No settled predictions yet. Rankings appear automatically as overs finish in Phase 2.
        </p>
      </section>
    </div>
  );
}

export function ChatPanel() {
  return (
    <section className="rounded-2xl bg-[#FFFFFF] p-4 ring-1 ring-[#8EA8C3]/35">
      <div className="flex items-center gap-2">
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#E8EEF4] text-[#23394F]">
          <MessageSquare className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-sm font-bold text-[#142130]">Fan Chat</h2>
          <p className="text-[11px] text-[#586F85]">Moderated • 5 msgs / 10s rolling limit</p>
        </div>
      </div>
      <p className="mt-3 rounded-xl bg-[#F3F8F9] px-3 py-4 text-center text-xs text-[#586F85]">
        Chat authentication and LLM moderation (`POST /api/matches/:id/chat`) are scheduled in Phase 2.
      </p>
    </section>
  );
}

export function AskPanel() {
  return (
    <section className="rounded-2xl bg-[#FFFFFF] p-4 ring-1 ring-[#8EA8C3]/35">
      <div className="flex items-center gap-2">
        <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#FA9500]/20 text-[#8F5200]">
          <Sparkles className="h-4 w-4" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-sm font-bold text-[#142130]">Ask Krikbuzz</h2>
          <p className="text-[11px] text-[#586F85]">Grounded SQL facts • zero invented numbers</p>
        </div>
      </div>
      <p className="mt-3 rounded-xl bg-[#FFF2EA] px-3 py-3 text-xs text-[#5B3208] ring-1 ring-[#FFDAC6]">
        Intent-classified Q&amp;A (`POST /api/matches/:id/ask`) arrives in Phase 2 once your LLM env keys are configured.
      </p>
    </section>
  );
}
