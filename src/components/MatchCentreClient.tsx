"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  BarChart3,
  LogOut,
  MessageSquare,
  Radio,
  RefreshCw,
  Sparkles,
  Target,
  User,
} from "lucide-react";
import type {
  BallEvent,
  ChatEvent,
  CommentaryEvent,
  LeaderboardEntry,
  LeaderboardEvent,
  MatchSnapshot,
  PredictionBucket,
  PredictionRecord,
} from "@/lib/cricket/types";
import { AuthDialog, type ClientUser } from "./AuthDialog";
import { KrikbuzzLogo, type ConnectionState } from "./KrikbuzzBrand";
import { LocalTime } from "./LocalTime";
import { ScoreHeader } from "./ScoreHeader";
import { DeliveryChip } from "./DeliveryChip";
import { ScorecardView } from "./ScorecardView";
import {
  AskPanel,
  ChatPanel,
  PredictAndLeaderboardPanel,
} from "./RightRailPanels";

type MobileTab = "live" | "scorecard" | "predict" | "chat" | "ask";

const MAX_RENDERED_BALLS = 80;
const AUTH_TOKEN_KEY = "krikbuzz_jwt";

interface MatchCentreClientProps {
  initialSnapshot: MatchSnapshot | null;
  dbError: string | null;
}

