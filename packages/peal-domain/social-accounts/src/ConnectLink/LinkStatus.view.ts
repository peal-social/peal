import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { connectSocialAccounts } from "../Permissions.ts";
import { SocialPlatform } from "../Platform.ts";
import { ConnectLink } from "./ConnectLink.aggregate.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";

const Known = Schema.TaggedStruct("Known", {
  workspaceId: WorkspaceId,
  status: Schema.Literals(["pending", "completed", "revoked", "expired"]),
  platforms: Schema.Array(SocialPlatform),
  connectedPlatforms: Schema.Array(SocialPlatform),
  accountIds: Schema.Array(SocialAccountId),
  accountId: Schema.NullOr(SocialAccountId),
  expiresAt: Schema.DateTimeUtc,
  starts: Schema.Int,
  returnUrl: Schema.NullOr(Schema.String),
});
type Known = typeof Known.Type;

export const LinkStatusState = Schema.Union([Schema.TaggedStruct("Unknown", {}), Known]);
export type LinkStatusState = typeof LinkStatusState.Type;

const whileKnown = (v: LinkStatusState, f: (known: Known) => Known): LinkStatusState =>
  v._tag === "Known" ? f(v) : v;

/**
 * A connect link as its workspace's members, and its partner with a key,
 * read it: where it stands, what it waits on, what it connected and how
 * many sign-ins it started. Never its token. Needs social-accounts:connect in the
 * link's workspace.
 */
export class LinkStatus extends Domain.View(
  "LinkStatus",
  {
    from: [ConnectLink],
    key: ConnectLink,
    middleware: [Session],
    rejects: [LinkNotFound, MissingPermission],
    state: LinkStatusState,
    initial: { _tag: "Unknown" },
    evolve: {
      LinkCreated: (_, e) => ({
        _tag: "Known" as const,
        workspaceId: e.workspaceId,
        status: "pending" as const,
        platforms: e.platforms,
        connectedPlatforms: [],
        accountIds: [],
        accountId: e.accountId,
        expiresAt: e.expiresAt,
        starts: 0,
        returnUrl: e.returnUrl,
      }),
      LinkStarted: (v, e) => whileKnown(v, (k) => ({ ...k, starts: e.starts })),
      LinkProgressed: (v, e) =>
        whileKnown(v, (k) => ({
          ...k,
          connectedPlatforms: k.connectedPlatforms.includes(e.platform)
            ? k.connectedPlatforms
            : [...k.connectedPlatforms, e.platform],
          accountIds: [...k.accountIds, ...e.accountIds.filter((id) => !k.accountIds.includes(id))],
        })),
      LinkCompleted: (v) => whileKnown(v, (k) => ({ ...k, status: "completed" as const })),
      LinkRevoked: (v) => whileKnown(v, (k) => ({ ...k, status: "revoked" as const })),
      LinkExpired: (v) => whileKnown(v, (k) => ({ ...k, status: "expired" as const })),
    },
  },
  {
    description:
      "A connect link: pending, completed, revoked or expired, the platforms it waits on and those done, the accounts it connected, when it runs out and how many sign-ins it started. Needs social-accounts:connect.",
  },
) {}

/** A member of the link's workspace with social-accounts:connect; to anyone else it is not found. */
export const LinkStatusLive = LinkStatus.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, link) {
      const actor = yield* CurrentActor;
      if (
        link?._tag !== "Known" ||
        actor._tag !== "Member" ||
        actor.workspaceId !== link.workspaceId
      ) {
        return yield* LinkNotFound.make({ linkId: request.key.id });
      }
      yield* memberWith(connectSocialAccounts, link.workspaceId);
    }),
  ),
);
