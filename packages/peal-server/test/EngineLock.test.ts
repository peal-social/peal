import { execFile, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "@effect/vitest";
import { engineLock } from "../src/Docker/EngineLock.ts";

// The deploying machine's lock on a server's engine, run here as the ship
// and prune scripts run it. A deploy's waiter that took the lock from under
// another deploy let two loads reach production's engine together (CI saw
// the overlap, 2026-12-02). Each case below replaces `kill`, the one step
// where a waiter finds a holder dead, with a function that makes the other
// deploys move at that very moment, so the interleaving happens every run.

const runAsync = promisify(execFile);
const lock = engineLock("TARGET");
const folders: string[] = [];
const sleepers: ReturnType<typeof spawn>[] = [];

afterEach(() => {
  for (const sleeper of sleepers.splice(0)) sleeper.kill();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

const scratch = () => {
  const folder = mkdtempSync(join(tmpdir(), "peal-engine-lock-"));
  folders.push(folder);
  return { folder, held: join(folder, "peal-engine-peal-test.lock") };
};

/** A process that stands for a deploy holding the lock, alive until killed. */
const aliveHolder = () => {
  const sleeper = spawn("sleep", ["30"], { stdio: "ignore" });
  sleepers.push(sleeper);
  return sleeper;
};

const waitFor = async (done: () => boolean) => {
  for (let tries = 0; tries < 100 && !done(); tries += 1) await sleep(50);
  expect(done()).toBe(true);
};

const waiter = (
  folder: string,
  fakeKill: readonly string[],
  body: readonly string[],
  env: Readonly<Record<string, string>>,
) =>
  runAsync(
    "/bin/bash",
    ["-c", ["set -euo pipefail", ...fakeKill, ...lock.take, ...body, ...lock.give].join("\n")],
    {
      env: { PATH: "/usr/bin:/bin", TMPDIR: folder, TARGET: "peal-test", ...env },
    },
  );

describe("a deploy waiting for a server's engine", () => {
  it("never removes the lock another deploy took while it was finding the last holder dead", async () => {
    const { folder, held } = scratch();
    const next = aliveHolder();
    mkdirSync(held);
    writeFileSync(join(held, "pid"), "4194000\n");
    const swapped = join(folder, "swapped");
    const taken = join(folder, "taken");
    // The holder gives the lock back and dies, and another deploy takes the
    // lock, between the waiter reading the holder's id and finding it dead.
    const handOver = [
      'kill() { if [ ! -e "$SWAPPED" ]; then touch "$SWAPPED"; rm -rf "$lock"; mkdir "$lock"; echo "$NEXT" > "$lock/pid"; return 1; fi; builtin kill "$@"; }',
    ];
    const waiting = waiter(folder, handOver, ['echo "$$" > "$TAKEN"'], {
      SWAPPED: swapped,
      TAKEN: taken,
      NEXT: String(next.pid),
    });

    await waitFor(() => existsSync(swapped));
    await sleep(1500);
    expect(existsSync(taken)).toBe(false);
    expect(readFileSync(join(held, "pid"), "utf8").trim()).toBe(String(next.pid));

    // Once that deploy ends without giving the lock back, the waiter takes it over.
    next.kill();
    const { stderr } = await waiting;
    expect(existsSync(taken)).toBe(true);
    // The wait said once which lock and which holder it waited for.
    expect(stderr.trim().split("\n")).toEqual([`Waiting for ${held}, held by process 4194000`]);
    expect(existsSync(held)).toBe(false);
  }, 30_000);

  it("is the only one of two waiters to take over a dead holder's lock", async () => {
    const { folder, held } = scratch();
    mkdirSync(held);
    writeFileSync(join(held, "pid"), "4194000\n");
    const log = join(folder, "log");
    const busy = join(folder, "busy");
    // Both waiters reach the removal of the dead holder's lock together,
    // after every check before it; the second removes only once the first
    // has taken the lock it found free. Without the takeover folder, or
    // without the second read of the holder's id, the second removes the
    // first's lock and both load.
    const together = [
      // Each waiter traces every command it runs, with the time, to its own file.
      'exec 9>>"$TRACE.$$"',
      "BASH_XTRACEFD=9",
      "PS4='+ ${EPOCHREALTIME:-} $$ '",
      "set -x",
      'rm() { if [ "${2:-}" != "$lock" ] || [ -e "$HOLDS.$$" ]; then command rm "$@"; return; fi',
      '  touch "$ARRIVED.$$"',
      '  for _ in $(seq 30); do [ "$(ls "$ARRIVED".* 2>/dev/null | wc -l)" -ge 2 ] && break; sleep 0.1; done',
      '  if ! mkdir "$ARRIVED.first" 2>/dev/null; then',
      '    for _ in $(seq 30); do [ -n "$(cat "$lock/pid" 2>/dev/null || true)" ] && [ "$(cat "$lock/pid" 2>/dev/null || true)" != 4194000 ] && break; sleep 0.1; done',
      "  fi",
      '  command rm "$@"; }',
    ];
    const body = [
      'touch "$HOLDS.$$"',
      `others() { ls "$BUSY".* 2>/dev/null | grep -v "\\.$$\\$" | grep -q .; }`,
      'touch "$BUSY.$$"',
      'if others; then echo overlap >> "$LOG"; fi',
      "sleep 0.5",
      'if others; then echo overlap >> "$LOG"; fi',
      'command rm -f "$BUSY.$$"',
      'echo loaded >> "$LOG"',
    ];
    const env = {
      ARRIVED: join(folder, "arrived"),
      BUSY: busy,
      HOLDS: join(folder, "holds"),
      LOG: log,
      TRACE: join(folder, "trace"),
    };
    await Promise.all([waiter(folder, together, body, env), waiter(folder, together, body, env)]);

    const traces = readdirSync(folder)
      .filter((name) => name.startsWith("trace."))
      .map((name) => `${name}:\n${readFileSync(join(folder, name), "utf8")}`)
      .join("\n");
    expect(readFileSync(log, "utf8").trim().split("\n"), traces).toEqual(["loaded", "loaded"]);
  }, 30_000);
});
