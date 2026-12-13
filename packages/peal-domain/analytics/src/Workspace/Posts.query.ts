import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { readAnalytics } from "../Permissions.ts";
import { PostLedger } from "../Post/PostLedger.projection.ts";
import { checkRange, InvalidRange, maxRangeDays } from "../Range.ts";
import { Cursor, maxPage, PostPage, Snapshots } from "../Snapshots.ts";

/**
 * The posts a workspace published over a range, each with its latest
 * metrics, a page at a time: what a report lists, and an export writes a
 * line each.
 */
export class Posts extends Domain.Query(
  "Posts",
  {
    input: {
      from: CalendarDay,
      to: CalendarDay,
      /** One social account's posts only; every one's when left out. */
      socialAccountId: SocialAccountId.pipe(Schema.NullOr, Schema.optional),
      /** The cursor the last page gave, to read the next. */
      after: Cursor.pipe(Schema.NullOr, Schema.optional),
      /** How many posts a page holds, 500 at most. */
      take: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxPage }))),
    },
    success: PostPage,
    waitsFor: [PostLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidRange],
  },
  {
    description: `The posts the caller's workspace published from \`from\` to \`to\` (UTC days, both included, at most ${maxRangeDays}), oldest first, each with where it lives, why it is no longer refreshed if it is not, and its latest metrics; a page of \`take\` (500 at most), and the cursor of the next, null at the end. A count the platform does not give is null, never zero. Needs analytics:read.`,
  },
) {}

/** A member with analytics:read lists their own workspace's posts, and no other's. */
export const PostsLive = Posts.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return Effect.fn(function* (input) {
      const actor = yield* memberWith(readAnalytics);
      const range = { from: input.from, to: input.to };
      const invalid = checkRange(range);
      if (invalid !== undefined) return yield* invalid;
      return yield* snapshots.published(
        actor.workspaceId,
        { socialAccountId: input.socialAccountId ?? null, range },
        { after: input.after ?? null, take: input.take ?? maxPage },
      );
    });
  }),
);
