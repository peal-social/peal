import { Effect, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { KeyId } from "peal-domain-access/Key/Key.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import { AccessApi, inWorkspace } from "#api/domain.ts";

// A workspace's partner account, on the access model: the account and the
// workspaces it owns (`Partnership`), its keys (`PartnerKeys`), each a live
// view, whether this server lets its people open one (`SelfService`), and
// every command its people send, each once with its own command id. A key
// is issued by the server, which shows its secret once (`issue-key.ts`).

/** What reads the account's views again once a change lands. */
export const partnerChanged = (workspaceId: string): readonly string[] => [
  `partner:${workspaceId}`,
];

const workspace = (workspaceId: string) => WorkspaceId.make(workspaceId);

/** The workspace's partner account, and the workspaces it owns. */
export const partnershipAtom = Atom.family((workspaceId: string) =>
  liveView({
    follow: Stream.unwrap(
      AccessApi.Client.pipe(
        Effect.map((access) =>
          access.Partnership.watch(
            workspace(workspaceId),
            inWorkspace(workspaceId)
          )
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: partnerChanged(workspaceId),
    read: AccessApi.Client.pipe(
      Effect.flatMap((access) =>
        access.Partnership.get(workspace(workspaceId), inWorkspace(workspaceId))
      )
    ),
  })
);

/** The account's keys, never their secrets. */
export const partnerKeysAtom = Atom.family((workspaceId: string) =>
  liveView({
    follow: Stream.unwrap(
      AccessApi.Client.pipe(
        Effect.map((access) =>
          access.PartnerKeys.watch(
            workspace(workspaceId),
            inWorkspace(workspaceId)
          )
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: partnerChanged(workspaceId),
    read: AccessApi.Client.pipe(
      Effect.flatMap((access) =>
        access.PartnerKeys.get(workspace(workspaceId), inWorkspace(workspaceId))
      )
    ),
  })
);

/** Whether this server lets the workspace's people open an account themselves. */
export const selfServiceAtom = Atom.family((workspaceId: string) =>
  domainRuntime.atom(
    AccessApi.Client.pipe(
      Effect.flatMap((access) =>
        access.SelfService({}, inWorkspace(workspaceId))
      ),
      Effect.map(({ canOpen }) => canOpen)
    )
  )
);

/** What every command takes: its workspace, and the id of an earlier try whose outcome is unknown. */
interface Sent {
  readonly workspaceId: string;
  readonly commandId?: string;
}

type Access = typeof AccessApi.Client.Service;

interface SendOptions {
  readonly headers: Readonly<Record<string, string>>;
  readonly consistency: "strong";
  readonly commandId: string;
}

const partnerCommand = <I extends Sent, A, E>(
  send: (access: Access, input: I, options: SendOptions) => Effect.Effect<A, E>
) =>
  domainRuntime.fn((input: I) =>
    AccessApi.Client.pipe(
      Effect.flatMap((access) =>
        sendOnce(
          (commandId) =>
            send(access, input, {
              ...inWorkspace(input.workspaceId),
              commandId,
              consistency: "strong",
            }),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(partnerChanged(input.workspaceId)))
  );

export const openPartner = partnerCommand(
  (access, input: Sent & { readonly name: string }, options) =>
    access.OpenPartner(
      { name: input.name, workspaceId: workspace(input.workspaceId) },
      options
    )
);

/** What a change sets: the name, the logo and the colour (null removes them), the origins (the whole list). */
export interface PartnerChange {
  readonly name: string;
  readonly logoUrl: string | null;
  readonly accentColor: string | null;
  readonly returnOrigins: readonly string[];
}

export const updatePartner = partnerCommand(
  (access, input: Sent & PartnerChange, options) =>
    access.UpdatePartner(
      {
        accentColor: input.accentColor,
        logoUrl: input.logoUrl,
        name: input.name,
        returnOrigins: input.returnOrigins,
        workspaceId: workspace(input.workspaceId),
      },
      options
    )
);

export const closePartner = partnerCommand((access, input: Sent, options) =>
  access.ClosePartner({ workspaceId: workspace(input.workspaceId) }, options)
);

export const revokePartnerKey = partnerCommand(
  (access, input: Sent & { readonly keyId: string }, options) =>
    access.RevokePartnerKey({ keyId: KeyId.make(input.keyId) }, options)
);
