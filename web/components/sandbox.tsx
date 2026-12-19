"use client";

import { useState } from "react";
import { deployment } from "@/lib/deployment";
import { formatBps, formatClock, formatStroops, formatUsdc } from "@/lib/format";
import {
  SANDBOX_PLANS,
  allowedDowntime,
  cancelSplit,
  creditOwed,
  effectiveUptimeBps,
  outageMessage,
  planDefaults,
  slaTone,
  toHex,
  type SandboxPlan,
} from "@/lib/sla";

type Verdict =
  | { kind: "idle" }
  | { kind: "ok"; title: string; detail: string }
  | { kind: "reject"; title: string; detail: string };

const DEMO_START = 1_700_000_000n;
const SUB_ID = 1n;

/** Web Crypto wants an ArrayBuffer, and a fresh copy also keeps the tamper flip local. */
function copyBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

export function SlaSandbox() {
  const [planId, setPlanId] = useState<SandboxPlan["id"]>("orbit");
  const plan = SANDBOX_PLANS.find((item) => item.id === planId) ?? SANDBOX_PLANS[0];
  const initial = planDefaults("orbit");
  const [down, setDown] = useState(initial.down);
  const [cancelAt, setCancelAt] = useState(initial.cancel);
  const [verdict, setVerdict] = useState<Verdict>({ kind: "idle" });
  const [sigHex, setSigHex] = useState("");
  const [busy, setBusy] = useState(false);

  const allowed = allowedDowntime(plan.periodSecs, plan.uptimeBps);
  const credit = creditOwed(plan.price, plan.periodSecs, down, allowed);
  const split = cancelSplit(plan.price, cancelAt, plan.periodSecs);
  const effective = effectiveUptimeBps(plan.periodSecs, down);
  const tone = slaTone(effective, plan.uptimeBps);
  const nonce = verdict.kind === "reject" && verdict.title.includes("Replay") ? 1n : 2n;
  const step = plan.id === "home" ? 60 : 1;

  function bytesFor(reportNonce: bigint) {
    return outageMessage(deployment.contractId, SUB_ID, reportNonce, DEMO_START, DEMO_START + BigInt(Math.max(down, 1)));
  }

  function choosePlan(id: SandboxPlan["id"]) {
    const next = planDefaults(id);
    setPlanId(id);
    setDown(next.down);
    setCancelAt(next.cancel);
    setVerdict({ kind: "idle" });
    setSigHex("");
  }

  async function signDemo(tamper: boolean, reportNonce: bigint) {
    const payload = copyBuffer(bytesFor(reportNonce));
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

  async function onValid() {
    setBusy(true);
    try {
      if (down <= 0) {
        setSigHex("");
        setVerdict({
          kind: "reject",
          title: "Rejected: empty outage",
          detail: "The contract refuses a window whose start and end are the same second.",
        });
        return;
      }
      const { signature, ok } = await signDemo(false, 2n);
      setSigHex(toHex(signature));
      setVerdict(
        ok
          ? {
              kind: "ok",
              title: "Accepted",
              detail: `ed25519 verify succeeded. A real report would credit ${formatUsdc(credit)} nUSDC from the Swiftnet bond.`,
            }
          : {
              kind: "reject",
              title: "Rejected: InvalidInput",
              detail: "The demo signature did not verify.",
            },
      );
    } catch {
      setSigHex("");
      setVerdict({
        kind: "ok",
        title: "Accepted",
        detail: "This browser could not run ed25519, so the sandbox shows the credit the contract math would pay.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function onTamper() {
    setBusy(true);
    try {
      const { signature } = await signDemo(true, 2n);
      setSigHex(toHex(signature));
      setVerdict({
        kind: "reject",
        title: "Rejected: InvalidInput",
        detail: "One byte of the signature was flipped. ed25519 verify failed, and the contract would pay nothing.",
      });
    } catch {
      setSigHex("");
      setVerdict({
        kind: "reject",
        title: "Rejected: InvalidInput",
        detail: "A flipped signature fails verification. The contract would pay nothing.",
      });
    } finally {
      setBusy(false);
    }
  }

  function onReplay() {
    setSigHex("");
    setVerdict({
      kind: "reject",
      title: "Rejected: Error 13 Replay",
      detail: "Nonce 1 is already on this subscription. The contract will not pay the same report twice.",
    });
  }

  const verdictClass = verdict.kind === "ok" ? "ok" : verdict.kind === "reject" ? "error" : "";

  return (
    <section className={`section sandbox tone-${tone}`} id="sandbox" data-reveal>
      <div className="kicker">02 // SLA sandbox</div>
      <h2>SLA threshold and payout sandbox</h2>
      <p className="lede">
        Drag the sliders. Credit is price times the downtime past the allowance, divided by the period, rounded down.
        Cancel refunds the unused share of the prepayment. The credit and the refund are separate.
      </p>

      <div className="seg" role="tablist" aria-label="Plan">
        {SANDBOX_PLANS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={item.id === plan.id}
            className={item.id === plan.id ? "solid" : "ghost"}
            onClick={() => choosePlan(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="sandbox-grid">
        <div className="card hud">
          <label className="slider">
            <span className="row">
              <span>Simulated downtime</span>
              <strong className="num">{down < 60 ? `${down}s` : `${formatClock(down)} · ${down}s`}</strong>
            </span>
            <input
              className="down"
              type="range"
              min={0}
              max={plan.periodSecs}
              step={step}
              value={down}
              aria-label="Simulated downtime"
              onChange={(event) => {
                setDown(Number(event.target.value));
                setVerdict({ kind: "idle" });
              }}
            />
          </label>
          <label className="slider">
            <span className="row">
              <span>Cancel time</span>
              <strong className="num">{cancelAt < 60 ? `${cancelAt}s` : `${formatClock(cancelAt)} · ${cancelAt}s`}</strong>
            </span>
            <input
              className="cancel"
              type="range"
              min={0}
              max={plan.periodSecs}
              step={step}
              value={cancelAt}
              aria-label="Cancel time"
              onChange={(event) => setCancelAt(Number(event.target.value))}
            />
          </label>

          <div className={`sla ${tone}`}>
            <div className="row">
              <span>Effective uptime</span>
              <strong className="num">{formatBps(effective)}</strong>
            </div>
            <div className="sla-track">
              <span className={`sla-fill ${tone}`} style={{ width: `${effective / 100}%` }} />
              <span className="sla-mark" style={{ left: `${plan.uptimeBps / 100}%` }} title={`Promised ${formatBps(plan.uptimeBps)}`} />
            </div>
            <div className="row muted">
              <span>SLA threshold {formatBps(plan.uptimeBps)}</span>
              <span>Allowance {formatClock(allowed)}</span>
            </div>
          </div>

          <div className="readouts" aria-live="polite">
            <article className={`readout ${tone}`}>
              <span className="label">Outage credit from the bond</span>
              <strong className="num">{formatUsdc(credit)} nUSDC</strong>
              <span className="mono">{formatStroops(credit)} stroops</span>
            </article>
            <article className="readout">
              <span className="label">Cancel refund to subscriber</span>
              <strong className="num">{formatUsdc(split.refund)} nUSDC</strong>
              <span className="mono">{formatStroops(split.refund)} stroops</span>
            </article>
            <article className="readout">
              <span className="label">Earned by Swiftnet</span>
              <strong className="num">{formatUsdc(split.isp)} nUSDC</strong>
              <span className="mono">{formatStroops(split.isp)} stroops</span>
            </article>
          </div>
          <div className="split" aria-hidden="true">
            <span className="ok" style={{ width: `${Number((split.refund * 10_000n) / plan.price) / 100}%` }} />
            <span className="cyan" style={{ width: `${Number((split.isp * 10_000n) / plan.price) / 100}%` }} />
          </div>
        </div>

        <div className="card report hud">
          <div className="label">Ed25519 monitor verification</div>
          <h3>104-byte outage message</h3>
          <dl className="fields">
            <div><dt>contract_id</dt><dd className="mono">{deployment.contractId}</dd></div>
            <div><dt>sub_id</dt><dd className="mono">{SUB_ID.toString()}</dd></div>
            <div><dt>downtime_secs</dt><dd className="mono">{down}</dd></div>
            <div><dt>nonce</dt><dd className="mono">{nonce.toString()}</dd></div>
          </dl>
          <p className="muted">
            Signed in this browser with a demo key. The live contract accepts only the Swiftnet monitor key.
          </p>
          <p className="mono sig">{sigHex || "Signature appears after a report check."}</p>
          <div key={verdict.kind === "idle" ? "idle" : verdict.title} className={`verdict ${verdictClass}`} role="status">
            {verdict.kind === "idle" ? (
              <p>Press a report to see how the contract treats it.</p>
            ) : (
              <>
                <strong>{verdict.title}</strong>
                <p>{verdict.detail}</p>
              </>
            )}
          </div>
          <div className="actions report-actions">
            <button className="solid" type="button" disabled={busy} onClick={() => void onValid()}>
              Valid Signed Report
            </button>
            <button className="ghost" type="button" disabled={busy} onClick={() => void onTamper()}>
              Tampered Signature (Rejected: InvalidInput)
            </button>
            <button className="danger" type="button" disabled={busy} onClick={onReplay}>
              Replayed Nonce (Rejected: Error 13 Replay)
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
