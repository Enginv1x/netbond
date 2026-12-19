import { rateLimit } from "@/lib/rate-limit";

const RPC = "https://soroban-testnet.stellar.org";

export async function POST(request: Request) {
  const limited = rateLimit(request, "rpc", 180, 60_000);
  if (limited) return limited;
  const body = await request.text();
  if (body.length > 1_000_000) {
    return Response.json({ error: "request is too large" }, { status: 413 });
  }
  if (body.toLowerCase().includes("mainnet")) {
    return Response.json({ error: "mainnet is not used" }, { status: 400 });
  }
  const upstream = await fetch(RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
  const text = await upstream.text();
  return new Response(text, {
    status: upstream.status,
    headers: { "Content-Type": "application/json" },
  });
}
