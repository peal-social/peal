import * as Effect from "effect/Effect";
import { Reach } from "peal-domain-publishing/Rules/Reach.external";
import { PlatformAdapters } from "../Platforms/Registry.ts";

/**
 * The publishing model's `Reach`: what the registry's adapter for a
 * platform has. Later parts go as replies where it sends threads
 * (`capabilities.threads`); a live post is edited or deleted where it has
 * `edit` or `remove`. A platform without a post adapter (a website's
 * account, or none) can do none of it. It asks no platform.
 */
export const ReachLive = Reach.toLayer(
  Effect.gen(function* () {
    const adapters = yield* PlatformAdapters;

    return {
      of: ({ platform }) =>
        Effect.sync(() => {
          const adapter = adapters.of(platform);
          return adapter === undefined || adapter.publish === undefined
            ? { parts: false, edit: false, remove: false }
            : {
                parts: adapter.capabilities.threads,
                edit: adapter.edit !== undefined,
                remove: adapter.remove !== undefined,
              };
        }),
    };
  }),
);
