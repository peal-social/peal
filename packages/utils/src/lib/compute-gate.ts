// Cross-worktree local compute gate preventing concurrent agents from saturating CPU and RAM.
// Coordinates slots under `<git-common-dir>/peal-compute-gate/` via atomic mkdir locks.
// Completely bypassed in CI or when `PEAL_COMPUTE_GATE=off`.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { runGit } from "./git.ts";

const DEFAULT_MAX_SLOTS = 2;
const DEFAULT_POLL_MS = 500;
const WAIT_NOTICE_MS = 2000;
const STALE_SLOT_MS = 2 * 60 * 60 * 1000;
const MAX_LOAD_RATIO = 0.8;
const MIN_FREE_MEMORY_RATIO = 0.2;

const SlotOwnerSchema = Schema.Struct({
  cwd: Schema.String,
  label: Schema.String,
  pid: Schema.Int,
  startedAt: Schema.String,
});

const decodeSlotOwner = Schema.decodeUnknownOption(
  Schema.fromJsonString(SlotOwnerSchema)
);

interface AdmissionInput {
  readonly availableMemRatio: number;
  readonly cpuCount: number;
  readonly loadAvg1m: number;
}

interface ComputeSlotOptions {
  readonly gateDir?: string;
  readonly maxSlots?: number;
  readonly pollMs?: number;
}

export const isComputeGateBypassed = (
  env: NodeJS.ProcessEnv = process.env
): boolean => {
  const ci = env["CI"];

  if (ci !== undefined && ci !== "") {
    return true;
  }

  return env["PEAL_COMPUTE_GATE"]?.trim().toLowerCase() === "off";
};

export const localTearJobs = (
  cpuCount: number = os.availableParallelism(),
  isCi: boolean = process.env["CI"] !== undefined && process.env["CI"] !== ""
): number | undefined =>
  isCi ? undefined : Math.min(4, Math.max(2, Math.floor(cpuCount / 3)));

export const localOxlintThreads = (
  cpuCount: number = os.availableParallelism(),
  isCi: boolean = process.env["CI"] !== undefined && process.env["CI"] !== ""
): number | undefined =>
  isCi ? undefined : Math.min(4, Math.max(2, Math.floor(cpuCount / 3)));

export const localVerifyPhase2Concurrency = (
  env: NodeJS.ProcessEnv = process.env
): number => {
  const explicit = env["PEAL_VERIFY_CONCURRENCY"]?.trim();

  if (explicit !== undefined && explicit.length > 0) {
    const parsed = Number(explicit);

    if (Number.isInteger(parsed) && parsed >= 1) {
      return parsed;
    }
  }

  const isCi = env["CI"] !== undefined && env["CI"] !== "";

  return isCi ? 3 : 2;
};

/** Admits extra slots only while 1-min load stays below 80% of cores and >=20% RAM is free. */
export const canAdmitExtraSlot = (input: AdmissionInput): boolean => {
  const safeCpus = Math.max(1, input.cpuCount);

  return (
    Math.round(input.loadAvg1m * 100) <
      safeCpus * Math.round(MAX_LOAD_RATIO * 100) &&
    input.availableMemRatio >= MIN_FREE_MEMORY_RATIO
  );
};

const parseVmStatPages = (output: string, label: string): number => {
  const escaped = label.replaceAll(/[.*+?^$()|[\]\\{}]/gu, String.raw`\$&`);
  const match = new RegExp(`${escaped}:\\s+(?<pages>\\d+)`, "u").exec(output);

  return match?.groups?.["pages"] === undefined
    ? 0
    : Number(match.groups["pages"]);
};

