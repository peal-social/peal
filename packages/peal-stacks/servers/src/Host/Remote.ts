import { spawn } from "node:child_process";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { HostUnreachable } from "./HostUnreachable.ts";
import { hostScript, type RunMode, statusesOf } from "./Script.ts";
import type { Step } from "./Step.ts";

/** A run's answer: each step's status, and what the server wrote on its error stream. */
export interface RunResult {
  readonly statuses: ReturnType<typeof statusesOf>;
  readonly exitCode: number;
  readonly stderr: string;
}

/**
 * Runs the configuration's script on the server as root, through the
 * operator's own `ssh` (`~/.ssh/config`: the SSH tunnel's `ProxyCommand`
 * and `ControlMaster`, the operator's keys and known hosts), never asking
 * anything (`BatchMode`). The script goes on standard input; nothing of it
 * is a secret. `program` is `ssh`, or a stand-in in the tests.
 */
export const runOnHost = (
  target: Redacted.Redacted<string>,
  steps: ReadonlyArray<Step>,
  mode: RunMode,
  program = "ssh",
): Effect.Effect<RunResult, HostUnreachable> => {
  // Refuses steps it cannot name before anything is sent.
  const script = hostScript(steps);
  return Effect.callback<RunResult, HostUnreachable>((resume) => {
    const child = spawn(
      program,
      ["-o", "BatchMode=yes", "-o", "ConnectTimeout=30", Redacted.value(target), `sudo -n /bin/sh -s -- ${mode}`],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => child.kill("SIGTERM"), 20 * 60 * 1000);
    child.on("error", (error) => {
      clearTimeout(timer);
      resume(Effect.fail(new HostUnreachable({ reason: `${program} did not start: ${error.message}` })));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const statuses = statusesOf(stdout);
      // ssh's own failure (255), or a script that never ran: no step reported.
      if (statuses.length === 0) {
        resume(Effect.fail(new HostUnreachable({ reason: `${program} exited ${code ?? "on a signal"}: ${stderr.trim().slice(-2000) || "no output"}` })));
        return;
      }
      resume(Effect.succeed({ statuses, exitCode: code ?? 1, stderr }));
    });
    child.stdin.end(script);
    return Effect.sync(() => {
      clearTimeout(timer);
      child.kill("SIGTERM");
    });
  });
};
