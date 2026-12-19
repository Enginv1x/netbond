"use client";

import { useState } from "react";
import { Shell } from "@/components/shell";
import { loadSubscription, type Subscription } from "@/lib/chain";
import { deployment, isDeployed } from "@/lib/deployment";
import { explainError, formatUsdc, shortId, statusName, when } from "@/lib/format";
import { useBook } from "@/lib/use-book";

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

  return (
    <Shell>
      <div className="kicker">Public check</div>
      <h1>Anyone can read the book</h1>
      <p className="lede">
        A subscription’s credits, downtime, and nonce are on the contract. This page does not
        need the monitor’s secret. It only reads testnet.
      </p>
      {!isDeployed() && <p className="banner">Deploy the contracts before looking a line up.</p>}
      <form className="actions" onSubmit={lookup}>
        <input aria-label="Subscription id" value={id} onChange={(event) => setId(event.target.value)} />
        <button className="solid" disabled={busy || !isDeployed()} type="submit">{busy ? "Reading…" : "Look up"}</button>
      </form>
      {error && <p className="banner error">{error}</p>}
      {sub && (
        <article className="card section">
          <h3>Subscription {sub.id.toString()}</h3>
          <p>Status: {statusName(sub.status)}</p>
          <p>Subscriber: <span className="mono">{shortId(sub.subscriber)}</span></p>
          <p>Credits paid from the bond: <strong className="good">{formatUsdc(sub.credits)} nUSDC</strong></p>
          <p>Downtime recorded: {sub.downtime_secs.toString()} seconds</p>
          <p>Next nonce the monitor must use: {sub.next_nonce.toString()}</p>
          <p>Escrow still held: {formatUsdc(sub.escrow)} nUSDC</p>
          <p className="muted">Started {when(sub.start)}. Covered through {when(sub.covered_until)}.</p>
        </article>
      )}
      <section className="section">
        <h2>Latest claims</h2>
        {(book?.claims ?? []).map((claim) => (
          <p key={claim.id.toString()}>
            Claim {claim.id.toString()} on line {claim.sub_id.toString()} paid {formatUsdc(claim.credit)} nUSDC
            for {claim.downtime_secs.toString()} seconds.
          </p>
        ))}
        {book && book.claims.length === 0 && <p className="muted">No claims yet.</p>}
      </section>
    </Shell>
  );
}
