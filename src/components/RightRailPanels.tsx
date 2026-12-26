"use client";

import { useEffect, useRef, useState } from "react";
import { MessageSquare, Send, Sparkles, Target, Trophy } from "lucide-react";
import type {
  ChatEvent,
  LeaderboardEntry,
  PredictionBucket,
  PredictionRecord,
} from "@/lib/cricket/types";
import type { ClientUser } from "./AuthDialog";
import { LocalTime } from "./LocalTime";

interface PredictPanelProps {
  matchId: string;
  token: string | null;
  user: ClientUser | null;
  eligible: { cycle: number; innings: 1 | 2; nextOver: number | null; lockedCurrentOver: number } | null;
  predictions: PredictionRecord[];
  leaderboard: LeaderboardEntry[];
  draftBucket: PredictionBucket | null;
  onDraftBucketChange: (bucket: PredictionBucket | null) => void;
  onRequireAuth: (reason: string, returnEl?: HTMLElement | null) => void;
  onPredictionCreated: () => void;
}

export function PredictAndLeaderboardPanel({
  matchId,
  token,
  user,
  eligible,
  predictions,
  leaderboard,
  draftBucket,
  onDraftBucketChange,
  onRequireAuth,
  onPredictionCreated,
}: PredictPanelProps) {
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const handleSelect = async (bucket: PredictionBucket, btnEl: HTMLButtonElement | null) => {
    onDraftBucketChange(bucket);
    setFeedback(null);

    if (!user || !token) {
      onRequireAuth("Sign in to lock in your over prediction (your pick is saved).", btnEl);
      return;
    }

    if (!eligible || eligible.nextOver === null) {
      setFeedback({ kind: "err", text: "No open over right now. Wait for next innings." });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/predictions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          innings: eligible.innings,
          over: eligible.nextOver,
          bucket,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFeedback({ kind: "err", text: data.error ?? "Unable to save prediction." });
        if (res.status === 409) {
          // Refresh eligible over immediately when an over locks or was already submitted.
          onDraftBucketChange(null);
          onPredictionCreated();
        }
        return;
      }
      onDraftBucketChange(null);
      setFeedback({
        kind: "ok",
        text: `Locked ${bucket} runs for Innings ${eligible.innings}, Over ${eligible.nextOver}!`,
      });
      onPredictionCreated();
    } catch {
      setFeedback({ kind: "err", text: "Network error. Please retry." });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl bg-[#FFFFFF] p-4 ring-1 ring-[#8EA8C3]/35">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-[#FFDAC6] text-[#733900]">
            <Target className="h-4 w-4" aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-sm font-bold text-[#142130]">Predict Next Over</h2>
            <p className="text-[11px] text-[#586F85]">
              {eligible?.nextOver
                ? `Open: Innings ${eligible.innings} • Over ${eligible.nextOver} (locks on first ball incl. Wd/Nb)`
                : "Waiting for next eligible over"}
            </p>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2" role="group" aria-label="Prediction run buckets">
          {(["0-5", "6-10", "11+"] as const).map((bucket) => {
            const selected = draftBucket === bucket;
            return (
              <button
                key={bucket}
                type="button"
                disabled={submitting || !eligible?.nextOver}
                onClick={(e) => void handleSelect(bucket, e.currentTarget)}
                className={`tabular-nums min-h-[44px] rounded-xl px-2 text-sm font-extrabold transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                  selected
                    ? "bg-[#FA9500] text-[#142130] ring-2 ring-[#142130]"
                    : "bg-[#ECF2F6] text-[#142130] ring-1 ring-[#8EA8C3]/45 hover:bg-[#FFDAC6]"
                }`}
              >
                {bucket}
              </button>
            );
          })}
        </div>

        <p className="mt-2 text-[11px] text-[#586F85]">
          10 pts exact • 3 pts adjacent • 0 otherwise (includes extras).
        </p>

        {feedback && (
          <p
            role="status"
            className={`mt-2.5 rounded-xl px-3 py-2 text-xs font-semibold ${
              feedback.kind === "ok"
                ? "bg-[#CDFFF9] text-[#085950]"
                : "bg-[#F6E5E5] text-[#9E1F34]"
            }`}
          >
            {feedback.text}
          </p>
        )}

        {predictions.length > 0 && (
          <div className="mt-3 space-y-1.5 border-t border-[#ECF2F6] pt-3">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#586F85]">
              Your recent picks
            </p>
            {predictions.slice(0, 4).map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-lg bg-[#F3F8F9] px-2.5 py-1.5 text-xs"
              >
                <span className="tabular-nums font-semibold text-[#142130]">
                  Inn {p.innings} Ov {p.over} • {p.bucket}
                </span>
                {p.scoredAt ? (
                  <span
                    className={`tabular-nums rounded px-1.5 py-0.5 text-[10px] font-bold ${
                      p.points === 10
                        ? "bg-[#CDFFF9] text-[#085950]"
                        : p.points === 3
                          ? "bg-[#FFDAC6] text-[#733900]"
                          : "bg-[#EFE5E5] text-[#5E2F36]"
                    }`}
                  >
                    {p.actualRuns}r • +{p.points} pts
                  </span>
                ) : (
                  <span className="rounded bg-[#E8EEF4] px-1.5 py-0.5 text-[10px] font-bold text-[#3D5266]">
                    Locked
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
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

        {leaderboard.length === 0 ? (
          <p className="mt-3 rounded-xl bg-[#F3F8F9] px-3 py-4 text-center text-xs text-[#586F85]">
            No settled predictions yet. Lock a pick above to appear on the board!
          </p>
        ) : (
          <ol className="mt-3 divide-y divide-[#ECF2F6]">
            {leaderboard.slice(0, 8).map((row) => (
              <li
                key={row.userId}
                className="flex items-center justify-between gap-2 py-2 text-xs"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <span className="tabular-nums inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#ECF2F6] text-[11px] font-extrabold text-[#142130]">
                    {row.rank}
                  </span>
                  <span className="truncate font-semibold text-[#142130]">{row.userName}</span>
                </div>
                <span className="tabular-nums shrink-0 font-extrabold text-[#085950]">
                  {row.totalPoints} pts
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

interface ChatPanelProps {
  matchId: string;
  token: string | null;
  user: ClientUser | null;
  messages: ChatEvent[];
  draft: string;
  onDraftChange: (val: string) => void;
  onRequireAuth: (reason: string, returnEl?: HTMLElement | null) => void;
  onMessagePosted: (msg: ChatEvent) => void;
}

export function ChatPanel({
  matchId,
  token,
  user,
  messages,
  draft,
  onDraftChange,
  onRequireAuth,
  onMessagePosted,
}: ChatPanelProps) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const stickBottomRef = useRef(true);

  useEffect(() => {
    const el = listRef.current;
    if (el && stickBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length]);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    const trimmed = draft.trim();
    if (!trimmed) return;

    if (!user || !token) {
      onRequireAuth("Sign in to join fan chat (your draft message is preserved).");
      return;
    }

    setSending(true);
    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/chat`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ text: trimmed }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        message?: ChatEvent;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "Message could not be sent.");
        return;
      }
      if (data.message) {
        onMessagePosted(data.message);
      }
      onDraftChange("");
    } catch {
      setError("Network error. Please retry.");
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="overflow-hidden rounded-2xl bg-[#FFFFFF] ring-1 ring-[#8EA8C3]/35">
      <header className="flex items-center gap-2 border-b border-[#ECF2F6] bg-[#ECF2F6]/55 px-4 py-2.5">
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#E8EEF4] text-[#23394F]">
          <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        <div>
          <h2 className="text-sm font-bold text-[#142130]">Fan Chat</h2>
          <p className="text-[10px] text-[#586F85]">AI-moderated • 5 msgs / 10s limit</p>
        </div>
      </header>

      <div
        ref={listRef}
        onScroll={() => {
          const el = listRef.current;
          if (!el) return;
          stickBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
        className="max-h-[240px] space-y-2 overflow-y-auto px-4 py-3"
      >
        {messages.length === 0 ? (
          <p className="py-4 text-center text-xs text-[#586F85]">No messages yet. Say hello!</p>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="rounded-xl bg-[#F3F8F9] px-3 py-2 text-xs">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-bold text-[#142130]">{m.userName}</span>
                <LocalTime
                  iso={m.timestamp}
                  className="tabular-nums text-[10px] text-[#586F85]"
                />
              </div>
              <p className="mt-0.5 break-words text-[#3D5266]">{m.text}</p>
            </div>
          ))
        )}
      </div>

      <form onSubmit={handleSubmit} className="border-t border-[#ECF2F6] p-3">
        {error && (
          <p
            role="alert"
            className="mb-2 rounded-lg bg-[#F6E5E5] px-2.5 py-1.5 text-[11px] font-medium text-[#9E1F34]"
          >
            {error}
          </p>
        )}
        <div className="flex items-center gap-2">
          <input
            type="text"
            maxLength={500}
            value={draft}
            onChange={(e) => onDraftChange(e.target.value)}
            placeholder={user ? "Share your take..." : "Sign in to chat..."}
            aria-label="Chat message"
            className="min-h-[44px] flex-1 rounded-xl border border-[#8EA8C3]/55 bg-[#F9FCFC] px-3 text-xs text-[#142130]"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim()}
            aria-label="Send message"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[#FA9500] text-[#142130] hover:bg-[#E58800] disabled:opacity-50"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </form>
    </section>
  );
}

export function AskPanel({ matchId }: { matchId: string }) {
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [meta, setMeta] = useState<{ intent: string; innings: number; coveredSeq: number } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  const handleAsk = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = question.trim();
    if (q.length < 2) return;
    setLoading(true);
    setError(null);
    setAnswer(null);
    setMeta(null);

    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/ask`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        answer?: string;
        meta?: { intent: string; innings: number; coveredSeq: number };
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "Could not answer that question.");
        return;
      }
      setAnswer(data.answer ?? null);
      setMeta(data.meta ?? null);
    } catch {
      setError("Network error. Please retry.");
    } finally {
      setLoading(false);
    }
  };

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

      <form onSubmit={handleAsk} className="mt-3 space-y-2">
        <input
          type="text"
          maxLength={300}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Who is top scorer? What's the run rate?"
          aria-label="Ask a question about the live match"
          className="min-h-[44px] w-full rounded-xl border border-[#8EA8C3]/55 bg-[#F9FCFC] px-3 text-xs text-[#142130]"
        />
        <button
          type="submit"
          disabled={loading || question.trim().length < 2}
          className="min-h-[40px] w-full rounded-xl bg-[#142130] px-3 text-xs font-bold text-white transition-colors hover:bg-[#1E3147] disabled:opacity-50"
        >
          {loading ? "Checking live scoreboard..." : "Ask the Match"}
        </button>
      </form>

      {error && (
        <p
          role="alert"
          className="mt-2.5 rounded-xl bg-[#F6E5E5] px-3 py-2 text-xs font-medium text-[#9E1F34]"
        >
          {error}
        </p>
      )}

      {answer && (
        <div className="mt-3 rounded-xl bg-[#FFF2EA] p-3 text-xs leading-relaxed text-[#4D2A05] ring-1 ring-[#FFDAC6]">
          <p>{answer}</p>
          {meta && (
            <p className="mt-1.5 text-[10px] font-bold uppercase tracking-wider text-[#733900]">
              Intent: {meta.intent} • Innings {meta.innings} • Seq #{meta.coveredSeq}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
