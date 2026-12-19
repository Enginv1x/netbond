/**
 * Talks to the NetBond contract on Stellar testnet.
 *
 * Reads are simulated and not submitted, so they cost nothing. Writes are
 * built here, signed by the connected wallet, and then submitted. Every
 * returned hash is a testnet transaction.
 */

import {
  Asset,
  Contract,
  Horizon,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  TESTNET_PASSPHRASE,
  browserHorizon,
  browserRpc,
  deployment,
  isDeployed,
} from "./deployment";

export interface Plan {
  id: bigint;
  isp: string;
  name: string;
  price: bigint;
  period_secs: bigint;
  uptime_bps: number;
  active: boolean;
  subscriber_count: number;
}

export interface Subscription {
  id: bigint;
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
  dispute_deadline: bigint;
  dispute_used: boolean;
  has_proposal: boolean;
  proposal_refund: bigint;
  proposal_credit: bigint;
  proposal_by_subscriber: boolean;
}

export interface Bond {
  balance: bigint;
  reserved: bigint;
}

export interface Claim {
  id: bigint;
  sub_id: bigint;
  nonce: bigint;
  outage_start: bigint;
  outage_end: bigint;
  downtime_secs: bigint;
  credit: bigint;
  at: bigint;
}

export interface Globals {
  admin: string;
  token: string;
  monitor: string;
  dispute_window_secs: bigint;
  plan_count: bigint;
  sub_count: bigint;
  claim_count: bigint;
}

export interface AccountState {
  funded: boolean;
  xlm: string;
  token: string;
  trusted: boolean;
}

export interface Book {
  now: bigint;
  globals: Globals;
  plans: Plan[];
  claims: Claim[];
  bond: Bond;
  ispSubs: Subscription[];
  mine: Subscription[];
  account: AccountState | null;
}

export type Signer = (xdr: string) => Promise<string>;

function requireDeployed() {
  if (!isDeployed()) {
    throw new Error("The contracts are not in web/config/deployment.json yet. Run scripts/deploy-testnet.sh.");
  }
  if (deployment.network !== "testnet" || !deployment.networkPassphrase.includes("Test SDF Network")) {
    throw new Error("This app only talks to Stellar testnet.");
  }
}

function rpcServer() {
  return new rpc.Server(browserRpc(), { allowHttp: true });
}

function horizonServer() {
  return new Horizon.Server(browserHorizon(), { allowHttp: true });
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value instanceof Map) {
    return Object.fromEntries([...value.entries()].map(([key, item]) => [String(key), item]));
  }
  if (Array.isArray(value) && value.every((entry) => Array.isArray(entry) && entry.length === 2)) {
    return Object.fromEntries(value.map(([key, item]) => [String(key), item]));
  }
  if (value && typeof value === "object") return value as Record<string, unknown>;
  throw new Error("The contract returned a value this page does not understand");
}

function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (value instanceof Map) return [...value.values()];
  return [];
}

function asBig(value: unknown): bigint {
  if (typeof value === "bigint") return value;
  if (typeof value === "number") return BigInt(value);
  if (typeof value === "string" && value !== "") return BigInt(value);
  throw new Error("Expected a whole number from the contract");
}

function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(value)) return value.toString("hex");
  return String(value ?? "");
}

function scU64(value: bigint): xdr.ScVal {
  return nativeToScVal(value, { type: "u64" });
}

function scI128(value: bigint): xdr.ScVal {
  return nativeToScVal(value, { type: "i128" });
}

function scU32(value: number): xdr.ScVal {
  return nativeToScVal(value, { type: "u32" });
}

function scAddress(value: string): xdr.ScVal {
  return nativeToScVal(value, { type: "address" });
}

function readPlan(value: unknown): Plan {
  const row = asRecord(value);
  const plan = asRecord(row.plan);
  return {
    id: asBig(row.id),
    isp: asText(plan.isp),
    name: asText(plan.name),
    price: asBig(plan.price),
    period_secs: asBig(plan.period_secs),
    uptime_bps: Number(plan.uptime_bps),
    active: Boolean(plan.active),
    subscriber_count: Number(plan.subscriber_count),
  };
}

