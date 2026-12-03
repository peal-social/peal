import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { readSocialAccounts } from "../Permissions.ts";
import { Login, Platform } from "../Platform.ts";
import { Details } from "./Details.view.ts";
import { Label } from "./Profile.ts";
import { Status } from "./Standing.ts";

/** One account on its workspace's list. */
export const Entry = Schema.Struct({
  platform: Platform,
  login: Schema.NullOr(Login),
  handle: Schema.String,
  displayName: Schema.NullOr(Schema.String),
  avatarUrl: Schema.NullOr(Schema.String),
  label: Schema.NullOr(Label),
  status: Status,
  /** Set while the platform refused its token, kept beside `status`, which shows `disabled` first. */
  reconnectNeeded: Schema.Boolean,
  /** When its token runs out, where the platform says; null for one that lasts until revoked. */
  tokenExpiresAt: Schema.NullOr(Schema.DateTimeUtc),
  /** Whether Peal renews the token before then: only a token that does not must be connected again by `tokenExpiresAt`. */
  tokenRenews: Schema.Boolean,
  /** When it was first let in; null while it waits for its place. */
  connectedAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type Entry = typeof Entry.Type;

type Entries = Readonly<Record<SocialAccountId, Entry>>;

const without = (entries: Entries, id: SocialAccountId): Entries => {
  const { [id]: _gone, ...rest } = entries;
  return rest;
};

/**
 * A workspace's accounts, by id: each with its platform, what the platform
 * shows of it, its name and where it stands. Built from each account's
 * `Details`, so an account appears when a sign-in reaches it and goes when
 * it is refused or disconnected. A workspace holds hundreds of accounts at
 * most, so one view per workspace serves the whole list. Needs
 * social-accounts:read in that workspace.
 */
export class Roster extends Domain.View(
  "Roster",
  {
    from: [Details],
    key: WorkspaceId,
    middleware: [Session],
    rejects: [MissingPermission],
    keyOf: {
      Details: ({ state }) =>
        state === null || state._tag === "Unknown" ? undefined : state.workspaceId,
    },
    state: Schema.Struct({ accounts: Schema.Record(SocialAccountId, Entry) }),
    initial: { accounts: {} },
    evolve: {
      Details: (v, _, { source, state }) =>
        state?._tag === "Present"
          ? {
              accounts: {
                ...v.accounts,
                [source.id]: {
                  platform: state.platform,
                  login: state.login,
                  handle: state.handle,
                  displayName: state.displayName,
                  avatarUrl: state.avatarUrl,
                  label: state.label,
                  status: state.status,
                  reconnectNeeded: state.reconnectNeeded,
                  tokenExpiresAt: state.tokenExpiresAt,
                  tokenRenews: state.tokenRenews,
                  connectedAt: state.connectedAt,
                },
              },
            }
          : { accounts: without(v.accounts, source.id) },
    },
  },
  {
    description:
      "The workspace's accounts by id, each with its platform, handle, display name, picture, the name the workspace gave it, where it stands, whether it must be connected again, when its token runs out and when it was connected. Needs social-accounts:read.",
  },
) {}

/** A member of that workspace with social-accounts:read. */
export const RosterLive = Roster.toLayer(
  Effect.succeed(
    Effect.fn(function* (request) {
      yield* memberWith(readSocialAccounts, request.key);
    }),
  ),
);
