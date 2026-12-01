import { Effect, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Atom, Reactivity } from "effect/reactivity";
import type { ProviderId, Use } from "peal-domain-assistant/Provider/Catalogue";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import { AssistantApi, inWorkspace } from "#api/domain.ts";
import type { ConnectionRequest } from "#assistant/connections.ts";
import { sealProviderKey } from "#assistant/provider-key.ts";

// The workspace's own providers and its model for each use, as the
// assistant model's `Providers` view reads them, live; each change sends
// one command, then reads them again.

/** What refreshes the providers and the models once a change lands. */
export const providersChanged = (workspaceId: string): readonly string[] => [
  `ai-providers:${workspaceId}`,
];

/** The workspace's connected providers and what each use chose, live. */
export const workspaceProviders = Atom.family((workspaceId: string) => {
  const key = WorkspaceId.make(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      AssistantApi.Client.pipe(
        Effect.map((assistant) =>
          assistant.Providers.watch(key, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: providersChanged(workspaceId),
    read: AssistantApi.Client.pipe(
      Effect.flatMap((assistant) =>
        assistant.Providers.get(key, inWorkspace(workspaceId))
      )
    ),
  });
});

/**
 * Connects a provider, or changes its address or key: a key typed is
 * sealed by the server first (`sealProviderKey`), then `ConnectProvider`
 * names its generation; without one the saved key stays, for the same
 * address only.
 */
export const connectProvider = domainRuntime.fn(
  (input: {
    readonly request: ConnectionRequest;
    readonly workspaceId: string;
  }) =>
    Effect.gen(function* connect() {
      const { request, workspaceId } = input;

      const keyGeneration =
        request.key === null
          ? null
          : yield* sealProviderKey(workspaceId, {
              ...request,
              key: request.key,
            }).pipe(Effect.provide(FetchHttpClient.layer));

      const assistant = yield* AssistantApi.Client;

      return yield* sendOnce((commandId) =>
        assistant.ConnectProvider(
          {
            address: request.address,
            keyGeneration,
            provider: request.provider,
            workspaceId: WorkspaceId.make(workspaceId),
          },
          { ...inWorkspace(workspaceId), commandId }
        )
      );
    }).pipe(Reactivity.mutation(providersChanged(input.workspaceId)))
);

/** Removes a provider, its key and every use chosen on it. */
export const disconnectProvider = domainRuntime.fn(
  (input: { readonly provider: ProviderId; readonly workspaceId: string }) =>
    AssistantApi.Client.pipe(
      Effect.flatMap((assistant) =>
        sendOnce((commandId) =>
          assistant.DisconnectProvider(
            {
              provider: input.provider,
              workspaceId: WorkspaceId.make(input.workspaceId),
            },
            { ...inWorkspace(input.workspaceId), commandId }
          )
        )
      )
    ).pipe(Reactivity.mutation(providersChanged(input.workspaceId)))
);

/** Chooses a connected provider and its model for a use (none for slide videos). */
export const setModel = domainRuntime.fn(
  (input: {
    readonly model: string | null;
    readonly provider: ProviderId;
    readonly use: Use;
    readonly workspaceId: string;
  }) =>
    AssistantApi.Client.pipe(
      Effect.flatMap((assistant) =>
        sendOnce((commandId) =>
          assistant.ChooseModel(
            {
              model: input.model,
              provider: input.provider,
              use: input.use,
              workspaceId: WorkspaceId.make(input.workspaceId),
            },
            { ...inWorkspace(input.workspaceId), commandId }
          )
        )
      )
    ).pipe(Reactivity.mutation(providersChanged(input.workspaceId)))
);

/** Stops asking the workspace's own provider for a use. */
export const unsetModel = domainRuntime.fn(
  (input: { readonly use: Use; readonly workspaceId: string }) =>
    AssistantApi.Client.pipe(
      Effect.flatMap((assistant) =>
        sendOnce((commandId) =>
          assistant.ClearModel(
            {
              use: input.use,
              workspaceId: WorkspaceId.make(input.workspaceId),
            },
            { ...inWorkspace(input.workspaceId), commandId }
          )
        )
      )
    ).pipe(Reactivity.mutation(providersChanged(input.workspaceId)))
);
