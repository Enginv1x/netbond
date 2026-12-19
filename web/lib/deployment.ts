import raw from "../config/deployment.json";

export interface SampleTx {
  label: string;
  hash: string;
  note: string;
}

export interface Deployment {
  network: string;
  networkPassphrase: string;
  rpcUrl: string;
  horizonUrl: string;
  contractId: string;
  tokenContractId: string;
  faucetContractId: string;
  tokenCode: string;
  tokenIssuer: string;
  tokenDecimals: number;
  admin: string;
  isp: string;
  ispName: string;
  ispCity: string;
  monitorPublic: string;
  disputeWindowSecs: number;
  demoPlanId?: number;
  sampleTxs: SampleTx[];
}

export const deployment = raw as Deployment;

export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";

export function isDeployed(): boolean {
  return deployment.network === "testnet" && deployment.contractId.startsWith("C");
}

/** Browser calls go through this app so Stellar's public RPC does not block them. */
export function browserRpc(): string {
  if (typeof window === "undefined") return deployment.rpcUrl;
  return `${window.location.origin}/api/rpc`;
}

export function browserHorizon(): string {
  if (typeof window === "undefined") return deployment.horizonUrl;
  return `${window.location.origin}/api/horizon`;
}
