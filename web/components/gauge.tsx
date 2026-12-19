"use client";

import { useEffect, useState } from "react";
import { formatUsdc } from "@/lib/format";

export interface GaugePart {
  label: string;
  value: bigint;
  tone: "ok" | "cyan" | "warn";
}

const SIZE = 176;
const STROKE = 14;
const RADIUS = (SIZE - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

function shares(values: bigint[]): number[] {
  const safe = values.map((value) => (value > 0n ? value : 0n));
  const total = safe.reduce((sum, value) => sum + value, 0n);
  if (total === 0n) return safe.map(() => 0);
  const raw = safe.map((value) => Number((value * 10_000n) / total) / 100);
  const sum = raw.reduce((acc, value) => acc + value, 0);
  if (raw.length > 0) raw[raw.length - 1] += 100 - sum;
  return raw;
}

function toneColor(tone: GaugePart["tone"]): string {
  if (tone === "ok") return "#10B981";
  if (tone === "cyan") return "#38BDF8";
  return "#F59E0B";
}

export function BondGauge({ parts }: { parts: GaugePart[] }) {
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  const widths = shares(parts.map((part) => part.value));
  const free = parts.find((part) => part.label === "Free collateral" || part.label === "Free")?.value ?? 0n;
  let traveled = 0;

  return (
    <div className="gauge">
      <div className="donut">
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
          <circle
            className="gauge-track"
            cx={SIZE / 2}
            cy={SIZE / 2}
            r={RADIUS}
            fill="none"
            strokeWidth={STROKE}
          />
          {parts.map((part, index) => {
            const length = drawn ? ((widths[index] ?? 0) / 100) * CIRCUMFERENCE : 0;
            const dashoffset = -traveled;
            traveled += ((widths[index] ?? 0) / 100) * CIRCUMFERENCE;
            return (
              <circle
                key={part.label}
                className="gauge-arc"
                cx={SIZE / 2}
                cy={SIZE / 2}
                r={RADIUS}
                fill="none"
                stroke={toneColor(part.tone)}
                strokeWidth={STROKE}
                strokeLinecap="butt"
                strokeDasharray={`${length} ${CIRCUMFERENCE - length}`}
                strokeDashoffset={dashoffset}
                transform={`rotate(-90 ${SIZE / 2} ${SIZE / 2})`}
              />
            );
          })}
        </svg>
        <div className="donut-hole">
          <strong>{formatUsdc(free)}</strong>
          <span>free collateral</span>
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
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const widths = shares(parts.map((part) => part.value));
  return (
    <div className="util">
      <div className="row">
        <span className="label">{totalLabel}</span>
        <strong className="num">{formatUsdc(total)} nUSDC</strong>
      </div>
      <div className="bar" role="img" aria-label={parts.map((part) => `${part.label} ${formatUsdc(part.value)}`).join(", ")}>
        {parts.map((part, index) => (
          <span
            key={part.label}
            className={`bar-seg ${part.tone}`}
            style={{ width: drawn ? `${widths[index] ?? 0}%` : "0%" }}
          />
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
