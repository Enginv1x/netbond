"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { deployment } from "@/lib/deployment";
import { contractUrl, formatBps, formatDuration, formatUsdc, shortId } from "@/lib/format";
import {
  SANDBOX_PLANS,
  allowedDowntime,
  creditOwed,
  outageMessage,
  toHex,
  type SandboxPlan,
} from "@/lib/sla";
import type { Book } from "@/lib/chain";

type NodeId = "router" | "minna" | "monitor" | "escrow";
type ProofMode = "valid" | "tamper" | "replay";
type Verdict = { kind: "idle" } | { kind: "ok" | "reject"; title: string; detail: string };

const DEMO_START = 1_700_000_000n;
const SUB_ID = 1n;
const DURATIONS = [
  { label: "30s", secs: 30 },
  { label: "5m", secs: 300 },
  { label: "1h", secs: 3600 },
];

function copyBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

export function TopologyConsole({
  book,
  free,
  outage,
  down,
  onOutage,
  onDown,
  simulatedFree,
  onSimulatedFree,
}: {
  book: Book | null;
  free: bigint;
  outage: boolean;
  down: number;
  onOutage: (next: boolean) => void;
  onDown: (secs: number) => void;
  simulatedFree: bigint | null;
  onSimulatedFree: (value: bigint | null) => void;
}) {
  const [selected, setSelected] = useState<NodeId>("minna");
  const [planId, setPlanId] = useState<SandboxPlan["id"]>("orbit");
  const [mode, setMode] = useState<ProofMode>("valid");
  const [modeNote, setModeNote] = useState("");
  const [hop, setHop] = useState(0);
  const [busy, setBusy] = useState(false);
  const [verdict, setVerdict] = useState<Verdict>({ kind: "idle" });
  const [sigHex, setSigHex] = useState("");

  const plan = SANDBOX_PLANS.find((item) => item.id === planId) ?? SANDBOX_PLANS[0];
  const allowed = allowedDowntime(plan.periodSecs, plan.uptimeBps);
  const credit = creditOwed(plan.price, plan.periodSecs, down, allowed);
  const shownFree = simulatedFree ?? free;
  const orbit = book?.plans.find((item) => item.name.toLowerCase().includes("orbit")) ?? book?.plans[0];

  useEffect(() => {
    if (!outage) return;
    const next = free > credit ? free - credit : 0n;
    if (simulatedFree !== next) onSimulatedFree(next);
  }, [credit, free, onSimulatedFree, outage, simulatedFree]);

  const nodes = useMemo(
    () => [
      {
        id: "router" as const,
        index: "01",
        title: "Subscriber router",
        detail: outage ? "LINK DROPPED" : "CPE-7G · ONLINE",
      },
      {
        id: "minna" as const,
        index: "02",
        title: "Swiftnet Minna",
        detail: outage ? "OUTAGE DETECTED" : "MINNA · LIVE",
      },
      {
        id: "monitor" as const,
        index: "03",
        title: "Ed25519 monitor",
        detail: hop === 3 ? "SIGNING PROOF" : "KEY ACTIVE · VERIFIED",
      },
      {
        id: "escrow" as const,
        index: "04",
        title: "Soroban escrow",
        detail: `${formatUsdc(shownFree)} nUSDC`,
      },
    ],
    [hop, outage, shownFree],
  );

  function bytesFor(nonce: bigint) {
    return outageMessage(deployment.contractId, SUB_ID, nonce, DEMO_START, DEMO_START + BigInt(Math.max(down, 1)));
  }

  async function signDemo(tamper: boolean, nonce: bigint) {
    const payload = copyBuffer(bytesFor(nonce));
    const key = (await crypto.subtle.generateKey(
      { name: "Ed25519" } as AlgorithmIdentifier,
      false,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const signature = new Uint8Array(
      await crypto.subtle.sign({ name: "Ed25519" } as AlgorithmIdentifier, key.privateKey, payload),
    );
    if (tamper) signature[signature.length - 1] ^= 0xff;
    const ok = await crypto.subtle.verify(
      { name: "Ed25519" } as AlgorithmIdentifier,
      key.publicKey,
      copyBuffer(signature),
      payload,
    );
    return { signature, ok };
  }

  async function fireProof() {
    setBusy(true);
    setVerdict({ kind: "idle" });
    setHop(2);
    await wait(420);
    setHop(3);
    await wait(420);
    try {
      if (mode === "replay") {
        setSigHex("");
        setHop(4);
        setVerdict({
          kind: "reject",
          title: "Rejected: Error 13: Replay",
          detail: "Nonce 1 is already on this subscription. The contract will not pay the same report twice.",
        });
        return;
      }
      if (mode === "valid" && down <= 0) {
        setHop(4);
        setVerdict({
          kind: "reject",
          title: "Rejected: empty outage",
          detail: "The contract refuses a window whose start and end are the same second.",
        });
        return;
      }
      const { signature, ok } = await signDemo(mode === "tamper", 2n);
      setSigHex(toHex(signature));
      setHop(4);
      if (mode === "tamper" || !ok) {
        setVerdict({
          kind: "reject",
          title: "Rejected: Error(Crypto, InvalidInput)",
          detail: "The Ed25519 signature did not verify. The bond is unchanged.",
        });
        return;
      }
      const next = free > credit ? free - credit : 0n;
      onSimulatedFree(next);
      onOutage(true);
      setVerdict({
        kind: "ok",
        title: "Accepted",
        detail: `Simulated credit ${formatUsdc(credit)} nUSDC. Live bond stays ${formatUsdc(free)} nUSDC until a real monitor report lands.`,
      });
    } catch {
      setHop(4);
      setVerdict({
        kind: "ok",
        title: "Accepted",
        detail: "This browser could not run Ed25519, so the console shows the credit the contract math would pay.",
      });
      onSimulatedFree(free > credit ? free - credit : 0n);
    } finally {
      setBusy(false);
    }
  }

  function resetSim() {
    onOutage(false);
    onDown(30);
    onSimulatedFree(null);
    setVerdict({ kind: "idle" });
    setSigHex("");
    setHop(0);
  }

  return (
    <section className="topology" id="topology">
      <div className="topo-head">
        <div>
          <div className="kicker">Live network topology</div>
          <h2>From the Minna line to the bond</h2>
        </div>
        {simulatedFree !== null && <span className="badge warn">Simulated</span>}
      </div>

      <div className="topo-rail" role="list">
        {nodes.map((node, index) => (
          <div className="topo-slot" role="listitem" key={node.id}>
            {index > 0 && (
              <div className={`fiber ${hop >= index + 1 ? "lit" : ""} ${outage ? "alert" : ""}`} aria-hidden="true">
                <span className="packet" />
              </div>
            )}
            <button
              type="button"
              aria-pressed={selected === node.id}
              className={`topo-node ${selected === node.id ? "selected" : ""} ${outage && (node.id === "router" || node.id === "minna") ? "alert" : ""} ${hop === index + 1 ? "pulse-node" : ""}`}
              onClick={() => setSelected(node.id)}
            >
              <span className="topo-index">{node.index}</span>
              <span className={`topo-dot ${outage && node.id !== "escrow" && node.id !== "monitor" ? "bad" : "ok"}`} />
              <span className="topo-icon">{nodeIcon(node.id)}</span>
              <strong>{node.title}</strong>
              <span className="topo-detail">{node.detail}</span>
            </button>
          </div>
        ))}
      </div>

      <article className="inspector">
        <div className="row">
          <h3>{nodes.find((node) => node.id === selected)?.title}</h3>
          <span className="mono muted">NODE · SWM-14-MS</span>
        </div>

        {selected === "router" && (
          <div className="inspect-grid">
            <div>
              <div className="label">Subscriber plan</div>
              <p>{orbit ? `${orbit.name} · ${formatUsdc(orbit.price)} nUSDC · ${formatDuration(orbit.period_secs)} · ${formatBps(orbit.uptime_bps)} SLA` : "Reading the book…"}</p>
            </div>
            <div>
              <div className="label">Link status</div>
              <p className={outage ? "breach" : "good"}>{outage ? "LINK DROPPED" : "ONLINE"}</p>
            </div>
          </div>
        )}

        {selected === "minna" && (
          <div className="inspect-grid minna-grid">
            <div>
              <div className="label">Link status</div>
              <p className={outage ? "breach" : "good"}>{outage ? "OUTAGE DETECTED" : "ONLINE"}</p>
              <label className="switch">
                <span>Simulate outage</span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={outage}
                  onChange={(event) => onOutage(event.target.checked)}
                />
              </label>
              <div className="seg">
                {DURATIONS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className={down === item.secs ? "solid" : "ghost"}
                    onClick={() => {
                      onDown(item.secs);
                      onOutage(true);
                    }}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <label className="slider">
                <span className="row"><span>Downtime</span><strong className="num">{down}s</strong></span>
                <input
                  className="down"
                  type="range"
                  min={0}
                  max={plan.periodSecs}
                  step={plan.id === "home" ? 60 : 1}
                  value={Math.min(down, plan.periodSecs)}
                  aria-label="Simulated downtime"
                  onChange={(event) => {
                    onDown(Number(event.target.value));
                    onOutage(Number(event.target.value) > 0);
                  }}
                />
              </label>
              <div className="seg">
                {SANDBOX_PLANS.map((item) => (
                  <button key={item.id} type="button" className={item.id === plan.id ? "solid" : "ghost"} onClick={() => setPlanId(item.id)}>
                    {item.name}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="label">Live payout (est.)</div>
              <strong className="figure">{formatUsdc(credit)} nUSDC</strong>
              <p className="muted">{down}s downtime on {plan.name}. Credit uses the contract’s integer math.</p>
            </div>
            <div>
              <div className="seg proof-modes">
                {([
                  ["valid", "Valid Ed25519"],
                  ["tamper", "Tampered Sig"],
                  ["replay", "Replay Nonce"],
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={mode === id}
                    className={mode === id ? "solid" : "ghost"}
                    onClick={() => {
                      setMode(id);
                      setModeNote(`${label} selected`);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {modeNote && <p className="mode-note" role="status">{modeNote}</p>}
              <button className="solid fire" type="button" disabled={busy} onClick={() => void fireProof()}>
                {busy ? "Firing proof…" : "Fire Signed Proof"}
              </button>
              {verdict.kind !== "idle" && (
                <div className={`verdict ${verdict.kind === "ok" ? "ok" : "error"}`} role="status">
                  <strong>{verdict.title}</strong>
                  <p>{verdict.detail}</p>
                </div>
              )}
              <p className="muted">Bond protocol · proof stays local to this browser.</p>
              <button className="ghost" type="button" onClick={resetSim}>Reset</button>
            </div>
          </div>
        )}

        {selected === "monitor" && (
          <div className="inspect-grid">
            <div>
              <div className="label">Monitor public key</div>
              <p className="mono">{deployment.monitorPublic}</p>
            </div>
            <div>
              <div className="label">Signature test</div>
              <p>The live contract accepts only this monitor key. The console signs with a demo key so a judge can watch verify and reject without the monitor secret.</p>
              {sigHex && <p className="mono sig">{sigHex}</p>}
            </div>
          </div>
        )}

        {selected === "escrow" && (
          <div className="inspect-grid">
            <div>
              <div className="label">NetBond contract</div>
              <p className="mono">{deployment.contractId}</p>
              <a className="mono" href={contractUrl(deployment.contractId)} target="_blank" rel="noreferrer">
                Open on Stellar Expert
              </a>
              <CopyContractId id={deployment.contractId} />
            </div>
            <div>
              <div className="label">Free collateral</div>
              <strong className="figure">{formatUsdc(shownFree)} nUSDC</strong>
              <p className="muted">
                {simulatedFree !== null ? "Simulated balance after the local proof. " : ""}
                Reserved {book ? formatUsdc(book.bond.reserved) : "—"} · Swiftnet {shortId(deployment.isp)}
              </p>
            </div>
          </div>
        )}

        {selected !== "minna" && verdict.kind !== "idle" && (
          <div className={`verdict ${verdict.kind === "ok" ? "ok" : "error"}`} role="status">
            <strong>{verdict.title}</strong>
            <p>{verdict.detail}</p>
          </div>
        )}
      </article>
    </section>
  );
}

function CopyContractId({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="ghost copy"
      type="button"
      onClick={() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1600);
        void navigator.clipboard.writeText(id).catch(() => setCopied(false));
      }}
    >
      {copied ? "Copied" : "Copy contract ID"}
    </button>
  );
}

function wait(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function nodeIcon(id: NodeId): ReactNode {
  if (id === "router") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3.5" y="11" width="17" height="8" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M7 11V8.5M12 11V6M17 11V8.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="8" cy="15" r="0.8" fill="currentColor" />
      </svg>
    );
  }
  if (id === "minna") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 20V9" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 20h8" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="12" cy="7" r="1.4" fill="currentColor" />
        <path d="M8.2 9.2a5 5 0 0 1 7.6 0M6 11.4a8 8 0 0 1 12 0" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    );
  }
  if (id === "monitor") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M5 16.5 14.2 7.3a1.8 1.8 0 0 1 2.5 0l.9.9a1.8 1.8 0 0 1 0 2.5L8.4 20H5v-3.5Z" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M12.6 8.8 15.4 11.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3.5 20 8v8l-8 4.5L4 16V8l8-4.5Z" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M12 12 20 8M12 12v8.5M12 12 4 8" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
