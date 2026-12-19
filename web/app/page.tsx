"use client";

import Link from "next/link";
import { Shell } from "@/components/shell";
import { BondGauge } from "@/components/gauge";
import { IconLock, IconPulse, IconSign } from "@/components/icons";
import { SlaSandbox } from "@/components/sandbox";
import { deployment } from "@/lib/deployment";
import { formatBps, formatDuration, formatUsdc, shortId, txUrl } from "@/lib/format";
import { useBook } from "@/lib/use-book";

export default function HomePage() {
  const { book, error, loading, deployed } = useBook();
  const free = book ? book.bond.balance - book.bond.reserved : 0n;
  const reserved = book?.bond.reserved ?? 0n;
  const credited = (book?.claims ?? []).reduce((sum, claim) => sum + claim.credit, 0n);

  return (
    <Shell>
      <section className="hero">
        <div data-reveal>
          <div className="kicker">{deployment.ispName} · {deployment.ispCity} // Minna link</div>
          <h1>The ISP posts a bond. The uptime promise pays itself.</h1>
          <p className="lede">
            Swiftnet locks matching bond collateral for every prepaid line in Minna.
            A missed SLA threshold pays the subscriber from that bond.
          </p>
          <div className="actions">
            <Link className="solid" href="/subscriber">Subscribe</Link>
            <Link className="ghost" href="/#sandbox">Try the SLA sandbox</Link>
          </div>
        </div>
        <aside className="panel bond-card hud delay-1" data-reveal>
          <div className="row">
            <div className="label">Live bond collateral</div>
            <span className="live"><span className="pulse" aria-hidden="true" /> Soroban testnet</span>
          </div>
          <div className="telemetry">
            <span>Minna link health</span>
            <span>SLA threshold on book</span>
            <span>Ed25519 monitor</span>
          </div>
          {deployed && book ? (
            <BondGauge
              parts={[
                { label: "Free collateral", value: free > 0n ? free : 0n, tone: "ok" },
                { label: "Reserved escrow", value: reserved, tone: "cyan" },
                { label: "Credited from bond", value: credited, tone: "warn" },
              ]}
            />
          ) : (
            <strong className="figure">—</strong>
          )}
          <p className="muted">
            {loading ? "Reading the ledger…" : error || "Ed25519 monitor reports credit downtime from this bond. Prepayment stays in escrow."}
          </p>
        </aside>
      </section>

      <SlaSandbox />

      <section className="section">
        <div className="kicker">01 // Protocol</div>
        <h2>Escrow, monitor signature, SLA credit</h2>
      <div className="grid-3">
        <article className="card step hud" data-reveal>
          <div className="icon"><IconLock /></div>
          <div className="step-no">01</div>
          <h3>Prepay, and the bond locks</h3>
          <p>You pay the plan price. The contract reserves the same amount of Swiftnet’s deposit until the period ends.</p>
        </article>
        <article className="card step hud delay-1" data-reveal>
          <div className="icon"><IconSign /></div>
          <div className="step-no">02</div>
          <h3>Ed25519 monitor verification</h3>
          <p>The report is an Ed25519 signature over this contract, the subscription, and a nonce. A forged or replayed report is rejected.</p>
        </article>
        <article className="card step hud delay-2" data-reveal>
          <div className="icon"><IconPulse /></div>
          <div className="step-no">03</div>
          <h3>You pay only for uptime</h3>
          <p>Downtime past the promise is credited from the bond. Unused time is refunded from the prepayment if you cancel.</p>
        </article>
      </div>
      </section>

      <section className="section" data-reveal>
        <div className="kicker">03 // Swiftnet plans</div>
        <h2>Plans on the book</h2>
        {!deployed && <p>Deploy the contracts to fill this list. The commands are in the README.</p>}
        <div className="grid-2">
          <div className="stack-list">
            {(book?.plans ?? []).map((plan, index) => (
              <article className={index % 2 === 1 ? "card delay-1" : "card"} data-reveal key={plan.id.toString()}>
                <div className="row">
                  <h3>{plan.name}</h3>
                  <strong className="num">{formatUsdc(plan.price)} nUSDC</strong>
                </div>
                <div className="badges">
                  <span className={plan.uptime_bps >= 9900 ? "badge ok" : "badge"}>{formatBps(plan.uptime_bps)} SLA</span>
                  <span className="badge">{formatDuration(plan.period_secs)}</span>
                  <span className="badge">{plan.subscriber_count} subscribers</span>
                  {!plan.active && <span className="badge warn">Paused</span>}
                </div>
              </article>
            ))}
            {deployed && book && book.plans.length === 0 && <p>No plans yet. Swiftnet can list one from the desk.</p>}
          </div>
          <div className="card delay-1" data-reveal>
            <h3>Sample transactions</h3>
            {deployment.sampleTxs.length === 0 ? (
              <p className="muted">Hashes from the demo walkthrough land here after the testnet script runs.</p>
            ) : (
              <ul className="tx">
                {deployment.sampleTxs.map((tx) => (
                  <li key={tx.hash}>
                    <a href={txUrl(tx.hash)} target="_blank" rel="noreferrer">{tx.label}</a>
                    <div className="mono muted">{shortId(tx.hash)}</div>
                    <div className="muted">{tx.note}</div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>
    </Shell>
  );
}
