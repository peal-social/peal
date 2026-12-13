import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { memberWith } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { connectSocialAccounts } from "../Permissions.ts";
import { Login, SocialPlatform } from "../Platform.ts";
import { ConnectLinkId } from "./ConnectLink.id.ts";
import { ContinueLink, LinkContinued } from "./ContinueLink.command.ts";
import { LinkCreated, Locale } from "./CreateLink.command.ts";
import { ExpireLink, LinkExpired } from "./ExpireLink.command.ts";
import { ForgetLink, LinkForgotten } from "./ForgetLink.command.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";
import { LinkUnusable } from "./LinkUnusable.rejection.ts";
import {
  LinkCompleted,
  LinkProgressed,
  RecordLinkConnection,
} from "./RecordLinkConnection.command.ts";
import { LinkRevoked, RevokeLink } from "./RevokeLink.command.ts";
import { maxStarts } from "./Rules.ts";
import { LinkStarted, StartLink } from "./StartLink.command.ts";

const made = {
  workspaceId: WorkspaceId,
  platforms: Schema.Array(SocialPlatform),
  accountId: Schema.NullOr(SocialAccountId),
  login: Schema.NullOr(Login),
  expiresAt: Schema.DateTimeUtc,
  returnUrl: Schema.NullOr(Schema.String),
  locale: Schema.NullOr(Locale),
  createdBy: UserId,
  starts: Schema.Int,
  // The digest of the nonce in the cookie of the browser that last started a sign-in, and where.
  browser: Schema.NullOr(Schema.String),
  startedPlatform: Schema.NullOr(SocialPlatform),
  connectedPlatforms: Schema.Array(SocialPlatform),
  connectedAccounts: Schema.Array(SocialAccountId),
  // The sign-ins that came back from their platform while the link was open: what they connect is
  // recorded. A state kept before it was read has none.
  continuing: Schema.Array(
    Schema.Struct({ browser: Schema.String, platform: SocialPlatform }),
  ).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
};

const Pending = Schema.TaggedStruct("Pending", made);
type Pending = typeof Pending.Type;

export const ConnectLinkState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Pending,
  Schema.TaggedStruct("Over", {
    ...made,
    how: Schema.Literals(["completed", "revoked", "expired"]),
    forgotten: Schema.Boolean,
  }),
]);
export type ConnectLinkState = typeof ConnectLinkState.Type;

/** The platforms a link still waits on, in its order. */
export const waitingOf = (link: {
  readonly platforms: ReadonlyArray<string>;
  readonly connectedPlatforms: ReadonlyArray<string>;
}) => link.platforms.filter((platform) => !link.connectedPlatforms.includes(platform));

/** The link, while it can still connect something at `now`. */
const usableAt = (s: ConnectLinkState, now: DateTime.Utc): Pending | LinkUnusable => {
  if (s._tag === "Over") return LinkUnusable.make({ reason: s.how });
  if (s._tag === "Absent" || !DateTime.isLessThan(now, s.expiresAt)) {
    return LinkUnusable.make({ reason: "expired" });
  }
  return s;
};

const over = (s: ConnectLinkState, how: "completed" | "revoked" | "expired"): ConnectLinkState =>
  s._tag === "Pending" ? { ...s, _tag: "Over" as const, how, browser: null, forgotten: false } : s;

/** Whether `browser`'s sign-in at `platform` went on while the link was open (`ContinueLink`). */
const wentOn = (
  s: ConnectLinkState,
  browser: string,
  platform: string,
): s is Exclude<ConnectLinkState, { _tag: "Absent" }> =>
  s._tag !== "Absent" &&
  s.continuing.some((step) => step.browser === browser && step.platform === platform);

/** The accounts of `ids` not among `known`, in order. */
const newOnly = (known: ReadonlyArray<SocialAccountId>, ids: ReadonlyArray<SocialAccountId>) =>
  ids.filter((id) => !known.includes(id));

/**
 * A connect link: whoever holds its address connects an account of each
 * platform it names, in order, to its workspace, without a Peal account;
 * or connects one account again. Keyed by the digest of its token. It
 * works once a platform, 20 starts at most, until it runs out; only the
 * browser that started a sign-in goes on with it once the platform
 * answered (`ContinueLink`), and what a sign-in connected once it went on
 * is recorded, even on a link taken back or run out meanwhile, or started
 * again by another browser. It is kept 30 days once
 * over, for its maker to read, then removed (`LinkLifetime`).
 */