function readSub(value: unknown): Subscription {
  const row = asRecord(value);
  const sub = asRecord(row.sub);
  return {
    id: asBig(row.id),
    subscriber: asText(sub.subscriber),
    isp: asText(sub.isp),
    plan_id: asBig(sub.plan_id),
    start: asBig(sub.start),
    period_secs: asBig(sub.period_secs),
    price: asBig(sub.price),
    escrow: asBig(sub.escrow),
    bond_reserved: asBig(sub.bond_reserved),
    credits: asBig(sub.credits),
    downtime_secs: asBig(sub.downtime_secs),
    covered_until: asBig(sub.covered_until),
    next_nonce: asBig(sub.next_nonce),
    status: Number(sub.status),
    dispute_deadline: asBig(sub.dispute_deadline),
    dispute_used: Boolean(sub.dispute_used),
    has_proposal: Boolean(sub.has_proposal),
    proposal_refund: asBig(sub.proposal_refund),
    proposal_credit: asBig(sub.proposal_credit),
    proposal_by_subscriber: Boolean(sub.proposal_by_subscriber),
  };
}

function readClaim(value: unknown): Claim {
  const row = asRecord(value);
  return {
    id: asBig(row.id),
    sub_id: asBig(row.sub_id),
    nonce: asBig(row.nonce),
    outage_start: asBig(row.outage_start),
    outage_end: asBig(row.outage_end),
    downtime_secs: asBig(row.downtime_secs),
    credit: asBig(row.credit),
    at: asBig(row.at),
  };
}

function readBond(value: unknown): Bond {
  const row = asRecord(value);
  return { balance: asBig(row.balance), reserved: asBig(row.reserved) };
}

function readGlobals(value: unknown): Globals {
  const row = asRecord(value);
  return {
    admin: asText(row.admin),
    token: asText(row.token),
    monitor: asText(row.monitor),
    dispute_window_secs: asBig(row.dispute_window_secs),
    plan_count: asBig(row.plan_count),
    sub_count: asBig(row.sub_count),
    claim_count: asBig(row.claim_count),
  };
}