export function MatchCentreClient({
  initialSnapshot,
  dbError,
}: MatchCentreClientProps) {
  const [snapshot, setSnapshot] = useState<MatchSnapshot | null>(initialSnapshot);
  const [balls, setBalls] = useState<BallEvent[]>(initialSnapshot?.recentBalls ?? []);
  const [lastSeq, setLastSeq] = useState<number>(initialSnapshot?.lastSeq ?? 0);
  const [connectionState, setConnectionState] = useState<ConnectionState>(
    initialSnapshot ? "catching-up" : "setup-needed",
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(dbError);
  const [activeTab, setActiveTab] = useState<MobileTab>("live");
  const [showSticky, setShowSticky] = useState(false);
  const [animateLatest, setAnimateLatest] = useState(false);
  const [latestEventKind, setLatestEventKind] = useState<"none" | "four" | "six" | "wicket">("none");
  const [showJumpLatest, setShowJumpLatest] = useState(false);

  // Auth & live social state (drafts preserved across login prompts).
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<ClientUser | null>(null);
  const [authDialogOpen, setAuthDialogOpen] = useState(false);
  const [authReason, setAuthReason] = useState<string | undefined>(undefined);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatEvent[]>([]);
  const [predictions, setPredictions] = useState<PredictionRecord[]>([]);
  const [eligibleOver, setEligibleOver] = useState<{
    cycle: number;
    innings: 1 | 2;
    nextOver: number | null;
    lockedCurrentOver: number;
  } | null>(null);
  const [draftBucket, setDraftBucket] = useState<PredictionBucket | null>(null);
  const [chatDraft, setChatDraft] = useState("");

  const cursorRef = useRef<number>(initialSnapshot?.lastSeq ?? 0);
  const seenSeqsRef = useRef<Set<number>>(
    new Set((initialSnapshot?.recentBalls ?? []).map((b) => b.seq)),
  );
  const seenChatIdsRef = useRef<Set<number>>(new Set());
  const heroRef = useRef<HTMLDivElement | null>(null);
  const feedRef = useRef<HTMLDivElement | null>(null);
  const retryAttemptRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const hasSnapshot = snapshot !== null;
  const matchId = snapshot?.match.id ?? "demo";

  // Restore saved session if still valid server-side.
  useEffect(() => {
    const saved = window.localStorage.getItem(AUTH_TOKEN_KEY);
    if (!saved) return;
    void (async () => {
      try {
        const res = await fetch("/api/auth/me", {
          headers: { Authorization: `Bearer ${saved}` },
          cache: "no-store",
        });
        if (!res.ok) {
          window.localStorage.removeItem(AUTH_TOKEN_KEY);
          return;
        }
        const data = (await res.json()) as { user: ClientUser };
        setToken(saved);
        setUser(data.user);
      } catch {
        // Ignore transient offline check.
      }
    })();
  }, []);

  const refreshSnapshot = useCallback(async (targetId: string) => {
    try {
      const res = await fetch(`/api/matches/${encodeURIComponent(targetId)}/snapshot`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setErrorMsg(body.error ?? "Database unavailable. Verify DATABASE_URL and migrations.");
        setConnectionState("setup-needed");
        return false;
      }
      const fresh = (await res.json()) as MatchSnapshot;
      // Reject stale snapshots so an older HTTP response never rolls live UI state backward.
      if (fresh.lastSeq < cursorRef.current) {
        return true;
      }
      setSnapshot(fresh);
      setErrorMsg(null);
      if (fresh.recentBalls.length > 0 && seenSeqsRef.current.size === 0) {
        const bounded = fresh.recentBalls
          .filter((b) => b.seq <= fresh.lastSeq)
          .sort((a, b) => a.seq - b.seq);
        for (const b of bounded) {
          seenSeqsRef.current.add(b.seq);
        }
        setBalls(bounded);
        cursorRef.current = fresh.lastSeq;
        setLastSeq(fresh.lastSeq);
      }
      return true;
    } catch {
      setConnectionState("offline");
      return false;
    }
  }, []);

  const refreshSocial = useCallback(
    async (targetId: string, activeToken: string | null) => {
      try {
        const [lbRes, chatRes, predRes] = await Promise.all([
          fetch(`/api/matches/${encodeURIComponent(targetId)}/leaderboard`, { cache: "no-store" }),
          fetch(`/api/matches/${encodeURIComponent(targetId)}/chat`, { cache: "no-store" }),
          fetch(`/api/matches/${encodeURIComponent(targetId)}/predictions`, {
            cache: "no-store",
            headers: activeToken ? { Authorization: `Bearer ${activeToken}` } : undefined,
          }),
        ]);

        if (lbRes.ok) {
          const data = (await lbRes.json()) as { leaderboard: LeaderboardEntry[] };
          setLeaderboard(data.leaderboard);
        }
        if (chatRes.ok) {
          const data = (await chatRes.json()) as { messages: ChatEvent[] };
          seenChatIdsRef.current = new Set(data.messages.map((m) => m.id));
          setChatMessages(data.messages);
        }
        if (predRes.ok) {
          const data = (await predRes.json()) as {
            eligible: typeof eligibleOver;
            predictions: PredictionRecord[];
          };
          setEligibleOver(data.eligible);
          setPredictions(data.predictions);
        }
      } catch {
        // Keep existing UI state during transient errors.
      }
    },
    [],
  );

  useEffect(() => {
    if (!hasSnapshot) return;
    void refreshSocial(matchId, token);
  }, [hasSnapshot, matchId, token, refreshSocial]);

  const appendChatMessage = useCallback((msg: ChatEvent) => {
    if (seenChatIdsRef.current.has(msg.id)) return;
    seenChatIdsRef.current.add(msg.id);
    setChatMessages((prev) => [...prev.slice(-60), msg]);
  }, []);

  const applyBallEvent = useCallback(
    (ball: BallEvent, isReplayBurst: boolean) => {
      if (seenSeqsRef.current.has(ball.seq)) return;

      if (cursorRef.current > 0 && ball.seq > cursorRef.current + 1) {
        // Use valid browser custom close code 4001 on detected sequence gap.
        wsRef.current?.close(4001, "Client detected gap; replaying");
        return;
      }

      seenSeqsRef.current.add(ball.seq);
      cursorRef.current = Math.max(cursorRef.current, ball.seq);
      setLastSeq(cursorRef.current);

      setBalls((prev) => {
        const next = [...prev, ball].sort((a, b) => a.seq - b.seq);
        return next.length > MAX_RENDERED_BALLS ? next.slice(-MAX_RENDERED_BALLS) : next;
      });

      setSnapshot((prev) =>
        prev
          ? {
              ...prev,
              lastSeq: Math.max(prev.lastSeq, ball.seq),
              match: {
                ...prev.match,
                currentSeq: Math.max(prev.match.currentSeq, ball.seq),
                currentCycle: ball.cycle,
                currentInnings: ball.innings,
                score: ball.score,
                updatedAt: ball.timestamp,
              },
            }
          : prev,
      );

      // Keep eligible prediction over synchronized when the first ball of a new over lands.
      setEligibleOver((prev) => {
        const currentOver = ball.over + 1;
        if (!prev || prev.cycle !== ball.cycle || prev.innings !== ball.innings) {
          return {
            cycle: ball.cycle,
            innings: ball.innings,
            nextOver: currentOver + 1 <= 20 ? currentOver + 1 : null,
            lockedCurrentOver: currentOver,
          };
        }
        if (currentOver >= (prev.nextOver ?? 0)) {
          return {
            ...prev,
            lockedCurrentOver: currentOver,
            nextOver: currentOver + 1 <= 20 ? currentOver + 1 : null,
          };
        }
        return prev;
      });

      if (!isReplayBurst && !document.hidden) {
        setAnimateLatest(true);
        if (ball.isWicket) {
          setLatestEventKind("wicket");
        } else if (ball.runs === 6 && ball.isLegal) {
          setLatestEventKind("six");
        } else if (ball.runs === 4 && ball.isLegal) {
          setLatestEventKind("four");
        } else {
          setLatestEventKind("none");
        }
      } else {
        setAnimateLatest(false);
      }
    },
    [],
  );

  const applyCommentaryEvent = useCallback((event: CommentaryEvent) => {
    setBalls((prev) =>
      prev.map((ball) =>
        ball.seq === event.seq
          ? { ...ball, commentary: event.commentary, commentaryStatus: event.status }
          : ball,
      ),
    );
  }, []);

  // Single native WebSocket per tab with exponential backoff + jitter reconnect.
  useEffect(() => {
    if (!hasSnapshot) return;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const protocol = window.location.protocol === "https:" ? "wss" : "ws";
      const wsUrl = `${protocol}://${window.location.host}/ws?matchId=${encodeURIComponent(matchId)}&since=${cursorRef.current}`;

      setConnectionState(retryAttemptRef.current > 0 ? "catching-up" : "live");

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;
      const connectedAt = Date.now();

      ws.addEventListener("open", () => {
        if (disposed) return;
        retryAttemptRef.current = 0;
        setConnectionState("live");
      });

      ws.addEventListener("message", (msgEvent) => {
        if (disposed || typeof msgEvent.data !== "string") return;
        try {
          const parsed = JSON.parse(msgEvent.data) as
            | BallEvent
            | CommentaryEvent
            | ChatEvent
            | LeaderboardEvent;
          if (parsed.type === "ball") {
            const isReplayBurst = Date.now() - connectedAt < 450;
            applyBallEvent(parsed, isReplayBurst);
          } else if (parsed.type === "commentary") {
            applyCommentaryEvent(parsed);
          } else if (parsed.type === "chat") {
            appendChatMessage(parsed);
          } else if (parsed.type === "leaderboard") {
            setLeaderboard(parsed.leaderboard);
          }
        } catch {
          // Ignore malformed frames safely.
        }
      });

      ws.addEventListener("close", () => {
        if (disposed) return;
        wsRef.current = null;
        setConnectionState("catching-up");
        const attempt = Math.min(retryAttemptRef.current, 6);
        retryAttemptRef.current += 1;
        const baseDelay = Math.min(500 * 2 ** attempt, 12_000);
        const jitter = Math.floor(Math.random() * 400);
        reconnectTimerRef.current = window.setTimeout(() => {
          void refreshSnapshot(matchId);
          void refreshSocial(matchId, window.localStorage.getItem(AUTH_TOKEN_KEY));
          connect();
        }, baseDelay + jitter);
      });

      ws.addEventListener("error", () => {
        if (disposed) return;
        setConnectionState("offline");
      });
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      wsRef.current?.close(1000, "Tab unmounted");
      wsRef.current = null;
    };
  }, [
    hasSnapshot,
    matchId,
    applyBallEvent,
    applyCommentaryEvent,
    appendChatMessage,
    refreshSnapshot,
    refreshSocial,
  ]);

  // Refresh batting/bowling tables when user opens Scorecard tab.
  useEffect(() => {
    if (activeTab === "scorecard" && hasSnapshot) {
      void refreshSnapshot(matchId);
    }
  }, [activeTab, hasSnapshot, matchId, refreshSnapshot]);

  // Compact sticky score bar when hero scrolls out of view.
  useEffect(() => {
    const el = heroRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setShowSticky(Boolean(entry && !entry.isIntersecting));
      },
      { threshold: 0.1 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [snapshot]);

  const orderedFeed = useMemo(() => [...balls].reverse(), [balls]);

  const openAuth = (reason?: string, returnEl?: HTMLElement | null) => {
    returnFocusRef.current = returnEl ?? (document.activeElement as HTMLElement | null);
    setAuthReason(reason);
    setAuthDialogOpen(true);
  };

  const closeAuth = () => {
    setAuthDialogOpen(false);
    window.setTimeout(() => returnFocusRef.current?.focus(), 40);
  };

  const handleAuthenticated = (newToken: string, newUser: ClientUser) => {
    window.localStorage.setItem(AUTH_TOKEN_KEY, newToken);
    setToken(newToken);
    setUser(newUser);
    closeAuth();
    void refreshSocial(matchId, newToken);
  };

  const handleSignOut = () => {
    window.localStorage.removeItem(AUTH_TOKEN_KEY);
    setToken(null);
    setUser(null);
    setPredictions([]);
  };

  return (
    <div className="min-h-dvh bg-[#F3F8F9] pb-24 lg:pb-10">
      <header className="sticky top-0 z-30 border-b border-[#8EA8C3]/30 bg-[#FFFFFF]/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-[1240px] items-center justify-between gap-2 px-4">
          <KrikbuzzLogo />
          <div className="flex items-center gap-2">
            {user ? (
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#CDFFF9] px-3 text-xs font-bold text-[#085950] ring-1 ring-[#085950]/20 hover:bg-[#B8F5ED]"
              >
                <span className="max-w-[96px] truncate">{user.name}</span>
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : (
              <button
                type="button"
                onClick={(e) => openAuth(undefined, e.currentTarget)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#FA9500] px-3 text-xs font-bold text-[#142130] hover:bg-[#E58800]"
              >
                <User className="h-3.5 w-3.5" aria-hidden="true" />
                Sign in
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void refreshSnapshot(matchId);
                void refreshSocial(matchId, token);
              }}
              aria-label="Refresh match data"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full bg-[#ECF2F6] px-2.5 text-xs font-semibold text-[#142130] ring-1 ring-[#8EA8C3]/40 transition-colors hover:bg-[#E1EBF2]"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        {showSticky && snapshot && (
          <div className="border-t border-[#D4BEBE]/50 bg-[#FFFFFF]">
            <div className="mx-auto max-w-[1240px]">
              <ScoreHeader
                match={snapshot.match}
                recentBalls={balls}
                connectionState={connectionState}
                lastSeq={lastSeq}
                animateLatest={animateLatest}
                latestEventKind={latestEventKind}
                sticky
              />
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-[1240px] px-4 pt-4">
        {!snapshot ? (
          <section className="mx-auto mt-4 max-w-2xl rounded-2xl bg-[#FFFFFF] p-6 shadow-[0_8px_28px_-14px_rgba(20,33,48,0.16)] ring-1 ring-[#8EA8C3]/40">
            <div className="inline-flex items-center gap-2 rounded-full bg-[#FFDAC6] px-3 py-1 text-xs font-bold text-[#733900]">
              <Radio className="h-3.5 w-3.5" aria-hidden="true" />
              Waiting for live PostgreSQL feed
            </div>
            <h1 className="mt-3 text-2xl font-extrabold tracking-tight text-[#142130]">
              Connect your database to start Krikbuzz Live
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[#3D5266]">
              Configure{" "}
              <code className="rounded bg-[#ECF2F6] px-1.5 py-0.5 text-xs font-semibold text-[#142130]">
                DATABASE_URL
              </code>{" "}
              and{" "}
              <code className="rounded bg-[#ECF2F6] px-1.5 py-0.5 text-xs font-semibold text-[#142130]">
                SESSION_DATABASE_URL
              </code>{" "}
              in <code className="rounded bg-[#ECF2F6] px-1.5 py-0.5 text-xs">.env.local</code>.
            </p>
            {errorMsg && (
              <p className="mt-3 rounded-lg bg-[#F6E5E5] px-3 py-2 text-xs font-medium text-[#9E1F34] ring-1 ring-[#D4BEBE]">
                Status: {errorMsg}
              </p>
            )}
            <button
              type="button"
              onClick={() => void refreshSnapshot("demo")}
              className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#FA9500] px-5 text-sm font-bold text-[#142130] transition-colors hover:bg-[#E58800]"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Retry connection
            </button>
          </section>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-8">
              <div ref={heroRef}>
                <ScoreHeader
                  match={snapshot.match}
                  recentBalls={balls}
                  connectionState={connectionState}
                  lastSeq={lastSeq}
                  animateLatest={animateLatest}
                  latestEventKind={latestEventKind}
                />
              </div>

              <div className="hidden items-center gap-2 lg:flex">
                <button
                  type="button"
                  onClick={() => setActiveTab("live")}
                  className={`min-h-[40px] rounded-xl px-4 text-xs font-bold transition-colors ${
                    activeTab !== "scorecard"
                      ? "bg-[#142130] text-white"
                      : "bg-[#FFFFFF] text-[#3D5266] ring-1 ring-[#8EA8C3]/40 hover:bg-[#ECF2F6]"
                  }`}
                >
                  Ball-by-ball Commentary
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("scorecard")}
                  className={`min-h-[40px] rounded-xl px-4 text-xs font-bold transition-colors ${
                    activeTab === "scorecard"
                      ? "bg-[#142130] text-white"
                      : "bg-[#FFFFFF] text-[#3D5266] ring-1 ring-[#8EA8C3]/40 hover:bg-[#ECF2F6]"
                  }`}
                >
                  Full Scorecard
                </button>
              </div>

              {activeTab !== "scorecard" && (
                <section
                  className={`${
                    activeTab === "live" ? "block" : "hidden lg:block"
                  } relative overflow-hidden rounded-2xl bg-[#FFFFFF] ring-1 ring-[#8EA8C3]/35`}
                >
                  <header className="flex items-center justify-between border-b border-[#D4BEBE]/50 bg-[#ECF2F6]/65 px-4 py-2.5">
                    <h2 className="text-sm font-bold text-[#142130]">Ball-by-ball Commentary</h2>
                    <span className="tabular-nums text-[11px] font-medium text-[#586F85]">
                      {orderedFeed.length} shown
                    </span>
                  </header>

                  {showJumpLatest && (
                    <button
                      type="button"
                      onClick={() => feedRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
                      className="absolute right-4 top-14 z-10 inline-flex items-center gap-1 rounded-full bg-[#142130] px-3 py-1.5 text-[11px] font-bold text-white shadow-md"
                    >
                      <ArrowDown className="h-3 w-3 rotate-180" aria-hidden="true" />
                      Jump to latest
                    </button>
                  )}

                  <div
                    ref={feedRef}
                    onScroll={() => {
                      const el = feedRef.current;
                      if (el) setShowJumpLatest(el.scrollTop > 220);
                    }}
                    className="max-h-[540px] divide-y divide-[#ECF2F6] overflow-y-auto"
                  >
                    {orderedFeed.length === 0 ? (
                      <p className="px-4 py-8 text-center text-xs text-[#586F85]">
                        Waiting for the next delivery from the live worker.
                      </p>
                    ) : (
                      orderedFeed.map((ball) => (
                        <article
                          key={`${ball.matchId}-${ball.seq}`}
                          className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-[#F3F8F9]/60"
                        >
                          <div className="w-12 shrink-0 pt-0.5 text-center">
                            <span className="tabular-nums block text-xs font-extrabold text-[#142130]">
                              {ball.over}.{ball.ball}
                            </span>
                            <div className="mt-1 flex justify-center">
                              <DeliveryChip ball={ball} size="sm" />
                            </div>
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm leading-snug text-[#142130]">
                              {ball.commentary}
                            </p>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#586F85]">
                              <span className="tabular-nums">Seq #{ball.seq}</span>
                              <span>• <LocalTime iso={ball.timestamp} includeSeconds /></span>
                              {ball.commentaryStatus === "ai" ? (
                                <span className="rounded bg-[#CDFFF9] px-1.5 py-0.5 text-[10px] font-bold text-[#085950]">
                                  AI commentary
                                </span>
                              ) : ball.commentaryStatus === "fallback" ? (
                                <span className="rounded bg-[#E8EEF4] px-1.5 py-0.5 text-[10px] font-semibold text-[#3D5266]">
                                  Factual summary
                                </span>
                              ) : (
                                <span className="rounded bg-[#ECF2F6] px-1.5 py-0.5 text-[10px] font-semibold text-[#586F85]">
                                  Factual • AI pending
                                </span>
                              )}
                            </div>
                          </div>
                        </article>
                      ))
                    )}
                  </div>
                </section>
              )}

              {activeTab === "scorecard" && (
                <ScorecardView
                  battingTeam={snapshot.match.score?.battingTeam ?? snapshot.match.teamACode}
                  bowlingTeam={snapshot.match.score?.bowlingTeam ?? snapshot.match.teamBCode}
                  batting={snapshot.batting}
                  bowling={snapshot.bowling}
                />
              )}

              <div className="lg:hidden">
                {activeTab === "predict" && (
                  <PredictAndLeaderboardPanel
                    matchId={matchId}
                    token={token}
                    user={user}
                    eligible={eligibleOver}
                    predictions={predictions}
                    leaderboard={leaderboard}
                    draftBucket={draftBucket}
                    onDraftBucketChange={setDraftBucket}
                    onRequireAuth={openAuth}
                    onPredictionCreated={() => void refreshSocial(matchId, token)}
                  />
                )}
                {activeTab === "chat" && (
                  <ChatPanel
                    matchId={matchId}
                    token={token}
                    user={user}
                    messages={chatMessages}
                    draft={chatDraft}
                    onDraftChange={setChatDraft}
                    onRequireAuth={openAuth}
                    onMessagePosted={appendChatMessage}
                  />
                )}
                {activeTab === "ask" && <AskPanel matchId={matchId} />}
              </div>
            </div>

            <aside className="hidden space-y-4 lg:col-span-4 lg:block">
              <PredictAndLeaderboardPanel
                matchId={matchId}
                token={token}
                user={user}
                eligible={eligibleOver}
                predictions={predictions}
                leaderboard={leaderboard}
                draftBucket={draftBucket}
                onDraftBucketChange={setDraftBucket}
                onRequireAuth={openAuth}
                onPredictionCreated={() => void refreshSocial(matchId, token)}
              />
              <AskPanel matchId={matchId} />
              <ChatPanel
                matchId={matchId}
                token={token}
                user={user}
                messages={chatMessages}
                draft={chatDraft}
                onDraftChange={setChatDraft}
                onRequireAuth={openAuth}
                onMessagePosted={appendChatMessage}
              />
            </aside>
          </div>
        )}
      </main>

      <nav
        aria-label="Primary sections"
        className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-[#8EA8C3]/35 bg-[#FFFFFF]/95 backdrop-blur-sm lg:hidden"
      >
        <div className="grid grid-cols-5">
          {(
            [
              { id: "live", label: "Live", Icon: Radio },
              { id: "scorecard", label: "Scorecard", Icon: BarChart3 },
              { id: "predict", label: "Predict", Icon: Target },
              { id: "chat", label: "Chat", Icon: MessageSquare },
              { id: "ask", label: "Ask", Icon: Sparkles },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-[52px] flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors ${
                  active ? "text-[#142130]" : "text-[#586F85]"
                }`}
              >
                <span
                  className={`flex h-7 w-10 items-center justify-center rounded-full transition-colors ${
                    active ? "bg-[#FA9500]/25 text-[#142130]" : ""
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <AuthDialog
        open={authDialogOpen}
        reason={authReason}
        onClose={closeAuth}
        onAuthenticated={handleAuthenticated}
      />
    </div>
  );
}
