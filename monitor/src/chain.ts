/**
 * Read a subscription and submit a signed outage.
 * The transaction fee is paid by the monitor account. The outage itself is
 * authorized by the ed25519 signature inside the contract call, not by
 * require_auth. Anyone who has the signature can relay it.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { encodeOutageMessage } from "./message.ts";

const here = dirname(fileURLToPath(import.meta.url));

export interface Deployment {
  network: string;
  networkPassphrase: string;
  rpcUrl: string;
  contractId: string;
  monitorPublic: string;
}

export interface Subscription {
  subscriber: string;
  isp: string;
  plan_id: bigint;
  start: bigint;
  period_secs: bigint;
  price: bigint;
  escrow: bigint;
  bond_reserved: bigint;
  credits: bigint;
  downtime_secs: bigint;
  covered_until: bigint;
  next_nonce: bigint;
  status: number;
}

export interface OutageReport {
  subId: bigint;
  nonce: bigint;
  start: bigint;
  end: bigint;
  signature: Buffer;
}

export function loadDeployment(): Deployment {
  const path = join(here, "..", "..", "web", "config", "deployment.json");
  const deployment = JSON.parse(readFileSync(path, "utf8")) as Deployment;
  if (deployment.network !== "testnet") {
    throw new Error("Refusing to run: deployment network is not testnet");
  }
  if (!deployment.networkPassphrase.includes("Test SDF Network")) {
    throw new Error("Refusing to run: passphrase is not the Stellar testnet passphrase");
  }
  if (deployment.rpcUrl.toLowerCase().includes("mainnet")) {
    throw new Error("Refusing to run: RPC url looks like mainnet");
  }
  if (!deployment.contractId.startsWith("C")) {
    throw new Error("Contract id is missing. Run scripts/deploy-testnet.sh first.");
  }
  return deployment;
}

/** Prefer MONITOR_SECRET_KEY. Otherwise read the local Stellar CLI identity. */
export function loadMonitorSecret(): string {
  const fromEnv = process.env.MONITOR_SECRET_KEY?.trim();
  if (fromEnv) {
    if (!fromEnv.startsWith("S")) {
      throw new Error("MONITOR_SECRET_KEY should be a Stellar secret key (S...)");
    }
    return fromEnv;
  }
  const out = execFileSync("stellar", ["keys", "secret", "netbond-monitor"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  if (!out.startsWith("S")) {
    throw new Error(
      "Could not read the netbond-monitor identity. Run scripts/deploy-testnet.sh, or set MONITOR_SECRET_KEY.",
    );
  }
  return out;
}

function server(deployment: Deployment) {
  return new rpc.Server(deployment.rpcUrl, { allowHttp: deployment.rpcUrl.startsWith("http://") });
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value instanceof Map) {
    return Object.fromEntries([...value.entries()].map(([key, item]) => [String(key), item]));
  }
  if (Array.isArray(value) && value.every((entry) => Array.isArray(entry) && entry.length === 2)) {
    return Object.fromEntries(value.map(([key, item]) => [String(key), item]));
  }
  if (value && typeof value === "object") return value as Record<string, unknown>;
  throw new Error("Contract returned a value this monitor does not understand");
}

function asBig(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(value);
  if (typeof value === "string") return BigInt(value);
  throw new Error(`Expected an integer, got ${typeof value}`);
}

async function simulate(
  deployment: Deployment,
  method: string,
  args: xdr.ScVal[],
  source: string,
): Promise<unknown> {
  const srv = server(deployment);
  const account = await srv.getAccount(source);
  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: deployment.networkPassphrase,
  })
    .addOperation(new Contract(deployment.contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await srv.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(sim.error);
  }
  if (!sim.result?.retval) {
    throw new Error(`${method} did not return a value`);
  }
  return scValToNative(sim.result.retval);
}

export async function ledgerNow(deployment: Deployment, source: string): Promise<bigint> {
  return asBig(await simulate(deployment, "ledger_now", [], source));
}

export async function getSubscription(
  deployment: Deployment,
  source: string,
  subId: bigint,
): Promise<Subscription> {
  const raw = asRecord(
    await simulate(deployment, "subscription", [xdrU64(subId)], source),
  );
  return {
    subscriber: String(raw.subscriber),
    isp: String(raw.isp),
    plan_id: asBig(raw.plan_id),
    start: asBig(raw.start),
    period_secs: asBig(raw.period_secs),
    price: asBig(raw.price),
    escrow: asBig(raw.escrow),
    bond_reserved: asBig(raw.bond_reserved),
    credits: asBig(raw.credits),
    downtime_secs: asBig(raw.downtime_secs),
    covered_until: asBig(raw.covered_until),
    next_nonce: asBig(raw.next_nonce),
    status: Number(raw.status),
  };
}

export function signReport(secret: string, deployment: Deployment, report: Omit<OutageReport, "signature">): OutageReport {
  const message = encodeOutageMessage({
    contractId: deployment.contractId,
    subId: report.subId,
    nonce: report.nonce,
    outageStart: report.start,
    outageEnd: report.end,
  });
  const signature = Buffer.from(Keypair.fromSecret(secret).sign(message));
  return { ...report, signature };
}

export async function submitOutage(
  deployment: Deployment,
  secret: string,
  report: OutageReport,
): Promise<string> {
  const signer = Keypair.fromSecret(secret);
  const srv = server(deployment);
  const account = await srv.getAccount(signer.publicKey());
  const tx = new TransactionBuilder(account, {
    fee: "10000000",
    networkPassphrase: deployment.networkPassphrase,
  })
    .addOperation(
      new Contract(deployment.contractId).call(
        "submit_outage",
        xdrU64(report.subId),
        xdrU64(report.nonce),
        xdrU64(report.start),
        xdrU64(report.end),
        nativeToScVal(report.signature, { type: "bytes" }),
      ),
    )
    .setTimeout(180)
    .build();

  const sim = await srv.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    throw new Error(cleanError(sim.error));
  }
  const prepared = rpc.assembleTransaction(tx, sim).build();
  prepared.sign(signer);
  const sent = await srv.sendTransaction(prepared);
  if (sent.status !== "PENDING") {
    throw new Error(`Network rejected the transaction (${sent.status})`);
  }
  const hash = sent.hash;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const result = await srv.getTransaction(hash);
    if (result.status === rpc.Api.GetTransactionStatus.SUCCESS) return hash;
    if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction failed: ${hash}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Timed out waiting for ${hash}`);
}

function xdrU64(value: bigint): xdr.ScVal {
  return nativeToScVal(value, { type: "u64" });
}

export function cleanError(error: string): string {
  return error.replace(/\s+/g, " ").slice(0, 500);
}

export function sourceAddress(secret: string): string {
  return Keypair.fromSecret(secret).publicKey();
}
