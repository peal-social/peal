import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Redacted from "effect/Redacted";
import * as Stream from "effect/Stream";
import { HostUnreachable } from "./HostUnreachable.ts";
import { hostScript, type RunMode, statusesOf } from "./Script.ts";
import type { Step } from "./Step.ts";

/** A run's answer: each step's status, and what the server wrote on its error stream. */
export interface RunResult {
  readonly statuses: ReturnType<typeof statusesOf>;
  readonly exitCode: number;
  readonly stderr: string;
}

/** How long a run may take before `ssh` is stopped. */
const runLimit = "20 minutes";

/**
 * Runs the configuration's script on the server as root, through the
 * operator's own `ssh` (`~/.ssh/config`: the SSH tunnel's `ProxyCommand`
 * and `ControlMaster`, the operator's keys and known hosts), never asking
 * anything (`BatchMode`). The script goes on standard input; nothing of it
 * is a secret. `program` is `ssh`, or a stand-in in the tests. `ssh` stays
 * in the operator's process group (`detached: false`), so stopping it
 * never stops a `ControlMaster` it left running; after `runLimit` it is
 * stopped, and what it reported until then is its answer.
 */
export const runOnHost = (
  target: Redacted.Redacted<string>,
  steps: ReadonlyArray<Step>,
  mode: RunMode,
  program = "ssh",
): Effect.Effect<RunResult, HostUnreachable, ChildProcessSpawner.ChildProcessSpawner> => {
  // Refuses steps it cannot name before anything is sent.
  const script = hostScript(steps);
  return Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const child = yield* spawner
      .spawn(
        ChildProcess.make(
          program,
          [
            "-o",
            "BatchMode=yes",
            "-o",
            "ConnectTimeout=30",
            Redacted.value(target),
            `sudo -n /bin/sh -s -- ${mode}`,
          ],
          {
            stdin: { stream: Stream.encodeText(Stream.make(script)) },
            stdout: "pipe",
            stderr: "pipe",
            detached: false,
          },
        ),
      )
      .pipe(
        // The error's message spells the command line, the target with it: only its kind.
        Effect.mapError(
          (error) =>
            new HostUnreachable({ reason: `${program} did not start: ${error.reason._tag}` }),
        ),
      );
    const { stdout, stderr, status } = yield* Effect.all(
      {
        stdout: child.stdout.pipe(Stream.decodeText, Stream.mkString),
        stderr: child.stderr.pipe(Stream.decodeText, Stream.mkString),
        status: child.exitStatus.pipe(
          Effect.timeoutOrElse({
            duration: runLimit,
            orElse: () => child.kill().pipe(Effect.andThen(child.exitStatus)),
          }),
        ),
      },
      { concurrency: "unbounded" },
    ).pipe(
      Effect.mapError(
        (error) => new HostUnreachable({ reason: `${program} did not run: ${error.reason._tag}` }),
      ),
    );
    // A signal ended it: no exit code.
    const code = status._tag === "Exited" ? status.code : null;
    const statuses = statusesOf(stdout);
    // ssh's own failure (255), or a script that never ran: no step reported.
    if (statuses.length === 0) {
      return yield* new HostUnreachable({
        reason: `${program} exited ${code ?? "on a signal"}: ${stderr.trim().slice(-2000) || "no output"}`,
      });
    }
    return { statuses, exitCode: code ?? 1, stderr };
  }).pipe(Effect.scoped);
};
