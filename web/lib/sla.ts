/**
 * The same integer formulas as contracts/netbond/src/math.rs.
 * Division rounds down. This file never touches the ledger.
 */

export interface SandboxPlan {
  id: "orbit" | "home";
  name: string;
  label: string;
  priceLabel: string;
  price: bigint;
  periodSecs: number;
  uptimeBps: number;
}

export const SANDBOX_PLANS: SandboxPlan[] = [
  {
    id: "orbit",
    name: "Orbit Demo",
    label: "Orbit Demo · 10 nUSDC",
    priceLabel: "10 nUSDC",
    price: 100_000_000n,
    periodSecs: 600,
    uptimeBps: 10_000,
  },
  {
    id: "home",
    name: "Home 50",
    label: "Home 50 · 30 nUSDC",
    priceLabel: "30 nUSDC",
    price: 300_000_000n,
    periodSecs: 2_592_000,
    uptimeBps: 9_900,
  },
];

export function planDefaults(id: SandboxPlan["id"]): { down: number; cancel: number } {
  if (id === "home") {
    // One hour past the 1% allowance, cancelled 10 days in.
    return { down: 25_920 + 3_600, cancel: 10 * 86_400 };
  }
  // The walkthrough: 30 seconds down, cancel at 2m 25s.
  return { down: 30, cancel: 145 };
}

export function allowedDowntime(periodSecs: number, uptimeBps: number): number {
  if (uptimeBps > 10_000 || uptimeBps < 0) return 0;
  const miss = 10_000 - uptimeBps;
  if (miss === 0) return 0;
  return Math.floor((periodSecs * miss) / 10_000);
}

/** Credit for a first report. Only seconds past the allowance are paid. */
export function creditOwed(price: bigint, periodSecs: number, downtimeSecs: number, allowed: number): bigint {
  if (periodSecs <= 0 || downtimeSecs <= 0 || price <= 0n) return 0n;
  const excess = downtimeSecs > allowed ? downtimeSecs - allowed : 0;
  if (excess === 0) return 0n;
  return (price * BigInt(excess)) / BigInt(periodSecs);
}

/** Subscriber refund is unused time. The ISP keeps the used time and any remainder. */
export function cancelSplit(escrow: bigint, elapsedSecs: number, periodSecs: number): { refund: bigint; isp: bigint } {
  if (periodSecs <= 0 || escrow <= 0n) return { refund: 0n, isp: escrow > 0n ? escrow : 0n };
  const elapsed = Math.min(Math.max(elapsedSecs, 0), periodSecs);
  const unused = periodSecs - elapsed;
  const refund = (escrow * BigInt(unused)) / BigInt(periodSecs);
  return { refund, isp: escrow - refund };
}

export function effectiveUptimeBps(periodSecs: number, downtimeSecs: number): number {
  if (periodSecs <= 0) return 0;
  const down = Math.min(Math.max(downtimeSecs, 0), periodSecs);
  return Math.floor(((periodSecs - down) * 10_000) / periodSecs);
}

export type SlaTone = "ok" | "warn" | "breach";

export function slaTone(effectiveBps: number, promisedBps: number): SlaTone {
  if (effectiveBps >= promisedBps) return "ok";
  if (effectiveBps >= promisedBps - 200) return "warn";
  return "breach";
}

const MAGIC = "NETBONDOUTAGE_V1";

/** 104-byte outage message. Layout matches contracts/netbond/src/message.rs. */
export function outageMessage(
  contractId: string,
  subId: bigint,
  nonce: bigint,
  outageStart: bigint,
  outageEnd: bigint,
): Uint8Array {
  const out = new Uint8Array(104);
  const id = contractId.length === 56 ? contractId : contractId.padEnd(56, " ").slice(0, 56);
  out.set(new TextEncoder().encode(MAGIC), 0);
  out.set(new TextEncoder().encode(id), 16);
  const view = new DataView(out.buffer);
  view.setBigUint64(72, subId);
  view.setBigUint64(80, nonce);
  view.setBigUint64(88, outageStart);
  view.setBigUint64(96, outageEnd);
  return out;
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
