// Waits until every development service reports healthy, as Compose's
// `up --wait` did: a deploy starts the containers, and their health checks
// say when each is ready. Fails after two minutes, naming those that are
// not.
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import { devContainers, readDevSettings } from "../src/Settings.ts";

/** A container's health as `docker inspect` reports it; a container missing or without one is not healthy. */
const healthOf = (name: string) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const child = yield* spawner.spawn(
      ChildProcess.make("docker", ["inspect", "--format", "{{.State.Health.Status}}", name], {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
      }),
    );
    const [stdout, code] = yield* Effect.all(
      [child.stdout.pipe(Stream.decodeText, Stream.mkString), child.exitCode],
      { concurrency: "unbounded" },
    );

    return code === 0 ? stdout.trim() : "missing";
  }).pipe(
    Effect.scoped,
    Effect.orElseSucceed(() => "missing"),
  );

const expectedContainers = readDevSettings.pipe(
  Effect.map((settings) =>
    settings.telemetry.enabled
      ? [
          devContainers.postgres,
          devContainers.seaweedfs,
          devContainers.mailpit,
          devContainers.stripeMock,
          devContainers.otelLgtm,
        ]
      : [
          devContainers.postgres,
          devContainers.seaweedfs,
          devContainers.mailpit,
          devContainers.stripeMock,
        ],
  ),
);

const notHealthy = expectedContainers.pipe(
  Effect.flatMap((containers) =>
    Effect.filter(containers, (name) =>
      healthOf(name).pipe(Effect.map((health) => health !== "healthy")),
    ),
  ),
);

const program = notHealthy.pipe(
  Effect.flatMap((waiting) => (waiting.length === 0 ? Effect.void : Effect.fail(waiting))),
  Effect.retry({ schedule: Schedule.spaced(Duration.seconds(1)), times: 120 }),
  Effect.tap(() => Effect.log("The development stack is healthy.")),
  Effect.catch((waiting: ReadonlyArray<string>) =>
    Effect.die(new Error(`Not healthy after two minutes: ${waiting.join(", ")}.`)),
  ),
);

program.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
