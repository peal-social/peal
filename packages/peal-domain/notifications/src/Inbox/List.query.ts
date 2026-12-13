import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { NotYours } from "../NotYours.rejection.ts";
import { owner } from "../Owner.ts";
import { NoticeIndex, parseCursor, Row } from "./NoticeIndex.ts";
import { NoticeLedger } from "./NoticeLedger.projection.ts";
import { ReadLedger } from "./ReadLedger.projection.ts";

/** `after` is no cursor this list gave. */
export class InvalidCursor extends Domain.Rejection(
  "InvalidCursor",
  {},
  {
    httpApiStatus: 400,
    description: "The cursor is not one this list gave. Start again from the first page.",
  },
) {}

/** One's own notices, across one's workspaces, newest first. */
export class List extends Domain.Query(
  "List",
  {
    input: { userId: UserId, unread: Schema.optionalKey(Schema.Boolean) },
    success: Row,
    paged: true,
    waitsFor: [NoticeLedger, ReadLedger],
    middleware: [Session],
    rejects: [NotSignedIn, PersonRequired, NotYours, InvalidCursor],
  },
  {
    description:
      "Lists your notices across your workspaces, newest first: what happened, as ids, counts and reasons, in which workspace, when, and whether you read it. A notice someone dealt with reads as read. `unread` keeps the unread ones.",
  },
) {}

export const ListLive = List.toLayer(
  Effect.gen(function* () {
    const index = yield* NoticeIndex;

    return Effect.fn(function* (input, page) {
      yield* owner(input.userId, false);
      const after = page.after === undefined ? undefined : parseCursor(page.after);
      if (page.after !== undefined && after === undefined) return yield* InvalidCursor.make();
      return yield* index.page(input.userId, input.unread ?? false, { after, take: page.take });
    });
  }),
  { take: { default: 30, max: 100 } },
);
