import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { isImpersonated } from "../Approval/Admission.ts";
import { RequestId } from "../Approval/Request.id.ts";
import { approvePosts } from "../Permissions.ts";
import { Access } from "./Access.ts";
import { ExpireLink, LinkExpired } from "./ExpireLink.command.ts";
import { LinkId } from "./Link.id.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";
import { LinkMade } from "./MakeLink.command.ts";
import { LinkRevoked, RevokeLink } from "./RevokeLink.command.ts";

/**
 * A visitor decided through the link, under the name they gave: the record
 * of who approved, or asked for changes, beside the post's own `PostApproved`
 * or `PostRejected`, which names the member who made the link. The name is
 * kept 24 months.
 */
export class DecidedThroughLink extends Domain.Event("DecidedThroughLink", {
  requestId: RequestId,
  decision: Schema.Literals(["approved", "changesRequested"]),
  name: Schema.String,
}) {}

export const LinkState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Open", {
    workspaceId: WorkspaceId,
    postId: PostId,
    access: Access,
    madeBy: UserId,
    expiresAt: Schema.DateTimeUtc,
  }),
  Schema.TaggedStruct("Closed", {
    workspaceId: WorkspaceId,
    postId: PostId,
    access: Access,
    madeBy: UserId,
    reason: Schema.Literals(["expired", "revoked"]),
  }),
]);
export type LinkState = typeof LinkState.Type;

/**
 * A link to one post for someone without a social account, by the digest of its
 * token: what it lets its holders do, who made it, and when it ends. It
 * ends when its time runs out (a deadline, `Expiry`) or a member revokes
 * it, and shows its post only while the post may still change or go out.
 */
export class Link extends Domain.Aggregate(
  "Link",
  {
    id: LinkId,
    state: LinkState,
    initial: { _tag: "Absent" },
    events: [LinkMade, DecidedThroughLink],
    commands: [RevokeLink, ExpireLink],
    keyOf: (command) => command.linkId,
    decide: {
      RevokeLink: Effect.fn(function* (s) {
        if (s._tag === "Absent") return yield* LinkNotFound.make();
        const actor = yield* memberWith(approvePosts, s.workspaceId);
        if (isImpersonated(actor.via))
          return yield* MissingPermission.make({ permission: approvePosts });

        return s._tag === "Open" ? [LinkRevoked.make()] : [];
      }),
      ExpireLink: (s, _, { now }) =>
        s._tag === "Open" && !DateTime.isLessThan(now, s.expiresAt) ? [LinkExpired.make()] : [],
    },
    evolve: {
      LinkMade: (_, e) => ({
        _tag: "Open" as const,
        workspaceId: e.workspaceId,
        postId: e.postId,
        access: e.access,
        madeBy: e.madeBy,
        expiresAt: e.expiresAt,
      }),
      LinkRevoked: (s) => (s._tag === "Open" ? { ...closed(s), reason: "revoked" as const } : s),
      LinkExpired: (s) => (s._tag === "Open" ? { ...closed(s), reason: "expired" as const } : s),
      DecidedThroughLink: (s) => s,
    },
  },
  {
    description:
      "A link to one post for someone without a social account, by its token's digest, and when it ends.",
  },
) {}

const closed = (s: Extract<LinkState, { readonly _tag: "Open" }>) => ({
  _tag: "Closed" as const,
  workspaceId: s.workspaceId,
  postId: s.postId,
  access: s.access,
  madeBy: s.madeBy,
});

/** Where a link stands at `now`: working, or ended and why. */
export const standingOf = (
  s: LinkState,
  now: DateTime.Utc,
): "absent" | "open" | "expired" | "revoked" =>
  s._tag === "Absent"
    ? "absent"
    : s._tag === "Closed"
      ? s.reason
      : DateTime.isLessThan(now, s.expiresAt)
        ? "open"
        : "expired";
