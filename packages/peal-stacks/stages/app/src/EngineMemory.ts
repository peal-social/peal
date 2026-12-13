import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Settings } from "peal-server/Docker/Settings";

/** `docker info`'s `MemTotal`: the bytes of memory the engine's host has. */
const MemTotal = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Int));

/** MiB from the engine's answer, or undefined when it is not a count of bytes. */
export const memoryOfInfo = (answer: string): number | undefined => {
  const bytes = MemTotal(answer.trim());
  return bytes._tag === "Some" && bytes.value > 0
    ? Math.floor(bytes.value / (1024 * 1024))
    : undefined;
};

/**
 * The server's memory in MiB, as the stage's Docker engine reports it
 * (`docker info`'s `MemTotal`), read once when the App stack is evaluated,
 * before it plans: every process's budget is a share of it (`Memory.ts`),
 * so nothing is sized for one machine. The engine is the one the stage
 * deploys to (`Engine.ts`): this machine's current Docker context, or a
 * server's over SSH at `PEAL_DOCKER_HOST`, else at `serverHost`, the
 * Servers stack's SSH target, which the App stack reads from that stack's
 * outputs only when it needs it. Neither address is ever printed.
 */
export const engineMemory = <R>(
  serverHost: Effect.Effect<Redacted.Redacted<string> | undefined, never, R>,
) =>
  Effect.gen(function* () {
    const settings = yield* Settings;
    const configured = yield* Config.option(Config.Redacted("PEAL_DOCKER_HOST")).pipe(Effect.orDie);
    let host: Redacted.Redacted<string> | undefined;
    if (settings.engine !== "current") {
      host = configured._tag === "Some" ? configured.value : yield* serverHost;
    }
    if (settings.engine === "ssh" && host === undefined) {
      return yield* Effect.die(
        new Error(
          `The ${settings.kind} stage needs PEAL_DOCKER_HOST, or the Servers stack's address.`,
        ),
      );
    }
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const answer = yield* spawner
      .string(
        ChildProcess.make("docker", [
          ...(host === undefined ? [] : ["--host", Redacted.value(host)]),
          "info",
          "--format",
          "{{json .MemTotal}}",
        ]),
      )
      .pipe(Effect.orElseSucceed(() => ""));
    const memory = memoryOfInfo(answer);
    if (memory === undefined) {
      return yield* Effect.die(
        new Error(
          `The ${settings.kind} stage's Docker engine did not say how much memory its server has (docker info).`,
        ),
      );
    }

    return memory;
  });
