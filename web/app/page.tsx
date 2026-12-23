"use client";

import Link from "next/link";
import { useState } from "react";
import { Shell } from "@/components/shell";
import { FiberGlobe } from "@/components/globe";
import { TopologyConsole } from "@/components/topology";
import { SlaSandbox } from "@/components/sandbox";
import { formatUsdc } from "@/lib/format";
import { SANDBOX_PLANS, allowedDowntime, creditOwed } from "@/lib/sla";
import { useBook } from "@/lib/use-book";

const ORBIT = SANDBOX_PLANS[0];

function orbitCredit(downSecs: number) {
  return creditOwed(ORBIT.price, ORBIT.periodSecs, downSecs, allowedDowntime(ORBIT.periodSecs, ORBIT.uptimeBps));
}

export default function HomePage() {
  const { book, error, loading } = useBook();
  const [outage, setOutage] = useState(false);
  const [down, setDown] = useState(30);
  const [simulatedFree, setSimulatedFree] = useState<bigint | null>(null);
  const [flash, setFlash] = useState("");

  const free = book ? book.bond.balance - book.bond.reserved : 0n;
  const credited = (book?.claims ?? []).reduce((sum, claim) => sum + claim.credit, 0n);
  const shownFree = simulatedFree ?? free;
  const planCount = book?.plans.length ?? 0;

  function applyOutage(next: boolean, secs = down) {
    setOutage(next);
    setDown(secs);
    if (!next) {
      setSimulatedFree(null);
      return;
    }
    const credit = orbitCredit(secs);
    setSimulatedFree(free > credit ? free - credit : 0n);
  }

  function simulate() {
    const next = !outage;
    applyOutage(next, 30);
    setFlash(next ? "Outage simulated. Minna is down for 30s." : "Outage cleared. The Minna link is live.");
    document.getElementById("topology")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <Shell>
      <section className={`hero-stage ${outage ? "is-outage" : ""}`}>
        <div className="hero-copy">
          <h1>Uptime backed by escrow</h1>
          <p className="hero-sub">Swiftnet · Minna · Stellar testnet</p>
          <div className="actions">
            <button className={`solid simulate ${outage ? "simulate-on" : ""}`} type="button" onClick={simulate}>
              <span>{outage ? "Clear Outage" : "Simulate 30s Outage"}</span>
              <span className="sim-badge">{outage ? "On" : "30s"}</span>
            </button>
            <Link className="ghost" href="/subscriber">Subscribe</Link>
          </div>
          {flash && (
            <p className={`sim-flash ${outage ? "on" : ""}`} role="status">
              {flash}
            </p>
          )}
        </div>
        <div className="hero-globe">
          <FiberGlobe outage={outage} status={outage ? "Outage" : "Link live"} />
          <aside className="bond-float">
            <div className="label">Bond</div>
            <strong className="num">{book ? `${formatUsdc(shownFree)} nUSDC` : loading ? "…" : "—"}</strong>
            <span className="verified"><i /> {simulatedFree !== null ? "Simulated" : "Verified"}</span>
          </aside>
        </div>
      </section>

      <section className="metric-strip" aria-label="Live bond metrics">
        <article>
          <div className="label">Bond collateral</div>
          <strong className="num">{book ? `${formatUsdc(free)} nUSDC` : "—"}</strong>
          <span>Stellar testnet</span>
        </article>
        <article>
          <div className="label">Auto-credited</div>
          <strong className="num">{book ? `${formatUsdc(credited)} nUSDC` : "—"}</strong>
          <span>Paid from the bond</span>
        </article>
        <article>
          <div className="label">Active plans</div>
          <strong className="num">{book ? planCount : "—"}</strong>
          <span>Ed25519 monitor · Verified</span>
        </article>
      </section>
      {error && <p className="banner error">{error}</p>}

      <TopologyConsole
        book={book}
        free={free}
        outage={outage}
        down={down}
        onOutage={(next) => {
          setOutage(next);
          if (!next) {
            setDown(30);
            setSimulatedFree(null);
            setFlash("Outage cleared. The Minna link is live.");
            return;
          }
          const credit = orbitCredit(down);
          setSimulatedFree(free > credit ? free - credit : 0n);
          setFlash("Outage simulated. The Minna link is down.");
        }}
        onDown={setDown}
        simulatedFree={simulatedFree}
        onSimulatedFree={setSimulatedFree}
      />

      <SlaSandbox />
    </Shell>
  );
}
