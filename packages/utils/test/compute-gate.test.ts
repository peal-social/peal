import { describe, expect, it } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import {
  acquireComputeSlot,
  canAdmitExtraSlot,
  isComputeGateBypassed,
  localOxlintThreads,
  localTearJobs,
  withComputeGate,
} from "../src/lib/compute-gate.ts";

describe("cross-worktree local compute gate", () => {
  it("admits extra slots only under the 80% CPU load and 20% RAM thresholds", () => {
    expect(
      canAdmitExtraSlot({
        availableMemRatio: 0.25,
        cpuCount: 14,
        loadAvg1m: 10,
      })
    ).toBe(true);
    expect(
      canAdmitExtraSlot({
        availableMemRatio: 0.25,
        cpuCount: 14,
        loadAvg1m: 11.2,
      })
    ).toBe(false);
    expect(
      canAdmitExtraSlot({
        availableMemRatio: 0.19,
        cpuCount: 14,
        loadAvg1m: 2,
      })
    ).toBe(false);
  });

  it("bypasses in CI or when PEAL_COMPUTE_GATE=off and caps local tool parallelism", () => {
    expect(isComputeGateBypassed({ CI: "true" })).toBe(true);
    expect(isComputeGateBypassed({ PEAL_COMPUTE_GATE: "off" })).toBe(true);
    expect(isComputeGateBypassed({})).toBe(false);
    expect(localTearJobs(14, false)).toBe(4);
    expect(localTearJobs(4, true)).toBeUndefined();
    expect(localOxlintThreads(14, false)).toBe(4);
    expect(localOxlintThreads(4, true)).toBeUndefined();
  });

  it("enforces slot limits, reaps stale dead-PID locks, and releases idempotently", async () => {
    const gateDir = mkdtempSync(path.join(os.tmpdir(), "peal-gate-test-"));

    try {
      const deadSlot = path.join(gateDir, "slot-0");
      mkdirSync(deadSlot);
      writeFileSync(
        path.join(deadSlot, "owner.json"),
        JSON.stringify({
          cwd: gateDir,
          label: "stale",
          pid: 999_999,
          startedAt: new Date().toISOString(),
        })
      );

      const releaseFirst = await acquireComputeSlot("first", {
        gateDir,
        maxSlots: 1,
        pollMs: 20,
      });

      expect(existsSync(deadSlot)).toBe(true);

      let secondStarted = false;

      const secondPromise = withComputeGate(
        "second",
        async () => {
          await sleep(0);
          secondStarted = true;

          return "done";
        },
        { gateDir, maxSlots: 1, pollMs: 20 }
      );

      await sleep(60);
      expect(secondStarted).toBe(false);

      releaseFirst();
      releaseFirst();

      expect(await secondPromise).toBe("done");
      expect(secondStarted).toBe(true);
      expect(existsSync(deadSlot)).toBe(false);
    } finally {
      rmSync(gateDir, { force: true, recursive: true });
    }
  });
});
