"use client";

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
      <div className="kicker">Subscriber portal</div>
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

      <div className="actions">
        {wallet.address && (
          <button className="ghost" disabled={!!busy} onClick={() => run("Friendbot", async () => fundWithFriendbot(wallet.address!))}>
            Get test XLM
          </button>
        )}
        {wallet.address && deployed && (
          <button className="ghost" disabled={!!busy} onClick={() => run("Trustline", () => changeTrust(wallet.address!, wallet.sign))}>
            Trust {deployment.tokenCode}
          </button>
        )}
        {wallet.address && deployed && (
          <button className="ghost" disabled={!!busy} onClick={() => run("Faucet drip", () => drip(wallet.address!, wallet.sign))}>
            Get test {deployment.tokenCode}
          </button>
        )}
      </div>
      {account && (
        <p className="muted">
          {account.xlm} XLM · {account.token} {deployment.tokenCode}
          {busy ? ` · ${busy}…` : ""}
        </p>
      )}

      <section className="section">
        <h2>Plans</h2>
        {(book?.plans ?? []).filter((plan) => plan.active).map((plan) => (
          <article className="card" key={plan.id.toString()}>
            <div className="row">
              <div>
                <h3>{plan.name}</h3>
                <p className="muted">
                  {formatDuration(plan.period_secs)} · promised {formatBps(plan.uptime_bps)} · {plan.subscriber_count} lines
                </p>
              </div>
              <div>
                <strong>{formatUsdc(plan.price)} nUSDC</strong>
                <div>
                  <button
                    className="solid"
                    disabled={!ready || !!busy}
                    onClick={() => run("Subscribe", () => subscribe(plan.id, wallet.address!, wallet.sign))}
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
      </section>

      <section className="section">
        <h2>Your subscriptions</h2>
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
                <span>{statusName(sub.status)}</span>
              </div>
              <div className="meter" title="Share of elapsed time that was up"><span style={{ width: `${width}%` }} /></div>
              <p className="muted">
                Started {when(sub.start)} · downtime {sub.downtime_secs.toString()}s · credits {formatUsdc(sub.credits)} nUSDC
                · escrow left {formatUsdc(sub.escrow)}
              </p>
              {sub.status === 1 && (
                <div className="actions">
                  <button className="danger" disabled={!!busy} onClick={() => run("Cancel", () => cancel(sub.id, wallet.address!, wallet.sign))}>
                    Cancel for a prorated refund
                  </button>
                  {!sub.dispute_used && (
                    <button className="ghost" disabled={!!busy} onClick={() => run("Open dispute", () => openDispute(sub.id, wallet.address!, wallet.sign))}>
                      Monitor silent? Open a dispute
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
        {book && book.mine.length === 0 && <p className="muted">No subscription on this wallet yet.</p>}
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
