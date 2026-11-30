import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readPosts } from "../Permissions.ts";
import { Listed, PostIndex, PostRow, parseCursor } from "./PostIndex.ts";
import { PostLedger } from "./PostLedger.projection.ts";

/** How many posts a page holds, unless `take` says otherwise, and at most. */
export const defaultPageSize = 30;
export const maxPageSize = 100;

/** `after` is no cursor this list gave. */
export class InvalidCursor extends Domain.Rejection(
  "InvalidCursor",
  {},
  { httpApiStatus: 400, description: "The cursor is not one this list gave. Start again from the first page." },
) {}

/** The caller's workspace's posts, newest first. */
export class List extends Domain.Query(
  "List",
  {
    input: {
      /** Only the posts of one status. */
      status: Schema.optionalKey(Listed),
    },
    success: PostRow,
    paged: true,
    waitsFor: [PostLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidCursor],
  },
  {
    description:
      "Lists the caller's workspace's posts, newest first: each post's id, its status (`draft`, `pendingApproval`, `scheduled`, `publishing`, `finished`, `cancelled`), how a finished one ended, and when it goes or went out. A deleted post is not listed; read a post's content and targets with its details. Needs post:read.",
  },
) {}

/** A member with post:read reads their own workspace's posts, and no other's. */
export const ListLive = List.toLayer(
  Effect.gen(function* () {
    const index = yield* PostIndex;
    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readPosts);
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* new InvalidCursor();
      return yield* index.page(actor.workspaceId, Option.fromUndefinedOr(input.status), { after, take: page.take });
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
