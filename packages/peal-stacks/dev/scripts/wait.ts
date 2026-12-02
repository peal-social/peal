// Waits until every development service reports healthy, as Compose's
// `up --wait` did: a deploy starts the containers, and their health checks
// say when each is ready. Fails after two minutes, naming those that are
// not.
import { execFileSync } from "node:child_process";

import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";

import { devContainers } from "../src/Settings.ts";

const healthOf = (name: string): string =>
  execFileSync(
    "docker",
    ["inspect", "--format", "{{.State.Health.Status}}", name],
    {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }
  ).trim();

const notHealthy = Effect.sync(() =>
  Object.values(devContainers).filter((name) => {
    try {
      return healthOf(name) !== "healthy";
    } catch {
      return true;
    }
  })
);

const program = notHealthy.pipe(
  Effect.flatMap((waiting) =>
    waiting.length === 0 ? Effect.void : Effect.fail(waiting)
  ),
  Effect.retry({ schedule: Schedule.spaced(Duration.seconds(1)), times: 120 }),
  Effect.tap(() => Effect.log("The development stack is healthy.")),
  Effect.catch((waiting: ReadonlyArray<string>) =>
    Effect.die(
      new Error(`Not healthy after two minutes: ${waiting.join(", ")}.`)
    )
  )
);

Effect.runPromise(program).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
