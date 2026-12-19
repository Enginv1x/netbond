/**
 * A link probe answers one question: is this subscriber's connection up?
 *
 * SimProbe and PingProbe are the two implementations shipped today.
 * An SNMP probe for a real Swiftnet access node would implement LinkProbe
 * and nothing else in this folder would need to change. Signing and
 * submission live in cli.ts, not in the probe.
 */

export interface ProbeTarget {
  subscriptionId: bigint;
  /** Hostname or IP a real monitor would ping. The simulator ignores it. */
  host: string;
}

export interface ProbeSample {
  up: boolean;
  /** Unix seconds, from the probe's own clock. */
  observedAt: number;
  detail: string;
}

export interface LinkProbe {
  readonly name: string;
  check(target: ProbeTarget): Promise<ProbeSample>;
}

/** Plays a script of up/down samples. `true` means the link is up. */
export class SimProbe implements LinkProbe {
  readonly name = "sim";
  private index = 0;
  private readonly script: boolean[];

  constructor(script: boolean[]) {
    if (script.length === 0) {
      throw new Error("SimProbe needs at least one sample");
    }
    this.script = script;
  }

  async check(target: ProbeTarget): Promise<ProbeSample> {
    const up = this.script[Math.min(this.index, this.script.length - 1)];
    this.index += 1;
    return {
      up,
      observedAt: Math.floor(Date.now() / 1000),
      detail: `${target.host}: simulated ${up ? "up" : "down"}`,
    };
  }
}

/**
 * One ICMP echo. This is the slot a production monitor replaces with SNMP
 * or a router poll. It pings a single configured host, once.
 */
export class PingProbe implements LinkProbe {
  readonly name = "ping";

  async check(target: ProbeTarget): Promise<ProbeSample> {
    if (!/^[A-Za-z0-9.\-:]+$/.test(target.host)) {
      throw new Error("Host must be a hostname or IP, with no spaces");
    }
    const { execFile } = await import("node:child_process");
    const up = await new Promise<boolean>((resolve) => {
      execFile(
        "ping",
        ["-c", "1", "-W", "2", target.host],
        { timeout: 5000 },
        (error) => resolve(!error),
      );
    });
    return {
      up,
      observedAt: Math.floor(Date.now() / 1000),
      detail: up ? `${target.host} replied` : `${target.host} did not reply`,
    };
  }
}

export interface ClosedOutage {
  start: number;
  end: number;
}

/**
 * Turns probe samples into a finished outage. A report is only produced
 * when the link comes back, so the window has a real end.
 */
export class OutageDetector {
  private downSince: number | null = null;
  private readonly probe: LinkProbe;

  constructor(probe: LinkProbe) {
    this.probe = probe;
  }

  async tick(target: ProbeTarget): Promise<ClosedOutage | null> {
    const sample = await this.probe.check(target);
    console.log(
      `${new Date(sample.observedAt * 1000).toISOString()} ${this.probe.name} ${sample.detail}`,
    );
    if (!sample.up && this.downSince === null) {
      this.downSince = sample.observedAt;
      return null;
    }
    if (sample.up && this.downSince !== null && sample.observedAt > this.downSince) {
      const window = { start: this.downSince, end: sample.observedAt };
      this.downSince = null;
      return window;
    }
    return null;
  }
}

export function parseScript(script: string): boolean[] {
  const parts = script.split(",").map((part) => part.trim().toLowerCase()).filter(Boolean);
  if (parts.length === 0) {
    throw new Error("Script is empty. Example: up,down,down,up");
  }
  return parts.map((part) => {
    if (part === "up" || part === "1") return true;
    if (part === "down" || part === "0") return false;
    throw new Error(`Unknown sample "${part}". Use up or down.`);
  });
}
