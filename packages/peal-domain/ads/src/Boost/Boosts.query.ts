import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { AdAccountId } from "../AdAccount/AdAccount.id.ts";
import { readAds } from "../Permissions.ts";
import { BoostIndex, BoostRow, parseCursor } from "./BoostIndex.ts";
import { BoostLedger } from "./BoostLedger.projection.ts";

/** `after` is no cursor this list gave. */
export class InvalidCursor extends Domain.Rejection(
  "InvalidCursor",
  {},
  {
    httpApiStatus: 400,
    description: "The cursor is not one this list gave. Start again from the first page.",
  },
) {}

/** The caller's workspace's boosts, newest first. */
export class Boosts extends Domain.Query(
  "Boosts",
  {
    input: { adAccountId: Schema.optionalKey(AdAccountId), postId: Schema.optionalKey(PostId) },
    success: BoostRow,
    paged: true,
    waitsFor: [BoostLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidCursor],
  },
  {
    description:
      "Lists the caller's workspace's boosts, newest first, or one ad account's, or one post's: each one's post, status, what it commits and its run. Needs ads:read.",
  },
) {}

/** A member with ads:read reads their own workspace's boosts, and no other's. */
export const BoostsLive = Boosts.toLayer(
  Effect.gen(function* () {
    const index = yield* BoostIndex;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readAds);
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* InvalidCursor.make();
      return yield* index.page(
        actor.workspaceId,
        Option.fromUndefinedOr(input.adAccountId),
        { after, take: page.take },
        Option.fromUndefinedOr(input.postId),
      );
    });
  }),
  { take: { default: 30, max: 100 } },
);