export class ConnectLink extends Domain.Aggregate(
  "ConnectLink",
  {
    id: ConnectLinkId,
    state: ConnectLinkState,
    initial: { _tag: "Absent" },
    events: [LinkCreated],
    commands: [StartLink, ContinueLink, RecordLinkConnection, RevokeLink, ExpireLink, ForgetLink],
    keyOf: (command) => command.linkId,
    decide: {
      StartLink: (s, cmd, { now }) => {
        const link = usableAt(s, now);
        if (link._tag === "LinkUnusable") return link;
        if (!waitingOf(link).includes(cmd.platform))
          return LinkUnusable.make({ reason: "notOffered" });
        if (link.starts >= maxStarts) return LinkUnusable.make({ reason: "exhausted" });
        return [
          LinkStarted.make({
            platform: cmd.platform,
            browser: cmd.browser,
            starts: link.starts + 1,
          }),
        ];
      },
      ContinueLink: (s, cmd, { now }) => {
        const link = usableAt(s, now);
        if (link._tag === "LinkUnusable") return link;
        if (link.browser !== cmd.browser || link.startedPlatform !== cmd.platform) {
          return LinkUnusable.make({ reason: "browser" });
        }
        return wentOn(link, cmd.browser, cmd.platform)
          ? []
          : [LinkContinued.make({ platform: cmd.platform, browser: cmd.browser })];
      },
      RecordLinkConnection: (s, cmd, { now }) => {
        // A sign-in that went on while the link was open: what it connected is the link's, whatever happened since.
        if (wentOn(s, cmd.browser, cmd.platform)) {
          const added = newOnly(s.connectedAccounts, cmd.accountIds);
          const [first, ...rest] = added;
          if (first === undefined) return [];
          const progressed = LinkProgressed.make({
            platform: cmd.platform,
            accountIds: [first, ...rest],
          });
          if (s._tag === "Over") return [progressed];
          const done =
            waitingOf({ ...s, connectedPlatforms: [...s.connectedPlatforms, cmd.platform] })
              .length === 0;
          return done
            ? [
                progressed,
                LinkCompleted.make({
                  workspaceId: s.workspaceId,
                  accountIds: [...s.connectedAccounts, ...added],
                }),
              ]
            : [progressed];
        }
        const link = usableAt(s, now);
        if (link._tag === "LinkUnusable") return link;
        if (link.browser !== cmd.browser || link.startedPlatform !== cmd.platform) {
          return LinkUnusable.make({ reason: "browser" });
        }
        const connectedAccounts = [
          ...link.connectedAccounts,
          ...cmd.accountIds.filter((id) => !link.connectedAccounts.includes(id)),
        ];
        const done =
          waitingOf({ ...link, connectedPlatforms: [...link.connectedPlatforms, cmd.platform] })
            .length === 0;
        return done
          ? [
              LinkProgressed.make({ platform: cmd.platform, accountIds: cmd.accountIds }),
              LinkCompleted.make({ workspaceId: link.workspaceId, accountIds: connectedAccounts }),
            ]
          : [LinkProgressed.make({ platform: cmd.platform, accountIds: cmd.accountIds })];
      },
      RevokeLink: Effect.fn(function* (s, cmd) {
        const actor = yield* CurrentActor;
        if (s._tag === "Absent" || actor._tag !== "Member" || actor.workspaceId !== s.workspaceId) {
          return yield* LinkNotFound.make({ linkId: cmd.linkId });
        }
        yield* memberWith(connectSocialAccounts, s.workspaceId);

        return s._tag === "Pending" ? [LinkRevoked.make({ workspaceId: s.workspaceId })] : [];
      }),
      ExpireLink: (s) =>
        s._tag === "Pending" ? [LinkExpired.make({ workspaceId: s.workspaceId })] : [],
      ForgetLink: (s) => (s._tag === "Over" && !s.forgotten ? [LinkForgotten.make()] : []),
    },
    evolve: {
      LinkCreated: (_, e) => ({
        _tag: "Pending" as const,
        workspaceId: e.workspaceId,
        platforms: e.platforms,
        accountId: e.accountId,
        login: e.login,
        expiresAt: e.expiresAt,
        returnUrl: e.returnUrl,
        locale: e.locale,
        createdBy: e.createdBy,
        starts: 0,
        browser: null,
        startedPlatform: null,
        connectedPlatforms: [],
        connectedAccounts: [],
        continuing: [],
      }),
      LinkStarted: (s, e) =>
        s._tag === "Pending"
          ? { ...s, starts: e.starts, browser: e.browser, startedPlatform: e.platform }
          : s,
      LinkContinued: (s, e) =>
        s._tag === "Pending"
          ? { ...s, continuing: [...s.continuing, { browser: e.browser, platform: e.platform }] }
          : s,
      LinkProgressed: (s, e) => {
        if (s._tag === "Pending") {
          return {
            ...s,
            // A sign-in started since at another platform keeps its browser.
            ...(s.startedPlatform === e.platform ? { browser: null, startedPlatform: null } : {}),
            connectedPlatforms: s.connectedPlatforms.includes(e.platform)
              ? s.connectedPlatforms
              : [...s.connectedPlatforms, e.platform],
            connectedAccounts: [
              ...s.connectedAccounts,
              ...newOnly(s.connectedAccounts, e.accountIds),
            ],
          };
        }
        if (s._tag === "Over") {
          return {
            ...s,
            connectedAccounts: [
              ...s.connectedAccounts,
              ...newOnly(s.connectedAccounts, e.accountIds),
            ],
          };
        }
        return s;
      },
      LinkCompleted: (s) => over(s, "completed"),
      LinkRevoked: (s) => over(s, "revoked"),
      LinkExpired: (s) => over(s, "expired"),
      LinkForgotten: (s) => (s._tag === "Over" ? { ...s, forgotten: true } : s),
    },
    reply: {
      StartLink: (s) => ({ starts: s._tag === "Absent" ? 0 : s.starts }),
    },
    invariants: {
      /** A link never starts more sign-ins than it may. */
      AtMostTwentyStarts: (s) => s._tag === "Absent" || s.starts <= maxStarts,
    },
    transitions: {
      /** A link over never waits again. */
      OverStaysOver: ({ before, after }) => before._tag !== "Over" || after._tag === "Over",
    },
  },
  {
    description:
      "A connect link: whoever holds its address connects accounts to its workspace without a Peal account.",
  },
) {}
