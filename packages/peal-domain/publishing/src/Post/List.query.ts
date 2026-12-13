import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { readPosts } from "../Permissions.ts";
import { QueueId } from "../Queue/Slot.id.ts";
import { TagId } from "../Tag/Tag.id.ts";
import { Listed, PostIndex, PostRow, parseCursor, Result, Sort } from "./PostIndex.ts";
import { PostLedger } from "./PostLedger.projection.ts";

/** How many posts a page holds, unless `take` says otherwise, and at most. */
export const defaultPageSize = 30;
export const maxPageSize = 100;

/** The most ids one filter names. */
export const maxFilterIds = 50;

/** `after` is no cursor this list gave, in this order. */
export class InvalidCursor extends Domain.Rejection(
  "InvalidCursor",
  {},
  {
    httpApiStatus: 400,
    description:
      "The cursor is not one this list gave, in this order. Start again from the first page.",
  },
) {}

/** The caller's workspace's posts, newest written first unless `sort` says otherwise, filtered as asked. */
export class List extends Domain.Query(
  "List",
  {
    input: {
      /** Only the posts of one status. */
      status: Schema.optionalKey(Listed),
      /** Only the posts whose status is one of these (empty matches none). */
      statuses: Schema.optionalKey(Schema.Array(Listed).check(Schema.isMaxLength(maxFilterIds))),
      /** Only the finished posts that ended so. */
      result: Schema.optionalKey(Result),
      /** Only the posts that go or went to one of these social accounts (one taken off a post no longer counts). */
      socialAccountIds: Schema.optionalKey(
        Schema.Array(SocialAccountId).check(Schema.isMaxLength(maxFilterIds)),
      ),
      /** Only the posts filed under one of these tags. */
      tagIds: Schema.optionalKey(Schema.Array(TagId).check(Schema.isMaxLength(maxFilterIds))),
      /** Only the posts one of these queues gave their time. */
      queueIds: Schema.optionalKey(Schema.Array(QueueId).check(Schema.isMaxLength(maxFilterIds))),
      /** Only the posts whose time is from this instant, included. */
      from: Schema.optionalKey(Schema.DateTimeUtc),
      /** Only the posts whose time is before this instant, excluded. */
      before: Schema.optionalKey(Schema.DateTimeUtc),
      /** The order: by when each was written or by its time, newest or oldest first; `createdDesc` unless given. */
      sort: Schema.optionalKey(Sort),
    },
    success: PostRow,
    paged: true,
    waitsFor: [PostLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidCursor],
  },
  {
    description:
      "Lists the caller's workspace's posts, newest written first unless `sort` says otherwise: each post's id, its status (`draft`, `pendingApproval`, `scheduled`, `publishing`, `finished`, `cancelled`), how a finished one ended, when it goes or went out, its social accounts, its tags, the queue that gave it its time, and its first line (the first line of its first part that shows something, at most 120 UTF-16 units; null for a post with only files, or for an older post until its first line is filled). Filters by status, result, social accounts, tags and queues (a list matches a post that has one of its ids) and by a range of the post's time (`from` included, `before` excluded); a range, or an order by time, leaves out the posts with no time. A cursor is good in the order it was given in only. A deleted post is not listed; read a post's content and targets with its details. Needs post:read.",
  },
) {}

/** A member with post:read reads their own workspace's posts, and no other's. */
export const ListLive = List.toLayer(
  Effect.gen(function* () {
    const index = yield* PostIndex;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readPosts);
      const sort = input.sort ?? "createdDesc";
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && (Option.isNone(after) || after.value.sort !== sort))
        return yield* InvalidCursor.make();
      return yield* index.page(actor.workspaceId, { ...input, sort }, { after, take: page.take });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
