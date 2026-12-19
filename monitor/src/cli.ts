/**
 * NetBond monitor.
 *
 *   outage   Build one finished outage from the ledger clock and submit it.
 *   watch    Poll a probe. When a down period ends, submit that window.
 *
 *   --forge           Sign with a throwaway key. The contract must reject it.
 *   --replay          Submit the previous successful report again.
 *   --expect-reject   Exit 0 when the contract rejects the report.
 *   --seconds 30      How long the one-shot outage lasts.
 *   --probe sim|ping  watch mode only. sim is the default.
 *   --script up,down,down,up
 *   --host 192.0.2.10
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import {
  getSubscription,
  ledgerNow,
  loadDeployment,
  loadMonitorSecret,
  signReport,
  sourceAddress,
  submitOutage,
  type OutageReport,
} from "./chain.ts";
import { OutageDetector, PingProbe, SimProbe, parseScript, type LinkProbe } from "./probe.ts";

const here = dirname(fileURLToPath(import.meta.url));
const lastReportPath = join(here, "..", ".last-report.json");

interface Flags {
  [key: string]: string | boolean;
}

function parseArgs(argv: string[]): { command: string; flags: Flags } {
  const flags: Flags = {};
  const positionals: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) flags[key] = true;
      else {
        flags[key] = next;
        i += 1;
      }
    } else {
      positionals.push(arg);
    }
  }
  return { command: positionals[0] ?? "outage", flags };
}

function flagNumber(flags: Flags, key: string, fallback: number): number {
  const value = flags[key];
  if (value === undefined || value === true) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`--${key} must be a whole number`);
  }
  return parsed;
}

function requireSub(flags: Flags): bigint {
  const value = flags.subscription ?? process.env.SUBSCRIPTION_ID;
  if (value === undefined || value === true) {
    throw new Error("Pass --subscription <id>");
  }
  return BigInt(value);
}

async function submitPrepared(
  secret: string,
  report: OutageReport,
  expectReject: boolean,
): Promise<void> {
  const deployment = loadDeployment();
  try {
    const hash = await submitOutage(deployment, secret, report);
    if (expectReject) {
      console.error(`Expected a rejection, but the report was accepted: ${hash}`);
      process.exitCode = 1;
      return;
    }
    const url = `https://stellar.expert/explorer/testnet/tx/${hash}`;
    console.log(`submitted credit report`);
    console.log(url);
    mkdirSync(dirname(lastReportPath), { recursive: true });
    writeFileSync(
      lastReportPath,
      JSON.stringify(
        {
          subId: report.subId.toString(),
          nonce: report.nonce.toString(),
          start: report.start.toString(),
          end: report.end.toString(),
          signatureHex: report.signature.toString("hex"),
        },
        null,
        2,
      ),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (expectReject) {
      console.log(`rejected: ${message}`);
      return;
    }
    console.error(message);
    process.exitCode = 1;
  }
}

async function oneShot(flags: Flags): Promise<void> {
  const deployment = loadDeployment();
  const secret = loadMonitorSecret();
  const source = sourceAddress(secret);

  if (flags.replay === true) {
    const saved = JSON.parse(readFileSync(lastReportPath, "utf8")) as {
      subId: string;
      nonce: string;
      start: string;
      end: string;
      signatureHex: string;
    };
    await submitPrepared(
      secret,
      {
        subId: BigInt(saved.subId),
        nonce: BigInt(saved.nonce),
        start: BigInt(saved.start),
        end: BigInt(saved.end),
        signature: Buffer.from(saved.signatureHex, "hex"),
      },
      flags["expect-reject"] === true,
    );
    return;
  }

  const subId = requireSub(flags);
  const sub = await getSubscription(deployment, source, subId);
  const now = await ledgerNow(deployment, source);
  const seconds = BigInt(flagNumber(flags, "seconds", Number(process.env.OUTAGE_SECONDS ?? 30)));
  const periodEnd = sub.start + sub.period_secs;
  let end = now < periodEnd ? now : periodEnd;
  let start = end - seconds;
  if (start < sub.covered_until) start = sub.covered_until;
  if (start < sub.start) start = sub.start;
  if (end <= start) {
    throw new Error(
      "No finished outage fits in the plan yet. Wait until some of the period has elapsed, then try again.",
    );
  }

  const signingSecret = flags.forge === true ? Keypair.random().secret() : secret;
  const report = signReport(signingSecret, deployment, {
    subId,
    nonce: sub.next_nonce,
    start,
    end,
  });
  const downtime = end - start;
  console.log(
    `${flags.forge === true ? "forged" : "signed"} outage sub ${subId} nonce ${sub.next_nonce} ` +
      `${downtime.toString()}s (${start.toString()} -> ${end.toString()})`,
  );
  await submitPrepared(secret, report, flags["expect-reject"] === true || flags.forge === true);
}

async function watch(flags: Flags): Promise<void> {
  const deployment = loadDeployment();
  const secret = loadMonitorSecret();
  const source = sourceAddress(secret);
  const subId = requireSub(flags);
  const host = typeof flags.host === "string" ? flags.host : "192.0.2.10";
  const probeName = typeof flags.probe === "string" ? flags.probe : "sim";
  const script = typeof flags.script === "string" ? flags.script : "up,down,down,up";
  const probe: LinkProbe = probeName === "ping" ? new PingProbe() : new SimProbe(parseScript(script));
  const detector = new OutageDetector(probe);
  const intervalMs = flagNumber(flags, "interval", 5) * 1000;
  console.log(`watching subscription ${subId} with the ${probe.name} probe`);

  for (;;) {
    const closed = await detector.tick({ subscriptionId: subId, host });
    if (closed) {
      const sub = await getSubscription(deployment, source, subId);
      const now = await ledgerNow(deployment, source);
      let start = BigInt(closed.start);
      let end = BigInt(Math.min(closed.end, Number(now)));
      const periodEnd = sub.start + sub.period_secs;
      if (end > periodEnd) end = periodEnd;
      if (start < sub.covered_until) start = sub.covered_until;
      if (end > start) {
        const report = signReport(secret, deployment, {
          subId,
          nonce: sub.next_nonce,
          start,
          end,
        });
        await submitPrepared(secret, report, false);
      } else {
        console.log("outage closed, but none of it falls inside the unpaid part of the plan");
      }
      if (probe.name === "sim") return;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

const { command, flags } = parseArgs(process.argv.slice(2));
const run = command === "watch" ? watch(flags) : oneShot(flags);
run.catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
