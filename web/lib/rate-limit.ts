/**
 * Lightweight fixed-window limiter for the public testnet proxies.
 * The map lives in this server process. It slows a noisy address down;
 * it is not a global firewall.
 */

interface Bucket {
  count: number;
  reset: number;
}

const buckets = new Map<string, Bucket>();
const IP = /^(?:\d{1,3}\.){3}\d{1,3}$|^[0-9a-fA-F:]+$/;

function cleanIp(value: string | null | undefined): string | null {
  const raw = value?.trim().replace(/^\[|\]$/g, "") ?? "";
  if (!raw || raw.length > 80 || !IP.test(raw)) return null;
  return raw;
}

/**
 * A visitor can prepend any value to X-Forwarded-For. The address the nearest
 * proxy actually saw is the last hop, so that is the one this limiter keys on.
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const hops = forwarded.split(",").map((part) => cleanIp(part)).filter((part): part is string => Boolean(part));
    const nearest = hops[hops.length - 1];
    if (nearest) return nearest;
  }
  return cleanIp(request.headers.get("x-real-ip")) ?? "unknown";
}

export function takeToken(
  store: Map<string, Bucket>,
  key: string,
  limit: number,
  windowMs: number,
  now: number,
): { ok: boolean; retryAfter: number } {
  const row = store.get(key);
  if (!row || now >= row.reset) {
    store.set(key, { count: 1, reset: now + windowMs });
    return { ok: true, retryAfter: 0 };
  }
  if (row.count >= limit) {
    return { ok: false, retryAfter: Math.max(1, Math.ceil((row.reset - now) / 1000)) };
  }
  row.count += 1;
  return { ok: true, retryAfter: 0 };
}

export function rateLimit(request: Request, name: string, limit: number, windowMs: number): Response | null {
  const now = Date.now();
  if (buckets.size > 2_000) {
    for (const [key, row] of buckets) {
      if (now >= row.reset) buckets.delete(key);
    }
  }
  const decision = takeToken(buckets, `${name}:${clientIp(request)}`, limit, windowMs, now);
  if (decision.ok) return null;
  return Response.json(
    { error: "Too many requests from this address. Wait a moment and try again." },
    {
      status: 429,
      headers: { "Retry-After": String(decision.retryAfter), "Cache-Control": "no-store" },
    },
  );
}
