import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { memberWith } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { PostId } from "peal-domain-shared/Post.id";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { CalendarDay, instantOf } from "peal-domain-shared/CalendarDay";
import { clickRangeOf, defaultClickRangeDays, maxClickRangeDays } from "./ClickRange.ts";
import { InvalidClickRange } from "./InvalidClickRange.rejection.ts";
import { LinkIndex, parseCursor, ListedLink } from "./LinkIndex.ts";
import { LinkLedger } from "./LinkLedger.projection.ts";

/** How many links a page of the list holds, unless `take` says otherwise, and at most. */
export const defaultPageSize = 50;
export const maxPageSize = 100;

/** `after` is no cursor this list gave. */
export class InvalidCursor extends Domain.Rejection(
  "InvalidCursor",
  {},
  { httpApiStatus: 400, description: "The cursor is not one this list gave. Start again from the first page." },
) {}

/** A workspace's short links, newest first, with their clicks over a range of UTC days. */
export class List extends Domain.Query(
  "List",
  {
    input: {
      socialAccountId: Schema.optionalKey(SocialAccountId),
      postId: Schema.optionalKey(PostId),
      from: Schema.optionalKey(CalendarDay),
      to: Schema.optionalKey(CalendarDay),
    },
    success: ListedLink,
    paged: true,
    waitsFor: [LinkLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidClickRange, InvalidCursor],
  },
  {
    description: `Lists the caller's workspace's short links, newest first, those of one post (postId) or one social account (socialAccountId), each with its clicks from \`from\` to \`to\` (UTC days, both included, at most ${maxClickRangeDays}; by default the ${defaultClickRangeDays} days that end today). Clicks from automated readers and prefetches are not counted, so the figure is approximate. Needs analytics:read.`,
  },
) {}

/** A member with analytics:read reads their own workspace's links, and no other's. */
export const ListLive = List.toLayer(
  Effect.gen(function* () {
    const index = yield* LinkIndex;
    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith("analytics:read");
      const range = yield* Effect.fromResult(
        clickRangeOf(
          {
            from: Option.map(Option.fromUndefinedOr(input.from), instantOf),
            to: Option.map(Option.fromUndefinedOr(input.to), instantOf),
          },
          yield* DateTime.now,
        ),
      );
      const after =
        page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* new InvalidCursor();
      return yield* index.list(
        actor.workspaceId,
        {
          socialAccountId: Option.fromUndefinedOr(input.socialAccountId),
          postId: Option.fromUndefinedOr(input.postId),
        },
        range,
        { after, take: page.take },
      );
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
