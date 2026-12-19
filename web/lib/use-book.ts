"use client";

import { useCallback, useEffect, useState } from "react";
import { loadBook, type Book } from "./chain";
import { isDeployed } from "./deployment";
import { explainError } from "./format";
import { useWallet } from "./wallet";

export function useBook() {
  const { address } = useWallet();
  const [book, setBook] = useState<Book | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(isDeployed());

  const refresh = useCallback(async () => {
    if (!isDeployed()) {
      setLoading(false);
      return;
    }
    try {
      const next = await loadBook(address);
      setBook(next);
      setError("");
    } catch (err) {
      setError(explainError(err));
    } finally {
      setLoading(false);
    }
  }, [address]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 12_000);
    return () => clearInterval(timer);
  }, [refresh]);

  return { book, error, loading, refresh, deployed: isDeployed() };
}

const TX_KEY = "netbond.txs";

export interface SavedTx {
  label: string;
  hash: string;
  at: number;
}

export function rememberTx(label: string, hash: string) {
  const prev = readTxs();
  const next = [{ label, hash, at: Date.now() }, ...prev.filter((row) => row.hash !== hash)].slice(0, 12);
  localStorage.setItem(TX_KEY, JSON.stringify(next));
}

export function readTxs(): SavedTx[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(TX_KEY) || "[]") as SavedTx[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
