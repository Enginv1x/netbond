"use client";

import { useState } from "react";
import { Shell } from "@/components/shell";
import { UtilizationBar } from "@/components/gauge";
import { createPlan, depositBond, openDispute, withdrawBond } from "@/lib/chain";
import { deployment } from "@/lib/deployment";
import {
  explainError,
  formatBps,
  formatDuration,
  formatUsdc,
  parseUsdc,
  shortId,
  statusName,
  when,
} from "@/lib/format";
import { rememberTx, useBook } from "@/lib/use-book";
import { useWallet } from "@/lib/wallet";

export default function IspPage() {
  const wallet = useWallet();
  const { book, error: loadError, refresh, deployed } = useBook();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("Swiftnet Home 50");
  const [price, setPrice] = useState("30");
  const [days, setDays] = useState("30");
  const [uptime, setUptime] = useState("99");
  const [bondAmount, setBondAmount] = useState("100");

  async function run(label: string, work: () => Promise<string>) {
    if (!wallet.address || wallet.networkOk === false) {
      setError("Connect Freighter on Stellar Testnet first");
      return;
    }
    setBusy(label);
    setError("");
    try {
      const hash = await work();
      rememberTx(label, hash);
      setNotice(`${label} is on testnet.`);
      await refresh();
    } catch (err) {
      setError(explainError(err));
    } finally {
      setBusy("");
    }
  }

  const free = book ? book.bond.balance - book.bond.reserved : 0n;
  const credited = (book?.claims ?? []).reduce((sum, claim) => sum + claim.credit, 0n);
  const isSwiftnet = wallet.address && wallet.address === deployment.isp;

  return (
    <Shell>
      <div className="kicker">01 // {deployment.ispName} desk · {deployment.ispCity}</div>
      <h1>The bond behind the promise</h1>
      <p className="lede">
        Post a plan, lock nUSDC, and watch credits leave the bond when a monitor report is accepted.
        {deployment.isp ? ` The published Swiftnet account is ${shortId(deployment.isp)}.` : ""}
        {isSwiftnet ? " This wallet is that account." : " A connected wallet can open its own ISP book."}
      </p>
      {(error || loadError || wallet.error) && <p className="banner error">{error || loadError || wallet.error}</p>}
      {notice && <p className="banner ok">{notice}</p>}

      <section className="grid-3">
        <article className="panel hud" data-reveal>
          <div className="label">Bond collateral</div>
          <strong className="figure">{book ? formatUsdc(book.bond.balance) : "—"}</strong>
        </article>
        <article className="panel hud delay-1" data-reveal>
          <div className="label">Reserved escrow</div>
          <strong className="figure">{book ? formatUsdc(book.bond.reserved) : "—"}</strong>
        </article>
        <article className="panel hud delay-2" data-reveal>
          <div className="label">Free to withdraw</div>
          <strong className="figure good">{book ? formatUsdc(free) : "—"}</strong>
        </article>
      </section>

      <section className="card hud section" data-reveal>
        <h3>Bond collateral utilization</h3>
        {book ? (
          <>
            <UtilizationBar
              totalLabel="Deposited"
              total={book.bond.balance}
              parts={[
                { label: "Reserved", value: book.bond.reserved, tone: "cyan" },
                { label: "Free to withdraw", value: free > 0n ? free : 0n, tone: "ok" },
              ]}
            />
            <p className="muted">
              <span className="num">{formatUsdc(credited)}</span> nUSDC already credited out of this bond on recent claims.
            </p>
          </>
        ) : (
          <p className="muted">Reading the ledger…</p>
        )}
      </section>

      <section className="grid-2 section" data-reveal>
        <form
          className="card stack"
          onSubmit={(event) => {
            event.preventDefault();
            const wholeDays = Number(days);
            const pct = Number(uptime);
            if (!Number.isFinite(wholeDays) || wholeDays <= 0) {
              setError("Period has to be a number of days.");
              return;
            }
            if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
              setError("Uptime has to be between 0 and 100.");
              return;
            }
            void run("Create plan", () =>
              createPlan(
                {
                  name,
                  price: parseUsdc(price),
                  periodSecs: BigInt(Math.round(wholeDays * 86_400)),
                  uptimeBps: Math.round(pct * 100),
                },
                wallet.address!,
                wallet.sign,
              ),
            );
          }}
        >
          <h3>List a plan</h3>
          <label>Name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={32} /></label>
          <label>Price ({deployment.tokenCode})<input value={price} onChange={(event) => setPrice(event.target.value)} /></label>
          <label>Period in days<input value={days} onChange={(event) => setDays(event.target.value)} /></label>
          <label>Promised uptime %<input value={uptime} onChange={(event) => setUptime(event.target.value)} /></label>
          <button className="solid" disabled={!deployed || !!busy} type="submit">{busy || "Create plan"}</button>
        </form>

        <form
          className="card stack"
          onSubmit={(event) => {
            event.preventDefault();
            void run("Deposit bond", () => depositBond(parseUsdc(bondAmount), wallet.address!, wallet.sign));
          }}
        >
          <h3>Post or withdraw bond</h3>
          <p className="muted">Only the free part can come back out. Reserved bond stays until the line is closed or credited.</p>
          <label>Amount ({deployment.tokenCode})<input value={bondAmount} onChange={(event) => setBondAmount(event.target.value)} /></label>
          <div className="actions">
            <button className="solid" disabled={!deployed || !!busy} type="submit">Deposit</button>
            <button
              className="ghost"
              type="button"
              disabled={!deployed || !!busy}
              onClick={() => run("Withdraw bond", () => withdrawBond(parseUsdc(bondAmount), wallet.address!, wallet.sign))}
            >
              Withdraw free
            </button>
          </div>
        </form>
      </section>

      <section className="section">
        <h2>Subscribers</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Id</th><th>Subscriber</th><th>Status</th><th>Credits</th><th>Escrow</th><th></th>
              </tr>
            </thead>
            <tbody>
              {(book?.ispSubs ?? []).map((sub) => (
                <tr key={sub.id.toString()}>
                  <td className="mono">{sub.id.toString()}</td>
                  <td className="mono">{shortId(sub.subscriber)}</td>
                  <td>{statusName(sub.status)}</td>
                  <td className="num">{formatUsdc(sub.credits)}</td>
                  <td className="num">{formatUsdc(sub.escrow)}</td>
                  <td>
                    {sub.status === 1 && !sub.dispute_used && wallet.address === sub.isp && (
                      <button className="ghost" disabled={!!busy} onClick={() => run("Open dispute", () => openDispute(sub.id, wallet.address!, wallet.sign))}>
                        Dispute
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {book && book.ispSubs.length === 0 && <p className="muted">No subscribers on the published Swiftnet account yet.</p>}
      </section>

      <section className="section">
        <h2>Recent claims</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Claim</th><th>Line</th><th>Downtime</th><th>Credit</th><th>When</th></tr>
            </thead>
            <tbody>
              {(book?.claims ?? []).map((claim) => (
                <tr key={claim.id.toString()}>
                  <td className="mono">{claim.id.toString()}</td>
                  <td className="mono">{claim.sub_id.toString()}</td>
                  <td>{formatDuration(claim.downtime_secs)}</td>
                  <td className="good num">{formatUsdc(claim.credit)}</td>
                  <td>{when(claim.at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="section">
        <h2>Plans</h2>
        <div className="stack-list">
        {(book?.plans ?? []).map((plan, index) => (
          <article className={index % 2 === 1 ? "card delay-1" : "card"} data-reveal key={plan.id.toString()}>
            <div className="row">
              <h3>{plan.name}</h3>
              <span className={plan.active ? "badge ok" : "badge warn"}>{plan.active ? "On sale" : "Paused"}</span>
            </div>
            <p className="muted">
              <span className="num">{formatUsdc(plan.price)}</span> · {formatDuration(plan.period_secs)} · {formatBps(plan.uptime_bps)} · {plan.subscriber_count} lines
            </p>
          </article>
        ))}
        </div>
      </section>
      <p className="muted">Outage reports are submitted by the monitor, not from this desk. A credit row above is the proof one landed.</p>
    </Shell>
  );
}
