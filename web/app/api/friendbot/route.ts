import { rateLimit } from "@/lib/rate-limit";

const ACCOUNT = /^G[A-Z2-7]{55}$/;

export async function GET(request: Request) {
  const limited = rateLimit(request, "friendbot", 10, 60_000);
  if (limited) return limited;
  const addr = new URL(request.url).searchParams.get("addr") ?? "";
  if (!ACCOUNT.test(addr)) {
    return Response.json({ error: "Friendbot only funds a Stellar G-address" }, { status: 400 });
  }
  const upstream = await fetch(`https://friendbot.stellar.org?addr=${addr}`);
  const text = await upstream.text();
  return new Response(text, {
    status: upstream.status,
    headers: { "Content-Type": "application/json" },
  });
}
