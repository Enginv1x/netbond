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

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  const raw = first || request.headers.get("x-real-ip")?.trim() || "unknown";
  return raw.slice(0, 80);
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
