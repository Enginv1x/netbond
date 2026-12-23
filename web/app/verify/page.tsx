"use client";

import { useState } from "react";
import { Shell } from "@/components/shell";
import { loadSubscription, type Subscription } from "@/lib/chain";
import { deployment, isDeployed } from "@/lib/deployment";
import { contractUrl, explainError, formatUsdc, shortId, statusName, txUrl, when } from "@/lib/format";
import { useBook } from "@/lib/use-book";

function sample(label: string) {
  return deployment.sampleTxs.find((tx) => tx.label === label);
}

const WALKTHROUGH = [
  {
    title: "Deploy",
    detail: "NetBond, the nUSDC token, and the faucet are live on Stellar testnet.",
    badge: "Live contract",
    tone: "ok" as const,
    href: contractUrl(deployment.contractId),
    link: shortId(deployment.contractId),
  },
  {
    title: "2,000 nUSDC bond",
    detail: sample("Swiftnet bond posted")?.note ?? "Swiftnet locked the demo bond.",
    badge: "Bond posted",
    tone: "ok" as const,
    hash: sample("Swiftnet bond posted")?.hash,
  },
  {
    title: "Subscribe 10 nUSDC",
    detail: sample("Subscriber prepays Orbit Demo")?.note ?? "The Orbit Demo prepayment was escrowed.",
    badge: "Escrowed",
    tone: "cyan" as const,
    hash: sample("Subscriber prepays Orbit Demo")?.hash,
  },
  {
    title: "30s outage auto-credit 0.50 nUSDC",
    detail: sample("30 second outage credited")?.note ?? "The signed report paid 0.50 nUSDC from the bond.",
    badge: "Credited",
    tone: "ok" as const,
    hash: sample("30 second outage credited")?.hash,
  },
  {
    title: "Cancel refund",
    detail: sample("Prorated cancel")?.note ?? "Unused time returned to the subscriber.",
    badge: "Refunded",
    tone: "cyan" as const,
    hash: sample("Prorated cancel")?.hash,
  },
  {
    title: "Forged and replayed reports",
    detail: "A tampered signature and a reused nonce were rejected before the credit. Neither attempt became a transaction.",
    badge: "Rejected",
    tone: "bad" as const,
  },
];

export default function VerifyPage() {
  const { book } = useBook();
  const [id, setId] = useState("1");
  const [sub, setSub] = useState<Subscription | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function lookup(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const source = deployment.admin;
      if (!source) throw new Error("Deploy first so there is an account to simulate against.");
      setSub(await loadSubscription(BigInt(id), source));
    } catch (err) {
      setSub(null);
      setError(explainError(err));
    } finally {
      setBusy(false);
    }
  }

  const credited = (book?.claims ?? []).reduce((sum, claim) => sum + claim.credit, 0n);

  return (
    <Shell>
      <div className="kicker">01 // On-chain audit · {deployment.ispName} · {deployment.ispCity}</div>
      <h1>Anyone can read the book</h1>
      <p className="lede">
        A subscription’s credits, downtime, and nonce are on the contract. This page does not
        need the monitor’s secret. It only reads testnet.
      </p>

      <div className="badges">
        <span className="badge ok">Testnet</span>
        <span className="badge">Bond {book ? `${formatUsdc(book.bond.balance)} nUSDC` : "…"}</span>
        <span className="badge">Plans {book ? book.plans.length : "…"}</span>
        <span className="badge">Claims {book ? book.claims.length : "…"}</span>
        <span className="badge warn">Credited {book ? formatUsdc(credited) : "…"}</span>
        {book && <span className="badge">Ledger {when(book.now)}</span>}
      </div>

      <section className="section">
        <div className="kicker">02 // Soroban settlement</div>
        <h2>Transaction timeline</h2>
        <p className="muted">The published walkthrough, in the order a judge can replay it.</p>
        <ol className="timeline">
          {WALKTHROUGH.map((step, index) => (
            <li key={step.title} className={index % 3 === 1 ? "delay-1" : index % 3 === 2 ? "delay-2" : undefined} data-reveal>
              <span className="dot">{String(index + 1).padStart(2, "0")}</span>
              <article className="card">
                <div className="row">
                  <h3>{step.title}</h3>
                  <span className={`badge ${step.tone}`}>{step.badge}</span>
                </div>
                <p className="muted">{step.detail}</p>
                {step.hash && (
                  <a className="mono" href={txUrl(step.hash)} target="_blank" rel="noreferrer">
                    {step.hash}
                  </a>
                )}
                {step.href && (
                  <p className="idrow">
                    <a className="mono" href={step.href} target="_blank" rel="noreferrer">
                      {step.link}
                    </a>
                    <CopyId id={deployment.contractId} />
                  </p>
                )}
              </article>
            </li>
          ))}
        </ol>
      </section>

      {!isDeployed() && <p className="banner">Deploy the contracts before looking a line up.</p>}
      <section className="section">
        <h2>Look up a subscription</h2>
        <form className="actions" onSubmit={lookup}>
          <input aria-label="Subscription id" value={id} onChange={(event) => setId(event.target.value)} />
          <button className="solid" disabled={busy || !isDeployed()} type="submit">{busy ? "Reading…" : "Look up"}</button>
        </form>
        {error && <p className="banner error">{error}</p>}
        {sub && (
          <article className="card section">
            <div className="row">
              <h3>Subscription {sub.id.toString()}</h3>
              <span className="badge">{statusName(sub.status)}</span>
            </div>
            <p>Subscriber: <span className="mono">{shortId(sub.subscriber)}</span></p>
            <p>Credits paid from the bond: <strong className="good num">{formatUsdc(sub.credits)} nUSDC</strong></p>
            <p>Downtime recorded: <span className="num">{sub.downtime_secs.toString()}</span> seconds</p>
            <p>Next nonce the monitor must use: <span className="num">{sub.next_nonce.toString()}</span></p>
            <p>Escrow still held: <span className="num">{formatUsdc(sub.escrow)}</span> nUSDC</p>
            <p className="muted">Started {when(sub.start)}. Covered through {when(sub.covered_until)}.</p>
          </article>
        )}
      </section>

      <section className="section">
        <h2>Latest claims</h2>
        <div className="stack-list">
        {(book?.claims ?? []).map((claim) => (
          <article className="card" key={claim.id.toString()}>
            <div className="row">
              <h3>Claim {claim.id.toString()}</h3>
              <span className="badge ok">{formatUsdc(claim.credit)} nUSDC</span>
            </div>
            <p className="muted">
              Line {claim.sub_id.toString()} · {claim.downtime_secs.toString()} seconds · nonce {claim.nonce.toString()} · {when(claim.at)}
            </p>
          </article>
        ))}
        {book && book.claims.length === 0 && <p className="muted">No claims yet.</p>}
        </div>
      </section>
    </Shell>
  );
}

function CopyId({ id }: { id: string }) {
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
