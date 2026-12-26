import { EventEmitter } from "node:events";
import type { Redis } from "ioredis";
import { createRedisSubscriber, isRedisConfigured, matchChannel } from "../redis.js";
import type {
  BallEvent,
  ChatEvent,
  CommentaryEvent,
  LeaderboardEvent,
} from "../cricket/types.js";

export type MatchStreamEvent = BallEvent | CommentaryEvent | ChatEvent | LeaderboardEvent;

type Listener = (event: MatchStreamEvent) => void;

interface MatchSubscription {
  listeners: Set<Listener>;
  redisReady: Promise<void>;
}

/**
 * Per-instance fan-out hub enforcing ONE shared Redis subscription per active match.
 * Releases the Redis subscription automatically when the final socket closes.
 */
class MatchRealtimeHub {
  private readonly subscriptions = new Map<string, MatchSubscription>();
  private readonly localBus = new EventEmitter();
  private subscriber: Redis | null = null;
  private subscriberInitPromise: Promise<Redis> | null = null;

  constructor() {
    this.localBus.setMaxListeners(0);
  }

  private async getSubscriber(): Promise<Redis> {
    if (this.subscriber) return this.subscriber;
    if (!this.subscriberInitPromise) {
      this.subscriberInitPromise = (async () => {
        const sub = createRedisSubscriber();
        sub.on("message", (channel, rawMessage) => {
          const prefix = "krikbuzz:match:";
          if (!channel.startsWith(prefix)) return;
          const matchId = channel.slice(prefix.length);
          const entry = this.subscriptions.get(matchId);
          if (!entry) return;

          try {
            const parsed = JSON.parse(rawMessage) as MatchStreamEvent;
            const stamped: MatchStreamEvent =
              parsed.type === "ball"
                ? { ...parsed, hubReceiptTs: new Date().toISOString() }
                : parsed;
            for (const listener of entry.listeners) {
              listener(stamped);
            }
          } catch {
            // Ignore malformed pub/sub frames safely without tearing down the hub.
          }
        });
        sub.on("ready", () => {
          // Re-subscribe all active match channels automatically after Redis reconnect.
          for (const matchId of this.subscriptions.keys()) {
            void sub.subscribe(matchChannel(matchId)).catch(() => {});
          }
        });
        this.subscriber = sub;
        return sub;
      })();
    }
    return this.subscriberInitPromise;
  }

  async subscribe(matchId: string, listener: Listener): Promise<() => Promise<void>> {
    let entry = this.subscriptions.get(matchId);

    if (!entry) {
      const listeners = new Set<Listener>();
      let redisReady: Promise<void>;

      if (isRedisConfigured()) {
        const channel = matchChannel(matchId);
        redisReady = this.getSubscriber()
          .then(async (sub) => {
            await sub.subscribe(channel);
          })
          .catch((err) => {
            // Evict failed subscription entry so subsequent connections can retry cleanly.
            if (this.subscriptions.get(matchId)?.listeners === listeners) {
              this.subscriptions.delete(matchId);
            }
            throw err;
          });
      } else {
        const busHandler = (event: MatchStreamEvent) => {
          for (const cb of listeners) {
            cb(event);
          }
        };
        this.localBus.on(matchId, busHandler);
        redisReady = Promise.resolve();
      }

      entry = { listeners, redisReady };
      this.subscriptions.set(matchId, entry);
    }

    entry.listeners.add(listener);

    // Wait for Redis subscription acknowledgement before reading high-water seq (gap-free replay).
    await entry.redisReady;

    let released = false;
    return async () => {
      if (released) return;
      released = true;
      const current = this.subscriptions.get(matchId);
      if (!current) return;
      current.listeners.delete(listener);
      if (current.listeners.size === 0) {
        this.subscriptions.delete(matchId);
        if (isRedisConfigured() && this.subscriber) {
          await this.subscriber.unsubscribe(matchChannel(matchId)).catch(() => {});
        } else {
          this.localBus.removeAllListeners(matchId);
        }
      }
    };
  }

  emitLocal(matchId: string, event: MatchStreamEvent): void {
    this.localBus.emit(matchId, event);
  }
}

declare global {
  var __krikbuzzRealtimeHub: MatchRealtimeHub | undefined;
}

export function getRealtimeHub(): MatchRealtimeHub {
  if (!globalThis.__krikbuzzRealtimeHub) {
    globalThis.__krikbuzzRealtimeHub = new MatchRealtimeHub();
  }
  return globalThis.__krikbuzzRealtimeHub;
}
