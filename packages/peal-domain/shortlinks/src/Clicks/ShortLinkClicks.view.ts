import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { Part } from "../ShortLink/Part.ts";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { ShortLink } from "../ShortLink/ShortLink.aggregate.ts";
import { ShortLinkNotFound } from "../ShortLink/ShortLinkNotFound.rejection.ts";
import { LinkDay } from "./LinkDay.aggregate.ts";
import { linkDayOf } from "./LinkDay.id.ts";

/**
 * One short link as its workspace reads it: what it is and its counted
 * visits by UTC day, as long as they are kept.
 */
export class ShortLinkClicks extends Domain.View(
  "ShortLinkClicks",
  {
    from: [ShortLink, LinkDay],
    key: ShortLink,
    keyOf: { LinkDay: ({ source }) => ShortLink.ref(linkDayOf(source.id).code) },
    middleware: [Session],
    rejects: [MissingPermission, ShortLinkNotFound],
    state: Schema.Struct({
      workspaceId: Schema.NullOr(WorkspaceId),
      channelId: Schema.NullOr(ChannelId),
      postId: Schema.NullOr(PostId),
      targetId: Schema.NullOr(PostTargetId),
      part: Schema.NullOr(Part),
      destination: Schema.NullOr(Schema.String),
      issuedAt: Schema.NullOr(Schema.DateTimeUtc),
      disabled: Schema.Boolean,
      /** Counted visits by UTC day (`YYYY-MM-DD`). */
      days: Schema.Record(Schema.String, Schema.Int),
    }),
    initial: {
      workspaceId: null,
      channelId: null,
      postId: null,
      targetId: null,
      part: null,
      destination: null,
      issuedAt: null,
      disabled: false,
      days: {},
    },
    evolve: {
      ShortLinkIssued: (v, e, { at }) => ({
        ...v,
        workspaceId: e.workspaceId,
        channelId: e.channelId,
        postId: e.postId,
        targetId: e.targetId,
        part: e.part,
        destination: e.destination,
        issuedAt: at,
      }),
      ShortLinkDisabled: (v) => ({ ...v, disabled: true }),
      ShortLinkEnabled: (v) => ({ ...v, disabled: false }),
      VisitCounted: (v, e, { source }) => ({
        ...v,
        days: { ...v.days, [linkDayOf(source.id).day]: e.clicksAfter },
      }),
    },
  },
  {
    description:
      "One short link, where it leads and whether staff turned it off, with its counted visits by UTC day. Needs analytics:read in the link's workspace.",
  },
) {}

/** A member of the link's workspace with analytics:read; any other link reads as not found. */
export const ShortLinkClicksLive = ShortLinkClicks.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, clicks) {
      const actor = yield* memberWith("analytics:read");
      if (clicks === null || clicks.workspaceId !== actor.workspaceId) {
        return yield* new ShortLinkNotFound({ code: request.key.id });
      }
    }),
  ),
);
