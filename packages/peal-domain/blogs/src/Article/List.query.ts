import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { readArticles } from "../Permissions.ts";
import { ArticleIndex, ArticleRow, Listed, parseCursor } from "./ArticleIndex.ts";
import { ArticleLedger } from "./ArticleLedger.projection.ts";

/** How many articles a page holds, unless `take` says otherwise, and at most. */
export const defaultPageSize = 30;
export const maxPageSize = 100;

/** `after` is no cursor this list gave. */
export class InvalidCursor extends Domain.Rejection(
  "InvalidCursor",
  {},
  {
    httpApiStatus: 400,
    description: "The cursor is not one this list gave. Start again from the first page.",
  },
) {}

/** The caller's workspace's articles, newest first. */
export class List extends Domain.Query(
  "List",
  {
    input: {
      /** Only the articles of one status. */
      status: Schema.optionalKey(Listed),
      /** Only the articles of one website: a blog's own list. */
      socialAccountId: Schema.optionalKey(SocialAccountId),
    },
    success: ArticleRow,
    paged: true,
    waitsFor: [ArticleLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidCursor],
  },
  {
    description:
      "Lists the caller's workspace's articles, newest first, of one website or all: each article's id, its website, its title, its status (`draft`, `scheduled`, `publishing`, `published`, `failed`, `unconfirmed`), whether it was unpublished, and when it goes or went out. A deleted article is not listed; read its body with its details. Needs post:read.",
  },
) {}

/** A member with post:read reads their own workspace's articles, and no other's. */
export const ListLive = List.toLayer(
  Effect.gen(function* () {
    const index = yield* ArticleIndex;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readArticles);
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* InvalidCursor.make();
      return yield* index.page(
        actor.workspaceId,
        {
          status: Option.fromUndefinedOr(input.status),
          socialAccountId: Option.fromUndefinedOr(input.socialAccountId),
        },
        { after, take: page.take },
      );
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
