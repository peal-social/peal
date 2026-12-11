import { Stack } from "alchemy/Stack";
import * as Effect from "effect/Effect";
import * as Hashes from "../Hashes.ts";
import { serverStages } from "./Settings.ts";

/** The swarm services a reader looks for by name: the Api and the cluster's runners. */
export type NamedService = "api" | "runner";

/** `label` as a lowercase DNS label of at most 63 characters, ending in a hash of the whole when shortened. */
const dnsLabel = (label: string): Effect.Effect<string> => {
  const clean = label
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]+/gu, "-")
    .replaceAll(/^-+|-+$/gu, "");
  if (clean.length <= 63) return Effect.succeed(clean);
  return Effect.map(
    Hashes.sha256Hex(clean),
    (hex) => `${clean.slice(0, 54).replace(/-+$/u, "")}-${hex.slice(0, 8)}`,
  );
};

/**
 * A service's name, which says what it runs: `app-peal-api` and
 * `app-peal-runner` on Peal's own servers, where the stage owns its
 * engine, and the stage's name after it elsewhere (`app-peal-api-<stage>`),
 * since a developer's engine holds every checkout's stage. A DNS label:
 * the runners' name is also how the Api reaches their gateway and how they
 * find each other (`tasks.<name>`). It depends on the stage's name alone,
 * so a runner computes the same one at run time as the deploy did.
 */
export const serviceNameOf = (service: NamedService) =>
  Effect.gen(function* () {
    const stack = yield* Stack;
    const base = `${stack.name}-peal-${service}`;
    return yield* dnsLabel(
      (serverStages as ReadonlyArray<string>).includes(stack.stage)
        ? base
        : `${base}-${stack.stage}`,
    );
  });
