import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { configureAssistant } from "../Permissions.ts";
import { Setup } from "./Setup.aggregate.ts";
import { Choice } from "./SetupState.ts";

/**
 * A workspace's own providers as its managers read them: each connected
 * provider's address and what each use chose. Never a key: the model holds
 * none, and nothing here says more than which generation the store holds.
 */
export class Providers extends Domain.View(
  "Providers",
  {
    from: [Setup],
    key: Setup,
    middleware: [Session],
    rejects: [MissingPermission],
    state: Schema.Struct({
      connections: Schema.Record(Schema.String, Schema.Struct({ address: Schema.String })),
      choices: Schema.Record(Schema.String, Choice),
    }),
    initial: { connections: {}, choices: {} },
    evolve: {
      ProviderConnected: (s, e) => ({
        ...s,
        connections: { ...s.connections, [e.provider]: { address: e.address } },
      }),
      ProviderDisconnected: (s, e) => ({
        connections: Object.fromEntries(
          Object.entries(s.connections).filter(([provider]) => provider !== e.provider),
        ),
        choices: Object.fromEntries(
          Object.entries(s.choices).filter(([use]) => !e.unset.some((u) => u === use)),
        ),
      }),
      ModelChosen: (s, e) => ({
        ...s,
        choices: { ...s.choices, [e.use]: { provider: e.provider, model: e.model } },
      }),
      ModelCleared: (s, e) => ({
        ...s,
        choices: Object.fromEntries(Object.entries(s.choices).filter(([use]) => use !== e.use)),
      }),
    },
  },
  {
    description:
      "The workspace's own AI providers: each connected provider's address, and the provider and model chosen for each use. Never a key. Needs assistant:configure.",
  },
) {}

/** A manager of the workspace. */
export const ProvidersLive = Providers.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(configureAssistant, request.key.id);
    }),
  ),
);
