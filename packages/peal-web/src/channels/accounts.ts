import { DateTime } from "effect";
import type { Status } from "peal-domain-social-accounts/Account/Standing";
import type { Login, Platform } from "peal-domain-social-accounts/Platform";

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