async function simulate(method: string, args: xdr.ScVal[], source: string): Promise<unknown> {
  requireDeployed();
  const server = rpcServer();
  const account = await server.getAccount(source);
  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(new Contract(deployment.contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const result = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(result)) {
    throw new Error(result.error);
  }
  if (!result.result?.retval) {
    throw new Error(`${method} did not return a value`);
  }
  return scValToNative(result.result.retval);
}

async function submit(
  contractId: string,
  method: string,
  args: xdr.ScVal[],
  publicKey: string,
  sign: Signer,
): Promise<string> {
  requireDeployed();
  const server = rpcServer();
  const account = await server.getAccount(publicKey);
  const built = new TransactionBuilder(account, {
    fee: "10000000",
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(180)
    .build();
  const simulated = await server.simulateTransaction(built);
  if (rpc.Api.isSimulationError(simulated)) {
    throw new Error(simulated.error);
  }
  const prepared = rpc.assembleTransaction(built, simulated).build();
  const signedXdr = await sign(prepared.toXDR());
  const signed = TransactionBuilder.fromXDR(signedXdr, TESTNET_PASSPHRASE);
  const sent = await server.sendTransaction(signed);
  if (sent.status === "ERROR") {
    throw new Error("The network rejected the transaction before it was included.");
  }
  if (sent.status === "TRY_AGAIN_LATER") {
    throw new Error("The testnet is busy. Wait a few seconds and try again.");
  }
  const hash = sent.hash;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const result = await server.getTransaction(hash);
    if (result.status === rpc.Api.GetTransactionStatus.SUCCESS) return hash;
    if (result.status === rpc.Api.GetTransactionStatus.FAILED) {
      throw new Error(`Transaction failed: ${hash}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`Still waiting on ${hash}. Look it up on stellar.expert.`);
}

export async function loadAccount(address: string): Promise<AccountState> {
  const response = await fetch(`${browserHorizon()}/accounts/${address}`);
  if (response.status === 404) {
    return { funded: false, xlm: "0", token: "0", trusted: false };
  }
  if (!response.ok) {
    throw new Error("Could not read the account from Horizon");
  }
  const body = (await response.json()) as {
    balances: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }>;
  };
  const native = body.balances.find((row) => row.asset_type === "native");
  const token = body.balances.find(
    (row) => row.asset_code === deployment.tokenCode && row.asset_issuer === deployment.tokenIssuer,
  );
  return {
    funded: true,
    xlm: native?.balance ?? "0",
    token: token?.balance ?? "0",
    trusted: Boolean(token),
  };
}

export async function loadBook(viewer: string | null): Promise<Book> {
  requireDeployed();
  const source = viewer && viewer.startsWith("G") ? viewer : deployment.admin;
  const [nowRaw, globalsRaw, plansRaw, claimsRaw, bondRaw, ispSubsRaw, mineRaw, account] = await Promise.all([
    simulate("ledger_now", [], source),
    simulate("globals", [], source),
    simulate("all_plans", [], source),
    simulate("recent_claims", [scU32(20)], source),
    deployment.isp
      ? simulate("bond", [scAddress(deployment.isp)], source)
      : Promise.resolve({ balance: 0n, reserved: 0n }),
    deployment.isp
      ? simulate("isp_subscriptions", [scAddress(deployment.isp)], source)
      : Promise.resolve([]),
    viewer ? simulate("user_subscriptions", [scAddress(viewer)], source) : Promise.resolve([]),
    viewer ? loadAccount(viewer) : Promise.resolve(null),
  ]);
  return {
    now: asBig(nowRaw),
    globals: readGlobals(globalsRaw),
    plans: asList(plansRaw).map(readPlan),
    claims: asList(claimsRaw).map(readClaim),
    bond: readBond(bondRaw),
    ispSubs: asList(ispSubsRaw).map(readSub),
    mine: asList(mineRaw).map(readSub),
    account,
  };
}

export async function loadSubscription(id: bigint, source: string): Promise<Subscription> {
  const raw = asRecord(await simulate("subscription", [scU64(id)], source));
  return {
    id,
    subscriber: asText(raw.subscriber),
    isp: asText(raw.isp),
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
    dispute_deadline: asBig(raw.dispute_deadline),
    dispute_used: Boolean(raw.dispute_used),
    has_proposal: Boolean(raw.has_proposal),
    proposal_refund: asBig(raw.proposal_refund),
    proposal_credit: asBig(raw.proposal_credit),
    proposal_by_subscriber: Boolean(raw.proposal_by_subscriber),
  };
}

export function subscribe(planId: bigint, publicKey: string, sign: Signer) {
  return submit(deployment.contractId, "subscribe", [scAddress(publicKey), scU64(planId)], publicKey, sign);
}

export function cancel(subId: bigint, publicKey: string, sign: Signer) {
  return submit(deployment.contractId, "cancel", [scAddress(publicKey), scU64(subId)], publicKey, sign);
}

export function openDispute(subId: bigint, publicKey: string, sign: Signer) {
  return submit(deployment.contractId, "open_dispute", [scAddress(publicKey), scU64(subId)], publicKey, sign);
}

export function createPlan(
  input: { name: string; price: bigint; periodSecs: bigint; uptimeBps: number },
  publicKey: string,
  sign: Signer,
) {
  return submit(
    deployment.contractId,
    "create_plan",
    [
      scAddress(publicKey),
      nativeToScVal(input.name, { type: "string" }),
      scI128(input.price),
      scU64(input.periodSecs),
      scU32(input.uptimeBps),
    ],
    publicKey,
    sign,
  );
}

export function depositBond(amount: bigint, publicKey: string, sign: Signer) {
  return submit(
    deployment.contractId,
    "deposit_bond",
    [scAddress(publicKey), scI128(amount)],
    publicKey,
    sign,
  );
}

export function withdrawBond(amount: bigint, publicKey: string, sign: Signer) {
  return submit(
    deployment.contractId,
    "withdraw_bond",
    [scAddress(publicKey), scI128(amount)],
    publicKey,
    sign,
  );
}

export function drip(publicKey: string, sign: Signer) {
  return submit(deployment.faucetContractId, "drip", [scAddress(publicKey)], publicKey, sign);
}

export async function fundWithFriendbot(address: string): Promise<void> {
  const response = await fetch(`/api/friendbot?addr=${encodeURIComponent(address)}`);
  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || "Friendbot did not fund this account");
  }
}

export async function changeTrust(publicKey: string, sign: Signer): Promise<string> {
  requireDeployed();
  const server = horizonServer();
  const account = await server.loadAccount(publicKey);
  const tx = new TransactionBuilder(account, {
    fee: "10000",
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(
      Operation.changeTrust({
        asset: new Asset(deployment.tokenCode, deployment.tokenIssuer),
      }),
    )
    .setTimeout(180)
    .build();
  const signed = TransactionBuilder.fromXDR(await sign(tx.toXDR()), TESTNET_PASSPHRASE);
  const result = await server.submitTransaction(signed);
  return result.hash;
}
