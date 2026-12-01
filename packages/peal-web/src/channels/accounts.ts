import { DateTime, Effect, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import type { Status } from "peal-domain-social-accounts/Account/Standing";
import type { Login, Platform } from "peal-domain-social-accounts/Platform";

import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import { inWorkspace, SocialAccountsApi } from "#api/domain.ts";

// The social accounts model as the screens read and change it: a
// workspace's channels (the model's accounts), live, and naming, turning
// off and on, and disconnecting one. Connecting goes through the server's
// connect routes (`#channels/connect-api.ts`), which talk to the platform.

/**
 * A channel as every screen reads it: one account of the workspace's
 * `Roster`, with its id. What the platform shows of it, the name the
 * workspace gave it, and where it stands.
 */
export interface Channel {
  readonly id: string;
  readonly platform: Platform;
  /** Which of Peal's sign-ins it came through, where a platform has several. */
  readonly login: Login | null;
  readonly handle: string;
  readonly displayName: string | null;
  readonly avatarUrl: string | null;
  readonly label: string | null;
  readonly status: Status;
  /**
   * Whether the platform refused its token: it must be connected again,
   * which `status` says unless the channel is turned off. Absent where a
   * screen builds a channel without it (read as false).
   */
  readonly reconnectNeeded?: boolean;
  /** When its token runs out, in milliseconds since the epoch; null for one that lasts. */
  readonly tokenExpiresAt?: number | null;
  /** Whether Peal renews its token before `tokenExpiresAt`. */
  readonly tokenRenews?: boolean;
  /** When it was let in, in milliseconds since the epoch; null while it waits for room. */
  readonly connectedAt?: number | null;
}

/**
 * When a member must connect the channel again, in milliseconds since the
 * epoch: the end of a token Peal cannot renew, while the channel still
 * works; null otherwise.
 */
export const reconnectBy = (channel: Channel): number | null =>
  channel.tokenRenews === true || channel.status === "reconnectNeeded"
    ? null
    : (channel.tokenExpiresAt ?? null);

const millisOf = (at: DateTime.Utc | null | undefined): number | null =>
  at === null || at === undefined ? null : DateTime.toEpochMillis(at);

/** A roster's accounts as channels, in the order the roster keeps them. */
export const channelsOf = (roster: {
  readonly accounts: Readonly<
    Record<
      string,
      Omit<Channel, "id" | "tokenExpiresAt" | "connectedAt"> & {
        readonly tokenExpiresAt?: DateTime.Utc | null;
        readonly connectedAt?: DateTime.Utc | null;
      }
    >
  >;
}): readonly Channel[] =>
  Object.entries(roster.accounts).map(([id, account]) => ({
    ...account,
    connectedAt: millisOf(account.connectedAt),
    id,
    tokenExpiresAt: millisOf(account.tokenExpiresAt),
  }));

/** A channel turned off, or waiting for room in the plan: nothing goes out on it. */
export const isOff = (channel: Pick<Channel, "status">): boolean =>
  channel.status === "disabled" || channel.status === "pending";

/** What reads a workspace's channels again once a change of this tab lands. */
export const channelsChanged = (workspaceId: string): readonly string[] => [
  `social-accounts:${workspaceId}`,
];

/** A workspace's channels, read once then followed live. */
export const rosterAtom = Atom.family((workspaceId: string) => {
  const key = WorkspaceId.make(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      SocialAccountsApi.Client.pipe(
        Effect.map((accounts) =>
          accounts.Roster.watch(key, inWorkspace(workspaceId))
        )
      )
    ).pipe(
      Stream.map(({ state }) => (state === null ? [] : channelsOf(state)))
    ),
    keys: channelsChanged(workspaceId),
    read: SocialAccountsApi.Client.pipe(
      Effect.flatMap((accounts) =>
        accounts.Roster.get(key, inWorkspace(workspaceId))
      ),
      Effect.map((roster) => (roster === null ? [] : channelsOf(roster)))
    ),
  });
});

interface ChannelCommand {
  readonly workspaceId: string;
  readonly channelId: string;
  /** The id of an earlier try whose answer was lost, sent again. */
  readonly commandId?: string;
}

/** Gives a channel the workspace's own name for it, or takes it back (null). */
export const renameChannel = domainRuntime.fn(
  (input: ChannelCommand & { readonly label: string | null }) =>
    SocialAccountsApi.Client.pipe(
      Effect.flatMap((accounts) =>
        sendOnce(
          (commandId) =>
            accounts.RenameAccount(
              {
                accountId: SocialAccountId.make(input.channelId),
                label: input.label,
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(channelsChanged(input.workspaceId)))
);

/** Turns a channel off: nothing goes out on it until it is turned back on. */
export const disableChannel = domainRuntime.fn((input: ChannelCommand) =>
  SocialAccountsApi.Client.pipe(
    Effect.flatMap((accounts) =>
      sendOnce(
        (commandId) =>
          accounts.DisableAccount(
            { accountId: SocialAccountId.make(input.channelId) },
            { ...inWorkspace(input.workspaceId), commandId }
          ),
        input.commandId
      )
    )
  ).pipe(Reactivity.mutation(channelsChanged(input.workspaceId)))
);

/** Turns a channel back on. */
export const enableChannel = domainRuntime.fn((input: ChannelCommand) =>
  SocialAccountsApi.Client.pipe(
    Effect.flatMap((accounts) =>
      sendOnce(
        (commandId) =>
          accounts.EnableAccount(
            { accountId: SocialAccountId.make(input.channelId) },
            { ...inWorkspace(input.workspaceId), commandId }
          ),
        input.commandId
      )
    )
  ).pipe(Reactivity.mutation(channelsChanged(input.workspaceId)))
);

/** Disconnects a channel: the workspace forgets it and its tokens. */
export const disconnectChannel = domainRuntime.fn((input: ChannelCommand) =>
  SocialAccountsApi.Client.pipe(
    Effect.flatMap((accounts) =>
      sendOnce(
        (commandId) =>
          accounts.DisconnectAccount(
            { accountId: SocialAccountId.make(input.channelId) },
            { ...inWorkspace(input.workspaceId), commandId }
          ),
        input.commandId
      )
    )
  ).pipe(Reactivity.mutation(channelsChanged(input.workspaceId)))
);
