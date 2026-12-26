import { Redis } from "ioredis";

export function matchChannel(matchId: string): string {
  return `krikbuzz:match:${matchId}`;
}

export function isRedisConfigured(): boolean {
  return Boolean(process.env.REDIS_URL?.trim());
}

function createRedisClient(role: "pub" | "sub"): Redis {
  const url = process.env.REDIS_URL?.trim();
  if (!url) {
    throw new Error("REDIS_URL is not configured.");
  }

  return new Redis(url, {
    tls: url.startsWith("rediss://") ? { rejectUnauthorized: true } : undefined,
    lazyConnect: false,
    maxRetriesPerRequest: role === "pub" ? 3 : null,
    enableReadyCheck: true,
    retryStrategy(times) {
      return Math.min(200 * 2 ** Math.min(times, 5), 5_000);
    },
  });
}

declare global {
  var __krikbuzzRedisPub: Redis | undefined;
}

export function getRedisPublisher(): Redis {
  if (!globalThis.__krikbuzzRedisPub) {
    globalThis.__krikbuzzRedisPub = createRedisClient("pub");
  }
  return globalThis.__krikbuzzRedisPub;
}

export function createRedisSubscriber(): Redis {
  return createRedisClient("sub");
}
