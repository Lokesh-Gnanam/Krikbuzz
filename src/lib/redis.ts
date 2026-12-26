import { X509Certificate } from "node:crypto";
import { Redis } from "ioredis";
import { formatConnectionError, isLocalHost } from "./db.js";

export interface RedisDiagnostics {
  host: string;
  port: number;
  tlsEnabled: boolean;
  rejectUnauthorized: boolean;
  customCaLoaded: boolean;
}

export function matchChannel(matchId: string): string {
  return `krikbuzz:match:${matchId}`;
}

export function isRedisConfigured(): boolean {
  return Boolean(process.env.REDIS_URL?.trim());
}

function parseRedisUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(
      "Invalid REDIS_URL. Expected rediss://default:<password>@<host>:<port> with no duplicate REDIS_URL= prefix.",
    );
  }

  if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
    throw new Error(
      `Unsupported REDIS_URL scheme '${parsed.protocol}'. Use rediss:// for Upstash TLS Redis.`,
    );
  }

  return parsed;
}

function resolveOptionalRedisCa(): string | undefined {
  const raw = process.env.REDIS_CA_CERT?.trim();
  if (!raw) return undefined;
  const pem = raw.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n").replace(/\r\n/g, "\n").trim();
  // Validate format early without ever printing cert contents.
  new X509Certificate(pem);
  return pem;
}

export function getRedisDiagnostics(): RedisDiagnostics | null {
  const url = process.env.REDIS_URL?.trim();
  if (!url) return null;
  const parsed = parseRedisUrl(url);
  const tlsEnabled = parsed.protocol === "rediss:";
  const customCaLoaded = Boolean(process.env.REDIS_CA_CERT?.trim());
  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : 6379,
    tlsEnabled,
    rejectUnauthorized: tlsEnabled,
    customCaLoaded,
  };
}

function createRedisClient(role: "pub" | "sub"): Redis {
  const url = process.env.REDIS_URL?.trim();
  if (!url) {
    throw new Error("REDIS_URL is not configured.");
  }

  const parsed = parseRedisUrl(url);
  const tlsEnabled = parsed.protocol === "rediss:";

  if (!tlsEnabled && !isLocalHost(parsed.hostname)) {
    console.warn(
      `[redis:${role}] Connecting to remote host ${parsed.hostname} without TLS. Upstash Redis requires rediss://.`,
    );
  }

  const customCa = tlsEnabled ? resolveOptionalRedisCa() : undefined;

  const client = new Redis(parsed.toString(), {
    tls: tlsEnabled
      ? {
          rejectUnauthorized: true,
          servername: parsed.hostname,
          ...(customCa ? { ca: customCa } : {}),
        }
      : undefined,
    lazyConnect: false,
    maxRetriesPerRequest: role === "pub" ? 3 : null,
    enableReadyCheck: true,
    retryStrategy(times) {
      return Math.min(250 * 2 ** Math.min(times, 6), 15_000);
    },
  });

  client.on("ready", () => {
    console.log(
      `[redis:${role}] Ready host=${parsed.hostname} port=${parsed.port || 6379} tls=${tlsEnabled}`,
    );
  });

  client.on("error", (err) => {
    console.error(`[redis:${role}] ${formatConnectionError("redis", err)}`);
  });

  client.on("reconnecting", (delayMs: number) => {
    console.warn(`[redis:${role}] Reconnecting in ${delayMs}ms...`);
  });

  return client;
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
