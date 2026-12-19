"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { deployment, isDeployed } from "@/lib/deployment";
import { accountUrl, contractUrl, shortId } from "@/lib/format";
import { useWallet } from "@/lib/wallet";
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
  return (
    <div className="shell">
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
