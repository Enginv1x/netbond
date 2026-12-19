"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { deployment, isDeployed } from "@/lib/deployment";
import { accountUrl, contractUrl, shortId } from "@/lib/format";
import { useWallet } from "@/lib/wallet";
import { OrbitBackdrop } from "@/components/orbit";
import type { ReactNode } from "react";

const links = [
  { href: "/", label: "Bond" },
  { href: "/subscriber", label: "Subscriber" },
  { href: "/isp", label: "Swiftnet" },
  { href: "/verify", label: "Verify" },
];

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const wallet = useWallet();
  useReveal(path);
  return (
    <div className="shell">
      <OrbitBackdrop />
      <div className="orbit-veil" aria-hidden="true" />
      <header className="topbar">
        <div className="wrap top">
          <Link href="/" className="brand">
            <strong>NetBond</strong>
            <span>Swiftnet · {deployment.ispCity}</span>
          </Link>
          <span className="status-pill" role="status">
            <span className="pulse" aria-hidden="true" />
            STELLAR TESTNET
          </span>
          <nav className="nav">
            {links.map((link) => (
              <Link key={link.href} href={link.href} aria-current={path === link.href ? "page" : undefined}>
                {link.label}
              </Link>
            ))}
          </nav>
          {wallet.address ? (
            <button className="ghost" onClick={wallet.disconnect} title={wallet.address}>
              {shortId(wallet.address)}
            </button>
          ) : (
            <button className="solid connect" onClick={() => void wallet.connect()}>
              <span className="connect-full">Connect Freighter</span>
              <span className="connect-short">Connect</span>
            </button>
          )}
        </div>
      </header>
      <main className="wrap main">{children}</main>
      <footer className="wrap foot">
        <div>Testnet only. nUSDC is play money issued for this demo. Nothing here touches Stellar mainnet.</div>
        {isDeployed() ? (
          <div className="ids">
            <Id label="NetBond" id={deployment.contractId} href={contractUrl(deployment.contractId)} />
            <Id label="nUSDC" id={deployment.tokenContractId} href={contractUrl(deployment.tokenContractId)} />
            <Id label="Faucet" id={deployment.faucetContractId} href={contractUrl(deployment.faucetContractId)} />
            <Id label="Swiftnet" id={deployment.isp} href={accountUrl(deployment.isp)} />
          </div>
        ) : (
          <p>Contract ids appear here after scripts/deploy-testnet.sh writes web/config/deployment.json.</p>
        )}
      </footer>
    </div>
  );
}

/** Reveal on scroll. Content stays visible until this script runs. */
function useReveal(path: string) {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("js");
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const seen = new WeakSet<HTMLElement>();
    const timers = new Map<HTMLElement, number>();

    const show = (node: HTMLElement) => {
      node.classList.add("is-in");
      const timer = timers.get(node);
      if (timer) window.clearTimeout(timer);
      timers.delete(node);
    };

    if (reduce) {
      const revealAll = () => {
        document.querySelectorAll<HTMLElement>("[data-reveal]").forEach((node) => node.classList.add("is-in"));
      };
      revealAll();
      const mutations = new MutationObserver(revealAll);
      mutations.observe(document.body, { childList: true, subtree: true });
      return () => mutations.disconnect();
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          show(entry.target as HTMLElement);
          observer.unobserve(entry.target);
        }
      },
      { threshold: 0.08, rootMargin: "0px 0px -6% 0px" },
    );

    const watch = (node: HTMLElement) => {
      if (seen.has(node) || node.classList.contains("is-in")) return;
      seen.add(node);
      observer.observe(node);
      timers.set(
        node,
        window.setTimeout(() => show(node), 1600),
      );
    };

    const scan = () => {
      document.querySelectorAll<HTMLElement>("[data-reveal]").forEach(watch);
    };
    scan();
    const mutations = new MutationObserver(scan);
    mutations.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      mutations.disconnect();
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [path]);
}

function Id({ label, id, href }: { label: string; id: string; href: string }) {
  if (!id) return null;
  return (
    <div className="idrow">
      <span>{label}</span>
      <a className="mono" href={href} target="_blank" rel="noreferrer">
        {id}
      </a>
    </div>
  );
}
