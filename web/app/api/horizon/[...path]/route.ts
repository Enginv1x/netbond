import { rateLimit } from "@/lib/rate-limit";

const HORIZON = "https://horizon-testnet.stellar.org";

async function forward(request: Request, path: string[]) {
  const limited = rateLimit(request, "horizon", 720, 60_000);
  if (limited) return limited;
  if (path.some((part) => part.includes("..") || part.includes(":") || part.includes("\\"))) {
    return Response.json({ error: "that path is not forwarded" }, { status: 400 });
  }
  const incoming = new URL(request.url);
  const target = `${HORIZON}/${path.map(encodeURIComponent).join("/")}${incoming.search}`;
  if (request.method !== "GET" && request.method !== "HEAD") {
    const body = await request.text();
    if (body.length > 1_000_000) {
      return Response.json({ error: "request is too large" }, { status: 413 });
    }
    const upstream = await fetch(target, {
      method: request.method,
      headers: { "Content-Type": request.headers.get("content-type") ?? "application/json" },
      body,
    });
    const text = await upstream.text();
    return new Response(text, {
      status: upstream.status,
      headers: { "Content-Type": upstream.headers.get("content-type") ?? "application/json" },
    });
  }
  const upstream = await fetch(target, {
    method: request.method,
    headers: { "Content-Type": request.headers.get("content-type") ?? "application/json" },
    body: request.method === "GET" || request.method === "HEAD" ? undefined : await request.text(),
  });
  const text = await upstream.text();
  return new Response(text, {
    status: upstream.status,
    headers: { "Content-Type": upstream.headers.get("content-type") ?? "application/json" },
  });
}

export async function GET(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return forward(request, path);
}

export async function POST(request: Request, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  return forward(request, path);
}
