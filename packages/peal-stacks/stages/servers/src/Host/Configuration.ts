import { isResolved } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import type * as Redacted from "effect/Redacted";
import { HostRefused } from "./HostRefused.ts";
import { HostUnreachable } from "./HostUnreachable.ts";
import type { Providers } from "./Providers.ts";
import { runOnHost } from "./Remote.ts";
import { digestOf, missingSteps } from "./Script.ts";
import type { Step } from "./Step.ts";

export interface ConfigurationProps {
  /** Where SSH reaches the server, `ssh://ops@<host>`: the Servers stage's `sshTarget`. */
  readonly target: Redacted.Redacted<string>;
  /** What the server holds, in the order it is made (`hostSteps`). */
  readonly steps: ReadonlyArray<Step>;
}

export interface ConfigurationAttributes {
  /** The steps' digest, as last applied. */
  readonly digest: string;
  readonly steps: ReadonlyArray<string>;
  /** What the last deploy changed, and what it scheduled once it had returned (the engine's restart). */
  readonly changed: ReadonlyArray<string>;
  readonly scheduled: ReadonlyArray<string>;
}

/**
 * The configuration of a server Peal does not create, applied over SSH as
 * root: each step's check, then its change where the check fails, then
 * the check again (`Script.ts`). A plan runs the checks alone, so it shows
 * a server that drifted (a file changed by hand) as an update; a deploy
 * changes only what fails, and the next one finds nothing to do. It
 * replaces the Ansible roles `system`, `ssh`, `docker`, `firewall` and
 * `peal_disks` on production's dedicated server.
 *
 * Destroying it leaves the server as it is: a host keeps its accounts,
 * sshd and Docker, which the deploys reach it through.
 *
 * @resource
 */
export interface Configuration extends Resource<
  "Peal.Host.Configuration",
  ConfigurationProps,
  ConfigurationAttributes,
  never,
  Providers
> {}

export const Configuration = Resource<Configuration>("Peal.Host.Configuration");

export const ConfigurationProvider = () =>
  Provider.effect(
    Configuration,
    Effect.gen(function* () {
      // The operator's own processes, which `ssh` runs among.
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

      const run = (...args: Parameters<typeof runOnHost>) =>
        runOnHost(...args).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        );
      return Configuration.Provider.of({
        diff: Effect.fn(function* ({ news, output }) {
          if (!isResolved(news) || output === undefined) return undefined;
          if ((yield* digestOf(news.steps)) !== output.digest) return { action: "update" } as const;
          // The same steps: whether the server still holds them.
          const { statuses, exitCode, stderr } = yield* run(news.target, news.steps, "check");
          const missing = missingSteps(news.steps, statuses);
          if (exitCode !== 0 || missing.length > 0) {
            const tail = stderr.trim().slice(-2000);
            return yield* HostUnreachable.make({
              reason:
                missing.length > 0
                  ? `host check exited ${exitCode} before all steps completed (missing: ${missing.join(", ")})${tail ? `: ${tail}` : ""}`
                  : `host check exited ${exitCode}: ${tail || "no output"}`,
            });
          }

          return statuses.every(({ status }) => status === "ok")
            ? ({ action: "noop" } as const)
            : ({ action: "update" } as const);
        }),
        reconcile: Effect.fn(function* ({ news, session }) {
          const { statuses, exitCode, stderr } = yield* run(news.target, news.steps, "apply");
          const failed = statuses.find(({ status }) => status === "failed");
          if (failed !== undefined)
            return yield* HostRefused.make({
              step: failed.step,
              stderr: stderr.trim().slice(-4000),
            });
          const missing = missingSteps(news.steps, statuses);
          const unexpected = statuses.find(
            ({ status }) => status !== "ok" && status !== "changed" && status !== "scheduled",
          );
          if (exitCode !== 0 || missing.length > 0 || unexpected !== undefined) {
            const tail = stderr.trim().slice(-2000);
            let reason: string;
            if (missing.length > 0) {
              const suffix = tail ? `: ${tail}` : "";
              reason = `host apply exited ${exitCode} before all steps completed (missing: ${missing.join(", ")})${suffix}`;
            } else if (unexpected !== undefined) {
              reason = `host apply reported unexpected status "${unexpected.status}" for step "${unexpected.step}"`;
            } else {
              reason = `host apply exited ${exitCode}: ${tail || "no output"}`;
            }
            return yield* HostUnreachable.make({ reason });
          }
          const changed = statuses
            .filter(({ status }) => status === "changed")
            .map(({ step }) => step);
          const scheduled = statuses
            .filter(({ status }) => status === "scheduled")
            .map(({ step }) => step);
          if (changed.length > 0) yield* session.note(`changed: ${changed.join(", ")}`);
          if (scheduled.length > 0)
            yield* session.note(`scheduled once this deploy has returned: ${scheduled.join(", ")}`);

          return {
            digest: yield* digestOf(news.steps),
            steps: news.steps.map(({ name }) => name),
            changed,
            scheduled,
          };
        }),
        // The server keeps what it holds: removing sshd's settings or the
        // administrators' account would lock everyone out.
        delete: () => Effect.void,
        list: () => Effect.succeed([]),
      });
    }),
  );
