"use client";

import Link from "next/link";
import { Shell } from "@/components/shell";
import { deployment } from "@/lib/deployment";
import { formatBps, formatDuration, formatUsdc, txUrl } from "@/lib/format";
import { useBook } from "@/lib/use-book";

export default function HomePage() {
  const { book, error, loading, deployed } = useBook();
  const bondFree = book ? book.bond.balance - book.bond.reserved : 0n;
  return (
    <Shell>
      <section className="hero">
        <div>
          <div className="kicker">{deployment.ispName} · {deployment.ispCity}</div>
          <h1>The ISP posts a bond. The uptime promise pays itself.</h1>
          <p className="lede">
            A subscriber prepays a Swiftnet plan in testnet USDC. Swiftnet locks the same
            amount. If the line is down past the promised uptime, a signed outage report
            credits the subscriber from that bond. Cancel anytime and the unused days come back.
          </p>
          <div className="actions">
            <Link className="solid" href="/subscriber">Subscribe</Link>
            <Link className="ghost" href="/isp">Swiftnet desk</Link>
          </div>
        </div>
        <aside className="panel">
          <div className="label">Bond still free to back new lines</div>
          <strong className="figure">{deployed && book ? `${formatUsdc(bondFree)} nUSDC` : "—"}</strong>
          <p className="muted">
            {loading ? "Reading the ledger…" : error || "Credits come from this bond, not from a support ticket."}
          </p>
        </aside>
      </section>

      <section className="grid-3">
        <article className="card">
          <div className="step-no">01</div>
          <h3>Prepay, and the bond locks</h3>
          <p>You pay the plan price. The contract reserves the same amount of Swiftnet’s deposit until the period ends.</p>
        </article>
        <article className="card">
          <div className="step-no">02</div>
          <h3>A monitor signs the outage</h3>
          <p>The report is an ed25519 signature over this contract, the subscription, and a nonce. A forged or replayed report is rejected.</p>
        </article>
        <article className="card">
          <div className="step-no">03</div>
          <h3>You pay only for uptime</h3>
          <p>Downtime past the promise is credited from the bond. Unused time is refunded from the prepayment if you cancel.</p>
        </article>
      </section>

      <section className="section">
        <h2>Plans on the book</h2>
        {!deployed && <p>Deploy the contracts to fill this list. The commands are in the README.</p>}
        <div className="grid-2">
          <div>
            {(book?.plans ?? []).map((plan) => (
              <article className="card" key={plan.id.toString()}>
                <div className="row">
                  <h3>{plan.name}</h3>
                  <strong>{formatUsdc(plan.price)} nUSDC</strong>
                </div>
                <p className="muted">
                  {formatDuration(plan.period_secs)} · promised {formatBps(plan.uptime_bps)} · {plan.subscriber_count} subscribers
                  {plan.active ? "" : " · paused"}
                </p>
              </article>
            ))}
            {deployed && book && book.plans.length === 0 && <p>No plans yet. Swiftnet can list one from the desk.</p>}
          </div>
          <div className="card">
            <h3>Sample transactions</h3>
            {deployment.sampleTxs.length === 0 ? (
              <p className="muted">Hashes from the demo walkthrough land here after the testnet script runs.</p>
            ) : (
              <ul className="tx">
                {deployment.sampleTxs.map((tx) => (
                  <li key={tx.hash}>
                    <a href={txUrl(tx.hash)} target="_blank" rel="noreferrer">{tx.label}</a>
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