const readDarwinAvailableRatio = (totalBytes: number): number | undefined => {
  const result = Bun.spawnSync(["vm_stat"], {
    stderr: "ignore",
    stdout: "pipe",
  });

  if (result.exitCode !== 0) {
    return undefined;
  }

  const output = new TextDecoder().decode(result.stdout);

  const pageSizeMatch = /page size of (?<size>\d+) bytes/u.exec(output);

  const pageSize =
    pageSizeMatch?.groups?.["size"] === undefined
      ? 4096
      : Number(pageSizeMatch.groups["size"]);

  const availablePages =
    parseVmStatPages(output, "Pages free") +
    parseVmStatPages(output, "Pages inactive") +
    parseVmStatPages(output, "Pages speculative") +
    parseVmStatPages(output, "Pages purgeable");

  return Math.min(1, (availablePages * pageSize) / totalBytes);
};

const readLinuxAvailableRatio = (totalBytes: number): number | undefined => {
  if (!existsSync("/proc/meminfo")) {
    return undefined;
  }

  const meminfo = readFileSync("/proc/meminfo", "utf-8");
  const match = /MemAvailable:\s+(?<kb>\d+)\s+kB/u.exec(meminfo);

  if (match?.groups?.["kb"] === undefined) {
    return undefined;
  }

  return Math.min(1, (Number(match.groups["kb"]) * 1024) / totalBytes);
};

const readAvailableMemoryRatio = (): number => {
  const totalBytes = os.totalmem();

  if (totalBytes <= 0) {
    return 1;
  }

  let platformRatio: number | undefined;

  if (process.platform === "darwin") {
    platformRatio = readDarwinAvailableRatio(totalBytes);
  } else if (process.platform === "linux") {
    platformRatio = readLinuxAvailableRatio(totalBytes);
  }

  return platformRatio ?? Math.min(1, os.freemem() / totalBytes);
};

const resolveComputeGateDir = (rootDir: string): string => {
  const commonDir = runGit(rootDir, ["rev-parse", "--git-common-dir"]);

  if (commonDir.exitCode === 0 && commonDir.stdout.length > 0) {
    const resolved = path.isAbsolute(commonDir.stdout)
      ? commonDir.stdout
      : path.resolve(rootDir, commonDir.stdout);

    return path.join(resolved, "peal-compute-gate");
  }

  return path.join(os.tmpdir(), "peal-compute-gate");
};

const isProcessAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }

  try {
    process.kill(pid, 0);

    return true;
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error && error.code === "EPERM") {
      return true;
    }

    return false;
  }
};

const isSlotStale = (slotDir: string, nowMs: number): boolean => {
  const ownerPath = path.join(slotDir, "owner.json");

  try {
    const dirStat = statSync(slotDir);

    if (nowMs - dirStat.mtimeMs > STALE_SLOT_MS) {
      return true;
    }

    if (!existsSync(ownerPath)) {
      // Allow a brief grace window while another process creates owner.json right after mkdir.
      return nowMs - dirStat.mtimeMs > 5000;
    }

    const parsed = decodeSlotOwner(readFileSync(ownerPath, "utf-8"));

    if (Option.isNone(parsed)) {
      return true;
    }

    return !isProcessAlive(parsed.value.pid);
  } catch {
    return false;
  }
};

const tryClaimSlot = (
  slotDir: string,
  label: string,
  nowMs: number
): boolean => {
  if (existsSync(slotDir) && isSlotStale(slotDir, nowMs)) {
    rmSync(slotDir, { force: true, recursive: true });
  }

  try {
    mkdirSync(slotDir);
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      return false;
    }

    throw error;
  }

  const owner = JSON.stringify({
    cwd: process.cwd(),
    label,
    pid: process.pid,
    startedAt: new Date(nowMs).toISOString(),
  });

  try {
    writeFileSync(path.join(slotDir, "owner.json"), owner, "utf-8");
  } catch (error) {
    rmSync(slotDir, { force: true, recursive: true });
    throw error;
  }

  return true;
};

const resolveMaxSlots = (
  explicitMaxSlots: number | undefined,
  env: NodeJS.ProcessEnv = process.env
): number => {
  if (explicitMaxSlots !== undefined) {
    return Math.max(1, Math.trunc(explicitMaxSlots));
  }

  const raw = env["PEAL_COMPUTE_SLOTS"]?.trim();

  if (raw !== undefined && raw.length > 0) {
    const parsed = Number(raw);

    if (Number.isInteger(parsed) && parsed >= 1) {
      return parsed;
    }
  }

  return DEFAULT_MAX_SLOTS;
};

