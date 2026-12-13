import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { NotSignedIn } from "peal-domain-shared/NotSignedIn.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { NotYours } from "../NotYours.rejection.ts";
import { owner } from "../Owner.ts";
import { NoticeIndex } from "./NoticeIndex.ts";
import { NoticeLedger } from "./NoticeLedger.projection.ts";
import { ReadLedger } from "./ReadLedger.projection.ts";

/** How many of one's own notices are unread. */
export class Unread extends Domain.Query(
  "Unread",
  {
    input: { userId: UserId },
    success: Schema.Struct({ count: Schema.Int }),
    waitsFor: [NoticeLedger, ReadLedger],
    middleware: [Session],
    rejects: [NotSignedIn, PersonRequired, NotYours],
  },
  { description: "Counts your unread notices across your workspaces." },
) {}

export const UnreadLive = Unread.toLayer(
  Effect.gen(function* () {
    const index = yield* NoticeIndex;

    return Effect.fn(function* (input) {
      yield* owner(input.userId, false);

      return { count: yield* index.unread(input.userId) };
    });
  }),
);
