const SCALE = 10_000_000n;

export function formatUsdc(stroops: bigint | number | string): string {
  const value = typeof stroops === "bigint" ? stroops : BigInt(stroops);
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / SCALE;
  const fracFull = (abs % SCALE).toString().padStart(7, "0");
  const trimmed = fracFull.replace(/0+$/, "");
  // Keep at least two decimal places so 0.50 does not collapse to 0.5.
  const frac = trimmed.length === 0 ? "00" : trimmed.length === 1 ? `${trimmed}0` : trimmed;
  const shown = `${whole}.${frac}`;
  return negative ? `-${shown}` : shown;
}

export function parseUsdc(input: string): bigint {
  const text = input.trim();
  if (!/^\d+(\.\d{1,7})?$/.test(text)) {
    throw new Error("Enter an amount like 10 or 10.50");
  }
  const [whole, frac = ""] = text.split(".");
  const padded = `${frac}0000000`.slice(0, 7);
  return BigInt(whole) * SCALE + BigInt(padded);
}

export function formatBps(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}

export function formatStroops(stroops: bigint | number | string): string {
  const value = typeof stroops === "bigint" ? stroops : BigInt(stroops);
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString();
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return negative ? `-${grouped}` : grouped;
}

/** Compact clock for sliders: 2m 25s, 8h 12m 0s, 10d 0h 0m. */
export function formatClock(seconds: bigint | number): string {
  const value = typeof seconds === "bigint" ? Number(seconds) : Math.max(0, Math.floor(seconds));
  const days = Math.floor(value / 86_400);
  const hours = Math.floor((value % 86_400) / 3_600);
  const minutes = Math.floor((value % 3_600) / 60);
  const secs = value % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m ${secs}s`;
  if (minutes > 0) return `${minutes}m ${secs}s`;
  return `${secs}s`;
}

export function formatDuration(seconds: bigint | number): string {
  const value = typeof seconds === "bigint" ? Number(seconds) : seconds;
  if (value % 86_400 === 0 && value >= 86_400) {
    const days = value / 86_400;
    return days === 1 ? "1 day" : `${days} days`;
  }
  if (value % 3600 === 0 && value >= 3600) {
    const hours = value / 3600;
    return hours === 1 ? "1 hour" : `${hours} hours`;
  }
  if (value % 60 === 0 && value >= 60) {
    const minutes = value / 60;
    return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  }
  return value === 1 ? "1 second" : `${value} seconds`;
}

export function shortId(value: string): string {
  if (value.length < 12) return value;
  return `${value.slice(0, 4)}…${value.slice(-4)}`;
}

export function statusName(status: number): string {
  if (status === 1) return "Active";
  if (status === 2) return "In dispute";
  if (status === 3) return "Closed";
  return "Unknown";
}

export function txUrl(hash: string): string {
  return `https://stellar.expert/explorer/testnet/tx/${hash}`;
}

export function contractUrl(id: string): string {
  return `https://stellar.expert/explorer/testnet/contract/${id}`;
}

export function accountUrl(id: string): string {
  return `https://stellar.expert/explorer/testnet/account/${id}`;
}

export function when(unix: bigint | number): string {
  const seconds = typeof unix === "bigint" ? Number(unix) : unix;
  if (!seconds) return "—";
  return new Date(seconds * 1000).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const ERRORS: Record<string, string> = {
  "2": "That account is not allowed to do this.",
  "4": "This plan is not on sale.",
  "5": "The plan name must be 1 to 32 letters.",
  "6": "The price has to be more than zero.",
  "7": "A plan has to last at least a minute.",
  "8": "Uptime has to be between 0% and 100%.",
  "9": "That amount is not allowed.",
  "10": "The bond does not cover that amount.",
  "12": "This subscription is not in the right state for that.",
  "13": "This report was already used. Replays are rejected.",
  "14": "The report nonce skipped ahead.",
  "15": "That outage window is outside the subscription.",
  "16": "That outage overlaps one that was already reported.",
  "17": "The outage has not finished on the ledger yet.",
  "18": "The outage window is empty.",
  "22": "The dispute window is too short.",
  "23": "This subscription already used its one dispute.",
  "24": "There is no open dispute.",
  "25": "Nobody has proposed a settlement yet.",
  "26": "The other party has to accept the proposal.",
  "27": "The dispute window has not ended yet.",
  "28": "The contract is at its demo capacity.",
  "30": "The monitor public key is empty.",
};

export function explainError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const code = message.match(/#(\d+)/);
  if (code && ERRORS[code[1]]) return ERRORS[code[1]];
  if (message.toLowerCase().includes("mainnet")) return message;
  if (message.includes("op_no_trust")) {
    return "This account does not trust nUSDC yet.";
  }
  if (message.includes("op_underfunded") || message.includes("tx_insufficient_balance")) {
    return "This account needs a little testnet XLM for the fee. Use Get test XLM.";
  }
  const flat = message.replace(/\s+/g, " ").trim();
  return flat.length > 280 ? `${flat.slice(0, 280)}…` : flat;
}
