import { assert, describe, it } from "@effect/vitest";
import type { ScopedPlanStatusSession } from "alchemy/Report";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Redacted from "effect/Redacted";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import {
  Configuration,
  ConfigurationProvider,
  type ConfigurationAttributes,
} from "../src/Host/Configuration.ts";
import { HostRefused } from "../src/Host/HostRefused.ts";
import { HostUnreachable } from "../src/Host/HostUnreachable.ts";
import { runOnHost } from "../src/Host/Remote.ts";
import { digestOf } from "../src/Host/Script.ts";
import type { Step } from "../src/Host/Step.ts";

const target = Redacted.make("ssh://ops@host.example.test");

const twoSteps: ReadonlyArray<Step> = [
  { name: "step-one", check: "true", apply: "true" },
  { name: "step-two", check: "true", apply: "true" },
];

const threeSteps: ReadonlyArray<Step> = [
  ...twoSteps,
  { name: "step-three", check: "true", apply: "true" },
];

const fakeSpawner = (outcome: {
  readonly stdout: string;
  readonly stderr?: string;
  readonly exitStatus: ChildProcessSpawner.ExitStatus;
}) =>
  ChildProcessSpawner.make(() =>
    Effect.succeed(
      ChildProcessSpawner.makeHandle({
        pid: ChildProcessSpawner.ProcessId(4242),
        exitCode: Effect.succeed(
          ChildProcessSpawner.ExitCode(
            outcome.exitStatus._tag === "Exited" ? outcome.exitStatus.code : 1,
          ),
        ),
        exitStatus: Effect.succeed(outcome.exitStatus),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        stdin: Sink.drain,
        stdout: Stream.encodeText(Stream.make(outcome.stdout)),
        stderr: Stream.encodeText(Stream.make(outcome.stderr ?? "")),
        all: Stream.encodeText(Stream.make(outcome.stdout)),
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
        unref: Effect.succeed(Effect.void),
      }),
    ),
  );

const exited = (code: number): ChildProcessSpawner.ExitStatus => ({
  _tag: "Exited",
  code: ChildProcessSpawner.ExitCode(code),
});

const stubSession = {
  note: () => Effect.void,
} as unknown as ScopedPlanStatusSession;

const reconcileWith = (
  steps: ReadonlyArray<Step>,
  outcome: {
    readonly stdout: string;
    readonly stderr?: string;
    readonly exitStatus: ChildProcessSpawner.ExitStatus;
  },
) =>
  Effect.gen(function* () {
    const provider = yield* Configuration.Provider;
    return yield* provider.reconcile({
      id: "Host",
      fqn: "Host",
      instanceId: "host-1",
      news: { target, steps },
      olds: undefined,
      output: undefined,
      session: stubSession,
      bindings: [],
    });
  }).pipe(
    Effect.provide(ConfigurationProvider()),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, fakeSpawner(outcome)),
  );

const diffWith = (
  steps: ReadonlyArray<Step>,
  output: ConfigurationAttributes,
  outcome: {
    readonly stdout: string;
    readonly stderr?: string;
    readonly exitStatus: ChildProcessSpawner.ExitStatus;
  },
) =>
  Effect.gen(function* () {
    const provider = yield* Configuration.Provider;
    if (provider.diff === undefined) return undefined;
    return yield* provider.diff({
      id: "Host",
      fqn: "Host",
      instanceId: "host-1",
      olds: { target, steps },
      news: { target, steps },
      oldBindings: [],
      newBindings: [],
      output,
    });
  }).pipe(
    Effect.provide(ConfigurationProvider()),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, fakeSpawner(outcome)),
  );

