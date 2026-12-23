"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Shell } from "@/components/shell";
import {
  cancel,
  changeTrust,
  drip,
  fundWithFriendbot,
  openDispute,
  subscribe,
} from "@/lib/chain";
import { deployment } from "@/lib/deployment";
import { explainError, formatBps, formatDuration, formatUsdc, statusName, txUrl, when } from "@/lib/format";
import { rememberTx, readTxs, useBook, type SavedTx } from "@/lib/use-book";
import { useWallet } from "@/lib/wallet";

export default function SubscriberPage() {
  const wallet = useWallet();
  const { book, error: loadError, refresh, deployed } = useBook();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [txs, setTxs] = useState<SavedTx[]>([]);
  useEffect(() => setTxs(readTxs()), []);

  async function run(label: string, work: () => Promise<string | void>) {
    if (!wallet.address || wallet.networkOk === false) {
      setNotice("");
      setError("Connect Freighter on Stellar Testnet first");
      return;
    }
    setBusy(label);
    setError("");
    setNotice("");
    try {
      const hash = await work();
      if (typeof hash === "string") {
        rememberTx(label, hash);
        setTxs(readTxs());
        setNotice(`${label} is on testnet.`);
      } else {
        setNotice(`${label} finished.`);
      }
      await refresh();
    } catch (err) {
      setError(explainError(err));
    } finally {
      setBusy("");
    }
  }

  const account = book?.account;
  const ready = Boolean(wallet.address && wallet.networkOk && account?.funded && account.trusted && Number(account.token) > 0);

  return (
    <Shell>
      <section className="guide" aria-label="Test in 60 seconds" data-reveal>
        <div className="kicker">01 // Test in 60 seconds</div>
        <h2>A judge can finish a line in a minute</h2>
        <ol>
          <li>
            <span>01</span>
            <strong>Connect Freighter on testnet</strong>
            <p>Use the button in the nav. The app refuses a mainnet wallet.</p>
          </li>
          <li>
            <span>02</span>
            <strong>Drip free nUSDC</strong>
            <p>Get test XLM, trust nUSDC, then take one faucet drip.</p>
          </li>
          <li>
            <span>03</span>
            <strong>Subscribe to Orbit Demo</strong>
            <p>10 nUSDC for 10 minutes. Swiftnet’s bond reserves the match.</p>
          </li>
          <li>
            <span>04</span>
            <strong>Cancel for a prorated refund</strong>
            <p>Unused time comes back. Downtime past the promise is paid from the bond.</p>
          </li>
        </ol>
        <p className="muted" style={{ marginBottom: 0 }}>
          No wallet? <Link href="/#sandbox">Open the SLA sandbox</Link> on the Bond page.
        </p>
      </section>

      <div className="kicker">02 // Subscriber portal · {deployment.ispName} · {deployment.ispCity}</div>
      <h1>Your Swiftnet line</h1>
      <p className="lede">
        Connect a Freighter wallet on testnet, take a drip of {deployment.tokenCode}, and prepay a plan.
        If the monitor reports downtime past the promise, the credit shows up here from Swiftnet’s bond.
      </p>

      {wallet.networkOk === false && <p className="banner error">Freighter is not on testnet. Switch networks before signing.</p>}
      {(error || loadError) && <p className="banner error">{error || loadError}</p>}
      {notice && <p className="banner ok">{notice}</p>}
      {wallet.error && <p className="banner error">{wallet.error}</p>}

      <div className="checklist">
        <span className={wallet.address ? "pill done" : "pill"}>1. Wallet</span>
        <span className={account?.funded ? "pill done" : "pill"}>2. Test XLM</span>
        <span className={account?.trusted ? "pill done" : "pill"}>3. Trust {deployment.tokenCode}</span>
        <span className={account && Number(account.token) > 0 ? "pill done" : "pill"}>4. Balance</span>
        <span className={book && book.mine.length > 0 ? "pill done" : "pill"}>5. Subscribed</span>
      </div>

      <article className="card" data-reveal>
        <h3>Faucet and trustline</h3>
        <p className="muted">These steps only fund a testnet account. nUSDC is play money.</p>
        <div className="actions">
          <button className="ghost" type="button" disabled={!!busy} onClick={() => run("Friendbot", async () => fundWithFriendbot(wallet.address!))}>
            Get test XLM
          </button>
          {deployed && (
            <button className="ghost" type="button" disabled={!!busy} onClick={() => run("Trustline", () => changeTrust(wallet.address!, wallet.sign))}>
              Trust {deployment.tokenCode}
            </button>
          )}
          {deployed && (
            <button className="solid" type="button" disabled={!!busy} onClick={() => run("Faucet drip", () => drip(wallet.address!, wallet.sign))}>
              Get test {deployment.tokenCode}
            </button>
          )}
          {!wallet.address && <p className="muted">These steps need Freighter on Stellar Testnet. A click without the wallet says so here.</p>}
        </div>
        {account && (
          <p className="muted">
            <span className="num">{account.xlm}</span> XLM · <span className="num">{account.token}</span> {deployment.tokenCode}
            {busy ? ` · ${busy}…` : ""}
          </p>
        )}
      </article>

      <section className="section" data-reveal>
        <h2>Plans</h2>
        <div className="stack-list">
        {(book?.plans ?? []).filter((plan) => plan.active).map((plan, index) => (
          <article className={index % 2 === 1 ? "card delay-1" : "card"} data-reveal key={plan.id.toString()}>
            <div className="row">
              <div>
                <h3>{plan.name}</h3>
                <div className="badges">
                  <span className="badge ok">{formatBps(plan.uptime_bps)} SLA</span>
                  <span className="badge">{formatDuration(plan.period_secs)}</span>
                  <span className="badge">{plan.subscriber_count} lines</span>
                </div>
              </div>
              <div>
                <strong className="num">{formatUsdc(plan.price)} nUSDC</strong>
                <div>
                  <button
                    className="solid"
                    type="button"
                    disabled={!!busy}
                    onClick={() => {
                      if (!wallet.address || wallet.networkOk === false) {
                        setError("Connect Freighter on Stellar Testnet first");
                        return;
                      }
                      if (!ready) {
                        setError("Get test XLM, trust nUSDC, and take a faucet drip before subscribing.");
                        return;
                      }
                      void run("Subscribe", () => subscribe(plan.id, wallet.address!, wallet.sign));
                    }}
                  >
                    Subscribe
                  </button>
                </div>
              </div>
            </div>
          </article>
        ))}
        {deployed && book && book.plans.length === 0 && <p>Swiftnet has not listed a plan yet.</p>}
        {!deployed && <p>The contract is not deployed in this checkout yet.</p>}
        </div>
      </section>

      <section className="section" data-reveal>
        <h2>Your subscriptions</h2>
        <div className="stack-list">
        {(book?.mine ?? []).map((sub) => {
          const plan = book?.plans.find((item) => item.id === sub.plan_id);
          const elapsed = book ? (book.now > sub.start ? book.now - sub.start : 0n) : 0n;
          const used = elapsed > sub.period_secs ? sub.period_secs : elapsed;
          const up = used > sub.downtime_secs ? used - sub.downtime_secs : 0n;
          const width = used === 0n ? 100 : Number((up * 100n) / used);
          return (
            <article className="card" key={sub.id.toString()}>
              <div className="row">
                <h3>{plan?.name ?? `Plan ${sub.plan_id}`} · #{sub.id.toString()}</h3>
                <span className="badge">{statusName(sub.status)}</span>
              </div>
              <div className="meter" title="Share of elapsed time that was up"><span style={{ width: `${width}%` }} /></div>
              <p className="muted">
                Started {when(sub.start)} · downtime <span className="num">{sub.downtime_secs.toString()}s</span> · credits{" "}
                <span className="num good">{formatUsdc(sub.credits)}</span> nUSDC
                · escrow left <span className="num">{formatUsdc(sub.escrow)}</span>
              </p>
              {sub.status === 1 && (
                <div className="actions">
                  <button className="danger" type="button" disabled={!!busy} onClick={() => run("Cancel", () => cancel(sub.id, wallet.address!, wallet.sign))}>
                    Cancel for a prorated refund
                  </button>
                  {!sub.dispute_used && (
                    <button className="ghost" type="button" disabled={!!busy} onClick={() => run("Open dispute", () => openDispute(sub.id, wallet.address!, wallet.sign))}>
                      Monitor silent? Open a dispute
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
        {book && book.mine.length === 0 && <p className="muted">No subscription on this wallet yet.</p>}
        </div>
      </section>

      <TxList txs={txs} />
    </Shell>
  );
}

function TxList({ txs }: { txs: SavedTx[] }) {
  if (txs.length === 0) return null;
  return (
    <section className="section">
      <h2>Your testnet transactions</h2>
      <ul className="tx">
        {txs.map((tx) => (
          <li key={tx.hash}>
            <a href={txUrl(tx.hash)} target="_blank" rel="noreferrer">{tx.label}</a>
            <div className="mono muted">{tx.hash}</div>
          </li>
        ))}
      </ul>
    </section>
  );
}
