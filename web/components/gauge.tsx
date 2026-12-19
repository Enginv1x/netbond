import { formatUsdc } from "@/lib/format";

export interface GaugePart {
  label: string;
  value: bigint;
  tone: "ok" | "cyan" | "warn";
}

function shares(values: bigint[]): number[] {
  const safe = values.map((value) => (value > 0n ? value : 0n));
  const total = safe.reduce((sum, value) => sum + value, 0n);
  if (total === 0n) return safe.map(() => 0);
  const raw = safe.map((value) => Number((value * 10_000n) / total) / 100);
  const sum = raw.reduce((acc, value) => acc + value, 0);
  if (raw.length > 0) raw[raw.length - 1] += 100 - sum;
  return raw;
}

export function BondGauge({ parts }: { parts: GaugePart[] }) {
  const widths = shares(parts.map((part) => part.value));
  const free = parts.find((part) => part.label === "Free")?.value ?? 0n;
  let cursor = 0;
  const stops = parts
    .map((part, index) => {
      const start = cursor;
      cursor += widths[index] ?? 0;
      const color = part.tone === "ok" ? "#10B981" : part.tone === "cyan" ? "#38BDF8" : "#F59E0B";
      return `${color} ${start}% ${cursor}%`;
    })
    .join(", ");
  const empty = parts.every((part) => part.value <= 0n);

  return (
    <div className="gauge">
      <div
        className="donut"
        style={{ background: empty ? "rgba(148,163,184,0.22)" : `conic-gradient(${stops})` }}
        aria-hidden="true"
      >
        <div className="donut-hole">
          <strong className="num">{formatUsdc(free)}</strong>
          <span>free nUSDC</span>
        </div>
      </div>
      <ul className="legend">
        {parts.map((part) => (
          <li key={part.label}>
            <span className={`swatch ${part.tone}`} />
            <span>{part.label}</span>
            <strong className="num">{formatUsdc(part.value)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function UtilizationBar({ parts, totalLabel, total }: { parts: GaugePart[]; totalLabel: string; total: bigint }) {
  const widths = shares(parts.map((part) => part.value));
  return (
    <div className="util">
      <div className="row">
        <span className="label">{totalLabel}</span>
        <strong className="num">{formatUsdc(total)} nUSDC</strong>
      </div>
      <div className="bar" role="img" aria-label={parts.map((part) => `${part.label} ${formatUsdc(part.value)}`).join(", ")}>
        {parts.map((part, index) => (
          <span key={part.label} className={`bar-seg ${part.tone}`} style={{ width: `${widths[index] ?? 0}%` }} />
        ))}
      </div>
      <ul className="legend inline">
        {parts.map((part) => (
          <li key={part.label}>
            <span className={`swatch ${part.tone}`} />
            <span>{part.label}</span>
            <strong className="num">{formatUsdc(part.value)}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}