describe("host configuration over SSH", () => {
  it.effect(
    "fails with HostUnreachable when SSH drops after step 1 (exit 255, step 2 missing) instead of committing digest",
    () =>
      Effect.gen(function* () {
        const outcome = {
          stdout: "peal-host ok step-one\n",
          stderr: "Connection closed by remote host\n",
          exitStatus: exited(255),
        };

        const runExit = yield* Effect.exit(
          runOnHost(target, twoSteps, "apply").pipe(
            Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, fakeSpawner(outcome)),
          ),
        );
        assert.isTrue(Exit.isFailure(runExit));
        if (Exit.isFailure(runExit)) {
          const error = runExit.cause.reasons[0];
          assert.strictEqual(error?._tag, "Fail");
          if (error?._tag === "Fail") {
            assert.instanceOf(error.error, HostUnreachable);
            assert.include(error.error.reason, "255");
            assert.include(error.error.reason, "step-two");
          }
        }

        const reconcileExit = yield* Effect.exit(reconcileWith(twoSteps, outcome));
        assert.isTrue(Exit.isFailure(reconcileExit));
        if (Exit.isFailure(reconcileExit)) {
          const error = reconcileExit.cause.reasons[0];
          assert.strictEqual(error?._tag, "Fail");
          if (error?._tag === "Fail") {
            assert.instanceOf(error.error, HostUnreachable);
          }
        }
      }),
  );

  it.effect("fails with HostUnreachable when output is truncated even with exit code 0", () =>
    Effect.gen(function* () {
      const outcome = {
        stdout: "peal-host ok step-one\n",
        exitStatus: exited(0),
      };

      const reconcileExit = yield* Effect.exit(reconcileWith(twoSteps, outcome));
      assert.isTrue(Exit.isFailure(reconcileExit));
      if (Exit.isFailure(reconcileExit)) {
        const error = reconcileExit.cause.reasons[0];
        assert.strictEqual(error?._tag, "Fail");
        if (error?._tag === "Fail") {
          assert.instanceOf(error.error, HostUnreachable);
          assert.include(error.error.reason, "step-two");
        }
      }
    }),
  );

  it.effect(
    "fails with HostUnreachable when SSH exits non-zero after all steps reported without a failed step",
    () =>
      Effect.gen(function* () {
        const outcome = {
          stdout: "peal-host ok step-one\npeal-host ok step-two\n",
          stderr: "Connection reset by peer\n",
          exitStatus: exited(255),
        };

        const reconcileExit = yield* Effect.exit(reconcileWith(twoSteps, outcome));
        assert.isTrue(Exit.isFailure(reconcileExit));
        if (Exit.isFailure(reconcileExit)) {
          const error = reconcileExit.cause.reasons[0];
          assert.strictEqual(error?._tag, "Fail");
          if (error?._tag === "Fail") {
            assert.instanceOf(error.error, HostUnreachable);
            assert.include(error.error.reason, "255");
          }
        }
      }),
  );

  it.effect("fails with HostUnreachable when SSH is terminated by a signal after step 1", () =>
    Effect.gen(function* () {
      const outcome = {
        stdout: "peal-host ok step-one\n",
        exitStatus: { _tag: "Signaled" as const, signal: "SIGTERM" as const },
      };

      const reconcileExit = yield* Effect.exit(reconcileWith(twoSteps, outcome));
      assert.isTrue(Exit.isFailure(reconcileExit));
      if (Exit.isFailure(reconcileExit)) {
        const error = reconcileExit.cause.reasons[0];
        assert.strictEqual(error?._tag, "Fail");
        if (error?._tag === "Fail") {
          assert.instanceOf(error.error, HostUnreachable);
          assert.include(error.error.reason, "signal");
          assert.include(error.error.reason, "step-two");
        }
      }
    }),
  );

  it.effect(
    "still reports HostRefused with the failing step when a step fails cleanly mid-run",
    () =>
      Effect.gen(function* () {
        const outcome = {
          stdout: "peal-host ok step-one\npeal-host failed step-two\n",
          stderr: "sshd config check failed\n",
          exitStatus: exited(1),
        };

        const reconcileExit = yield* Effect.exit(reconcileWith(threeSteps, outcome));
        assert.isTrue(Exit.isFailure(reconcileExit));
        if (Exit.isFailure(reconcileExit)) {
          const error = reconcileExit.cause.reasons[0];
          assert.strictEqual(error?._tag, "Fail");
          if (error?._tag === "Fail") {
            assert.instanceOf(error.error, HostRefused);
            assert.strictEqual(error.error.step, "step-two");
            assert.strictEqual(error.error.stderr, "sshd config check failed");
          }
        }
      }),
  );

  it.effect("commits digest only when all steps succeed with exit code 0", () =>
    Effect.gen(function* () {
      const outcome = {
        stdout: "peal-host ok step-one\npeal-host changed step-two\n",
        exitStatus: exited(0),
      };

      const result = yield* reconcileWith(twoSteps, outcome);
      assert.deepStrictEqual(result, {
        digest: yield* digestOf(twoSteps),
        steps: ["step-one", "step-two"],
        changed: ["step-two"],
        scheduled: [],
      });
    }),
  );

  it.effect("fails diff when SSH drops mid-check instead of falsely reporting noop", () =>
    Effect.gen(function* () {
      const output: ConfigurationAttributes = {
        digest: yield* digestOf(twoSteps),
        steps: ["step-one", "step-two"],
        changed: [],
        scheduled: [],
      };

      const droppedExit = yield* Effect.exit(
        diffWith(twoSteps, output, {
          stdout: "peal-host ok step-one\n",
          stderr: "Connection closed by remote host\n",
          exitStatus: exited(255),
        }),
      );
      assert.isTrue(Exit.isFailure(droppedExit));
      if (Exit.isFailure(droppedExit)) {
        const error = droppedExit.cause.reasons[0];
        assert.strictEqual(error?._tag, "Fail");
        if (error?._tag === "Fail") {
          assert.instanceOf(error.error, HostUnreachable);
        }
      }

      const okDiff = yield* diffWith(twoSteps, output, {
        stdout: "peal-host ok step-one\npeal-host ok step-two\n",
        exitStatus: exited(0),
      });
      assert.deepStrictEqual(okDiff, { action: "noop" });

      const driftDiff = yield* diffWith(twoSteps, output, {
        stdout: "peal-host ok step-one\npeal-host drift step-two\n",
        exitStatus: exited(0),
      });
      assert.deepStrictEqual(driftDiff, { action: "update" });
    }),
  );

  it.effect(
    "fails with HostUnreachable on duplicate step output missing step 2 or unexpected drift status in apply",
    () =>
      Effect.gen(function* () {
        const duplicateExit = yield* Effect.exit(
          reconcileWith(twoSteps, {
            stdout: "peal-host ok step-one\npeal-host ok step-one\n",
            exitStatus: exited(0),
          }),
        );
        assert.isTrue(Exit.isFailure(duplicateExit));
        if (Exit.isFailure(duplicateExit)) {
          const error = duplicateExit.cause.reasons[0];
          assert.strictEqual(error?._tag, "Fail");
          if (error?._tag === "Fail") {
            assert.instanceOf(error.error, HostUnreachable);
            assert.include(error.error.reason, "step-two");
          }
        }

        const driftInApplyExit = yield* Effect.exit(
          reconcileWith(twoSteps, {
            stdout: "peal-host ok step-one\npeal-host drift step-two\n",
            exitStatus: exited(0),
          }),
        );
        assert.isTrue(Exit.isFailure(driftInApplyExit));
        if (Exit.isFailure(driftInApplyExit)) {
          const error = driftInApplyExit.cause.reasons[0];
          assert.strictEqual(error?._tag, "Fail");
          if (error?._tag === "Fail") {
            assert.instanceOf(error.error, HostUnreachable);
            assert.include(error.error.reason, "drift");
          }
        }
      }),
  );
});