const createReleaser = (slotDir: string): (() => void) => {
  let released = false;

  const release = (): void => {
    if (released) {
      return;
    }

    released = true;
    rmSync(slotDir, { force: true, recursive: true });
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  };

  const onSignal = (): void => {
    release();
  };

  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  return release;
};

const tryClaimExtraSlot = (
  gateDir: string,
  maxSlots: number,
  label: string,
  nowMs: number
): (() => void) | undefined => {
  if (maxSlots <= 1) {
    return undefined;
  }

  const admitExtra = canAdmitExtraSlot({
    availableMemRatio: readAvailableMemoryRatio(),
    cpuCount: os.availableParallelism(),
    loadAvg1m: os.loadavg()[0] ?? 0,
  });

  if (!admitExtra) {
    return undefined;
  }

  for (let slotIndex = 1; slotIndex < maxSlots; slotIndex += 1) {
    const slotDir = path.join(gateDir, `slot-${String(slotIndex)}`);

    if (tryClaimSlot(slotDir, label, nowMs)) {
      return createReleaser(slotDir);
    }
  }

  return undefined;
};

const maybeLogWait = (
  noticePrinted: boolean,
  startedWaitAt: number,
  label: string,
  maxSlots: number
): boolean => {
  if (noticePrinted || performance.now() - startedWaitAt < WAIT_NOTICE_MS) {
    return noticePrinted;
  }

  process.stderr.write(
    `[compute-gate] waiting for local compute slot (label=${label}, maxSlots=${String(maxSlots)})\n`
  );

  return true;
};

const pollForSlot = async (input: {
  readonly gateDir: string;
  readonly label: string;
  readonly maxSlots: number;
  readonly noticePrinted: boolean;
  readonly pollMs: number;
  readonly startedWaitAt: number;
}): Promise<() => void> => {
  const { gateDir, label, maxSlots, noticePrinted, pollMs, startedWaitAt } =
    input;

  const nowMs = Date.now();
  const slot0Dir = path.join(gateDir, "slot-0");

  // slot-0 is always admitted once free so the machine can never deadlock at high load.
  if (tryClaimSlot(slot0Dir, label, nowMs)) {
    return createReleaser(slot0Dir);
  }

  const extraRelease = tryClaimExtraSlot(gateDir, maxSlots, label, nowMs);

  if (extraRelease !== undefined) {
    return extraRelease;
  }

  const nextNoticePrinted = maybeLogWait(
    noticePrinted,
    startedWaitAt,
    label,
    maxSlots
  );

  await sleep(pollMs);

  return await pollForSlot({
    gateDir,
    label,
    maxSlots,
    noticePrinted: nextNoticePrinted,
    pollMs,
    startedWaitAt,
  });
};

export const acquireComputeSlot = async (
  label: string,
  options: ComputeSlotOptions = {}
): Promise<() => void> => {
  if (options.gateDir === undefined && isComputeGateBypassed()) {
    return () => {
      // No-op when bypassed in CI or via PEAL_COMPUTE_GATE=off.
    };
  }

  const gateDir = options.gateDir ?? resolveComputeGateDir(process.cwd());
  const maxSlots = resolveMaxSlots(options.maxSlots);
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;

  mkdirSync(gateDir, { recursive: true });

  return await pollForSlot({
    gateDir,
    label,
    maxSlots,
    noticePrinted: false,
    pollMs,
    startedWaitAt: performance.now(),
  });
};

export const withComputeGate = async <T>(
  label: string,
  fn: () => Promise<T>,
  options: ComputeSlotOptions = {}
): Promise<T> => {
  const release = await acquireComputeSlot(label, options);

  try {
    return await fn();
  } finally {
    release();
  }
};
