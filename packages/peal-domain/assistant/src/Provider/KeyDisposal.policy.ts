import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { ProviderDisconnected } from "./DisconnectProvider.command.ts";
import { Keys } from "./Keys.external.ts";
import { Setup } from "./Setup.aggregate.ts";

/**
 * Whenever a workspace removes a provider, discard its keys from the store,
 * up to the one it removed: a removal that runs late, after the workspace
 * connected the provider again with a new key, leaves that key. Discarding
 * twice does nothing.
 */
export class KeyDisposal extends Domain.Policy(
  "KeyDisposal",
  { from: Setup, on: [ProviderDisconnected] },
  { description: "Discards the keys of a provider a workspace removed." },
) {}

export const KeyDisposalLive = KeyDisposal.toLayer(
  Effect.gen(function* () {
    const keys = yield* Keys;

    return Effect.fn(function* ({ source, event }) {
      yield* keys.discard({
        workspaceId: source.id,
        provider: event.provider,
        upTo: event.keyGeneration ?? null,
      });
    });
  }),
);
