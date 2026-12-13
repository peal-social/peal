import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InternalApi as AssistantInternalApi } from "peal-domain-assistant/InternalApi.api";
import type { Use } from "peal-domain-assistant/Provider/Catalogue";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

type Internal = typeof AssistantInternalApi.Client.Service;

/**
 * The uses a workspace answers with its own provider (the assistant's
 * `Choices` view), for the `Terms` middleware, which runs inside the
 * model it reads. It waits for the model's internal client, handed to it
 * once the model is up (`fillChoices`).
 */
export class ChoicesReader extends Context.Service<
  ChoicesReader,
  {
    readonly own: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<Use>>;
    readonly fill: (internal: Internal) => Effect.Effect<void>;
  }
>()("Peal/Assistant/ChoicesReader") {}

export const ChoicesReaderSlot = Layer.effect(
  ChoicesReader,
  Effect.map(Deferred.make<Internal>(), (client) => ({
    own: (workspaceId: WorkspaceId) =>
      Deferred.await(client).pipe(
        Effect.flatMap((internal) => internal.Choices.get(workspaceId)),
        Effect.map((choices) => choices?.own ?? []),
        Effect.orDie,
      ),
    fill: (internal: Internal) => Deferred.succeed(client, internal).pipe(Effect.asVoid),
  })),
);

/** Hands the slot the model's internal client. */
export const fillChoices = Layer.effectDiscard(
  Effect.gen(function* () {
    const reader = yield* ChoicesReader;
    const internal = yield* AssistantInternalApi.Client;
    yield* reader.fill(internal);
  }),
);
