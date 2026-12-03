import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Link } from "../Link/Link.aggregate.ts";
import { LinkNotFound } from "../Link/LinkNotFound.rejection.ts";
import { Part } from "../Link/Part.ts";
import { ClickDay } from "./ClickDay.aggregate.ts";
import { splitClickDayId } from "./ClickDay.id.ts";

/**
 * One short link as its workspace reads it: what it is and its clicks by
 * UTC day, as long as they are kept.
 */
export class Clicks extends Domain.View(
  "Clicks",
  {
    from: [Link, ClickDay],
    key: Link,
    keyOf: { ClickDay: ({ source }) => Link.ref(splitClickDayId(source.id).code) },
    middleware: [Session],
    rejects: [MissingPermission, LinkNotFound],
    state: Schema.Struct({
      workspaceId: Schema.NullOr(WorkspaceId),
      socialAccountId: Schema.NullOr(SocialAccountId),
      postId: Schema.NullOr(PostId),
      targetId: Schema.NullOr(PostTargetId),
      part: Schema.NullOr(Part),
      destination: Schema.NullOr(Schema.String),
      createdAt: Schema.NullOr(Schema.DateTimeUtc),
      disabled: Schema.Boolean,
      /** Clicks by UTC day (`YYYY-MM-DD`). */
      days: Schema.Record(Schema.String, Schema.Int),
    }),
    initial: {
      workspaceId: null,
      socialAccountId: null,
      postId: null,
      targetId: null,
      part: null,
      destination: null,
      createdAt: null,
      disabled: false,
      days: {},
    },
    evolve: {
      LinkCreated: (v, e, { at }) => ({
        ...v,
        workspaceId: e.workspaceId,
        socialAccountId: e.socialAccountId,
        postId: e.postId,
        targetId: e.targetId,
        part: e.part,
        destination: e.destination,
        createdAt: at,
      }),
      LinkDisabled: (v) => ({ ...v, disabled: true }),
      LinkEnabled: (v) => ({ ...v, disabled: false }),
      LinkClicked: (v, e, { source }) => ({
        ...v,
        days: { ...v.days, [splitClickDayId(source.id).day]: e.dayClicks },
      }),
    },
  },
  {
    description:
      "One short link, where it leads and whether staff turned it off, with its clicks by UTC day. Needs analytics:read in the link's workspace.",
  },
) {}

/** A member of the link's workspace with analytics:read; any other link reads as not found. */
export const ClicksLive = Clicks.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, clicks) {
      const actor = yield* memberWith("analytics:read");
      if (clicks === null || clicks.workspaceId !== actor.workspaceId) {
        return yield* LinkNotFound.make({ code: request.key.id });
      }
    }),
  ),
);
