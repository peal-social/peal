import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { readMedia } from "../Grants.ts";
import { AssetIndex, AssetRow, Listed, parseCursor } from "./AssetIndex.ts";
import { AssetLedger } from "./AssetLedger.projection.ts";
import { Kind } from "./Format.ts";

/** How many files a page holds, unless `take` says otherwise, and at most. */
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

/** The caller's workspace's files, newest first. */
export class List extends Domain.Query(
  "List",
  {
    input: {
      /** Only the files of one status. */
      status: Schema.optionalKey(Listed),
      /** Only the files of one kind. */
      kind: Schema.optionalKey(Kind),
      /** Only the files whose name holds these words, letter case aside. */
      name: Schema.optionalKey(Schema.String.check(Schema.isBetweenLength(1, 200))),
    },
    success: AssetRow,
    paged: true,
    waitsFor: [AssetLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidCursor],
  },
  {
    description:
      "Lists the caller's workspace's files, newest first: each file's id, content type, size, status (`pending`, `uploaded`, `ready`, `rejected`), whether AI made it and when it was declared, of one status, one kind, or whose name holds `name`. A file that expired or was deleted is not listed. Needs media:read.",
  },
) {}

/** A member with media:read reads their own workspace's files, and no other's. */
export const ListLive = List.toLayer(
  Effect.gen(function* () {
    const index = yield* AssetIndex;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readMedia);
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* InvalidCursor.make();
      const search = {
        ...(input.kind === undefined ? {} : { kind: input.kind }),
        ...(input.name === undefined || input.name.trim() === ""
          ? {}
          : { name: input.name.trim() }),
      };
      return yield* index.page(
        actor.workspaceId,
        Option.fromUndefinedOr(input.status),
        { after, take: page.take },
        search,
      );
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
