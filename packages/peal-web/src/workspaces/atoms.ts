import { Effect, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { InvitationId } from "peal-domain-access/Invitation/Invitation.id";
import { Invitee, inviteeSubject } from "peal-domain-access/Invitation/Invitee";
import { KeyId } from "peal-domain-access/Key/Key.id";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import type { Role } from "peal-domain-shared/Role";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

import { domainRuntime, liveView, newCommandId, sendOnce } from "#api/atoms.ts";
import { AccessApi, inWorkspace } from "#api/domain.ts";

// The access model as the screens read and change it: a workspace's
// roster (its name and slug, members, pending invitations and security)
// and its API keys, each a live view, and every command a member sends,
// each sent once with its own command id (`sendOnce`). A command passes
// `accessChanged(workspaceId)`, which reads the workspace's views again
// with what it changed.

/** What reads a workspace's access views again once a change lands. */
export const accessChanged = (workspaceId: string): readonly string[] => [
  `access:${workspaceId}`,
];

const workspace = (workspaceId: string) => WorkspaceId.make(workspaceId);

/** A workspace's roster: name, slug, members, invitations, two-step. */
export const rosterAtom = Atom.family((workspaceId: string) =>
  liveView({
    follow: Stream.unwrap(
      AccessApi.Client.pipe(
        Effect.map((access) =>
          access.Members.watch(workspace(workspaceId), inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: accessChanged(workspaceId),
    read: AccessApi.Client.pipe(
      Effect.flatMap((access) =>
        access.Members.get(workspace(workspaceId), inWorkspace(workspaceId))
      )
    ),
  })
);

/**
 * A workspace's invitations still waiting, each with the address it went
 * to: the roster keeps those addresses sealed, so they are read opened
 * here, by whoever may invite, again whenever access changes.
 */
export const pendingInvitationsAtom = Atom.family((workspaceId: string) =>
  domainRuntime
    .atom(
      AccessApi.Client.pipe(
        Effect.flatMap((access) =>
          access.PendingInvitations(
            { workspaceId: workspace(workspaceId) },
            inWorkspace(workspaceId)
          )
        ),
        Effect.map(({ invitations }) => invitations)
      )
    )
    .pipe(Atom.withReactivity(accessChanged(workspaceId)))
);

/** A workspace's API keys, never their secrets. */
export const keysAtom = Atom.family((workspaceId: string) =>
  liveView({
    follow: Stream.unwrap(
      AccessApi.Client.pipe(
        Effect.map((access) =>
          access.Keys.watch(workspace(workspaceId), inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => state)),
    keys: accessChanged(workspaceId),
    read: AccessApi.Client.pipe(
      Effect.flatMap((access) =>
        access.Keys.get(workspace(workspaceId), inWorkspace(workspaceId))
      )
    ),
  })
);

/** What every command of a workspace takes: its id, and the command's id to try again with. */
interface Sent {
  readonly workspaceId: string;
  /** The id of an earlier try whose outcome is unknown; a new one otherwise. */
  readonly commandId?: string;
}

type Access = typeof AccessApi.Client.Service;

/** How a member's command is sent: in its workspace, answering once its views hold it. */
interface SendOptions {
  readonly headers: Readonly<Record<string, string>>;
  readonly consistency: "strong";
  readonly commandId: string;
}

/**
 * A member's command in a workspace, as an atom function: sent once
 * (`sendOnce`), answering once the workspace's views hold it, then the
 * workspace's views read again.
 */
const accessCommand = <I extends Sent, A, E>(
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
    ).pipe(Reactivity.mutation(accessChanged(input.workspaceId)))
  );

/**
 * Makes a workspace: its id is made by the caller, its slug claimed with
 * it. It answers once the workspace's views hold it, so its pages open on
 * it.
 */
export const createWorkspace = accessCommand(
  (
    access,
    input: Sent & { readonly name: string; readonly slug: string },
    options
  ) =>
    access.CreateWorkspace(
      {
        name: input.name,
        slug: Slug.make(input.slug),
        workspaceId: workspace(input.workspaceId),
      },
      { commandId: options.commandId, consistency: options.consistency }
    )
);

export const renameWorkspace = accessCommand(
  (access, input: Sent & { readonly name: string }, options) =>
    access.RenameWorkspace(
      { name: input.name, workspaceId: workspace(input.workspaceId) },
      options
    )
);

export const changeSlug = accessCommand(
  (access, input: Sent & { readonly slug: string }, options) =>
    access.ChangeSlug(
      {
        slug: Slug.make(input.slug),
        workspaceId: workspace(input.workspaceId),
      },
      options
    )
);

/**
 * Invites an address; the invitation's id is the caller's, so a retry is
 * the same invitation. The address goes plain, for the invitation's own
 * key: the model seals it as it arrives.
 */
export const invite = accessCommand(
  (
    access,
    input: Sent & {
      readonly email: string;
      readonly role: Role;
      readonly invitationId: string;
    },
    options
  ) =>
    access.Invite(
      {
        invitationId: InvitationId.make(input.invitationId),
        invitee: Invitee.plain(inviteeSubject(input.invitationId), input.email),
        role: input.role,
        workspaceId: workspace(input.workspaceId),
      },
      options
    )
);

export const cancelInvitation = accessCommand(
  (access, input: Sent & { readonly invitationId: string }, options) =>
    access.CancelInvitation(
      {
        invitationId: InvitationId.make(input.invitationId),
        workspaceId: workspace(input.workspaceId),
      },
      options
    )
);

export const changeRole = accessCommand(
  (
    access,
    input: Sent & { readonly userId: string; readonly role: Role },
    options
  ) =>
    access.ChangeRole(
      {
        role: input.role,
        userId: UserId.make(input.userId),
        workspaceId: workspace(input.workspaceId),
      },
      options
    )
);

/** Removes a member; a member removing themself leaves the workspace. */
export const removeMember = accessCommand(
  (access, input: Sent & { readonly userId: string }, options) =>
    access.RemoveMember(
      {
        userId: UserId.make(input.userId),
        workspaceId: workspace(input.workspaceId),
      },
      options
    )
);

export const requireTwoStep = accessCommand(
  (access, input: Sent & { readonly required: boolean }, options) =>
    access.RequireTwoStep(
      { required: input.required, workspaceId: workspace(input.workspaceId) },
      options
    )
);

export const revokeKey = accessCommand(
  (access, input: Sent & { readonly keyId: string }, options) =>
    access.RevokeKey({ keyId: KeyId.make(input.keyId) }, options)
);

/**
 * Deletes the workspace for good, its name typed again: from the answer
 * on nobody acts in it, and its erasure reaches every model afterwards.
 */
export const deleteWorkspace = accessCommand(
  (access, input: Sent & { readonly name: string }, options) =>
    access.DeleteWorkspace(
      { name: input.name, workspaceId: workspace(input.workspaceId) },
      options
    )
);

/** A new invitation's id, as the access model takes it. */
export const newInvitationId = (): string =>
  `inv_${newCommandId().replaceAll("-", "")}`;

/** A new workspace's id. */
export const newWorkspaceId = (): string =>
  `ws_${newCommandId().replaceAll("-", "")}`;

/** A workspace as the switcher and the OAuth picker show it. */
export interface WorkspaceCard {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly members: Readonly<Record<string, Role>>;
}

/**
 * The workspaces of a list of ids (joined by spaces, so the atom is keyed
 * by a plain string) that the access model still reads to this person,
 * each read once: one it refuses, or that does not exist, is left out.
 */
export const workspaceCardsAtom = Atom.family((ids: string) =>
  domainRuntime.atom(
    Effect.forEach(
      ids.split(" ").filter((id) => id !== ""),
      (workspaceId) =>
        AccessApi.Client.pipe(
          Effect.flatMap((access) =>
            access.Members.get(workspace(workspaceId), inWorkspace(workspaceId))
          )
        ).pipe(
          Effect.map((roster): readonly WorkspaceCard[] =>
            roster === null
              ? []
              : [
                  {
                    id: workspaceId,
                    members: roster.members,
                    name: roster.name,
                    slug: roster.slug,
                  },
                ]
          ),
          Effect.orElseSucceed((): readonly WorkspaceCard[] => [])
        ),
      { concurrency: 4 }
    ).pipe(Effect.map((cards) => cards.flat()))
  )
);
