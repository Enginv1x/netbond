"use client";

/**
 * Freighter, now also called Varial, through Stellar Wallets Kit.
 * Loaded only in the browser. Signing is refused unless the wallet itself
 * reports the Stellar testnet passphrase.
 */

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { TESTNET_PASSPHRASE } from "./deployment";

interface WalletValue {
  address: string | null;
  networkOk: boolean | null;
  error: string;
  missingExtension: boolean;
  connect: () => Promise<void>;
  disconnect: () => void;
  dismissNotice: () => void;
  sign: (xdr: string) => Promise<string>;
}

async function freighterInstalled(): Promise<boolean> {
  try {
    const { isConnected } = await import("@stellar/freighter-api");
    const result = await Promise.race([
      isConnected(),
      new Promise<{ isConnected: boolean }>((resolve) => {
        window.setTimeout(() => resolve({ isConnected: false }), 2000);
      }),
    ]);
    return Boolean(result.isConnected) && !("error" in result && result.error);
  } catch {
    return false;
  }
}

const WalletContext = createContext<WalletValue | null>(null);

type Kit = {
  authModal: () => Promise<{ address: string }>;
  getNetwork: () => Promise<{ network: string; networkPassphrase: string }>;
  signTransaction: (
    xdr: string,
    opts?: { networkPassphrase?: string; address?: string },
  ) => Promise<{ signedTxXdr: string }>;
  disconnect: () => Promise<void>;
};

let kitPromise: Promise<Kit> | null = null;

function loadKit(): Promise<Kit> {
  if (!kitPromise) {
    kitPromise = Promise.all([
      import("@creit.tech/stellar-wallets-kit"),
      import("@creit.tech/stellar-wallets-kit/modules/freighter"),
    ]).then(([kitMod, freighterMod]) => {
      kitMod.StellarWalletsKit.init({
        modules: [new freighterMod.VarialModule()],
        selectedWalletId: freighterMod.VARIAL_ID,
        network: kitMod.Networks.TESTNET,
      });
      return kitMod.StellarWalletsKit;
    });
  }
  return kitPromise;
}

function isTestnet(network: { network?: string; networkPassphrase?: string }): boolean {
  return network.networkPassphrase === TESTNET_PASSPHRASE || network.network === TESTNET_PASSPHRASE;
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [networkOk, setNetworkOk] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [missingExtension, setMissingExtension] = useState(false);

  const value = useMemo<WalletValue>(
    () => ({
      address,
      networkOk,
      error,
      missingExtension,
      connect: async () => {
        setError("");
        setMissingExtension(false);
        try {
          const installed = await freighterInstalled();
          if (!installed) {
            setMissingExtension(true);
            return;
          }
          const kit = await loadKit();
          const { address: next } = await kit.authModal();
          const network = await kit.getNetwork();
          const ok = isTestnet(network);
          setAddress(next);
          setNetworkOk(ok);
          if (!ok) {
            setError("Freighter is not on Stellar testnet. Switch the network, then connect again.");
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          // Closing the wallet picker is not a failure.
          if (message.toLowerCase().includes("closed the modal")) return;
          if (/not connected|not installed|not available|varial is not/i.test(message)) {
            setMissingExtension(true);
            return;
          }
          setError(message);
        }
      },
      disconnect: () => {
        setAddress(null);
        setNetworkOk(null);
        setError("");
        setMissingExtension(false);
        void loadKit().then((kit) => kit.disconnect());
      },
      dismissNotice: () => {
        setMissingExtension(false);
        setError("");
      },
      sign: async (xdr: string) => {
        if (!address) throw new Error("Connect Freighter first.");
        const kit = await loadKit();
        const network = await kit.getNetwork();
        const ok = isTestnet(network);
        setNetworkOk(ok);
        if (!ok) {
          throw new Error("Refusing to sign: the wallet is not on Stellar testnet.");
        }
        const signed = await kit.signTransaction(xdr, {
          networkPassphrase: TESTNET_PASSPHRASE,
          address,
        });
        return signed.signedTxXdr;
      },
    }),
    [address, error, missingExtension, networkOk],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletValue {
  const value = useContext(WalletContext);
  if (!value) throw new Error("useWallet must be used inside WalletProvider");
  return value;
}
