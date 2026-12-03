import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MovePost } from "../Post/MovePost.command.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { Snapshots } from "../Snapshots.ts";
import { DropSocialAccount } from "./DropSocialAccount.rewrite.ts";
import { SocialAccountHandedOver, HandOverSocialAccount } from "./HandOverSocialAccount.command.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";
import { SocialAccountTracked } from "./TrackSocialAccount.command.ts";

/**
 * When a social account comes back as a new one within the week, the old one
 * hands over to it: each of its posts moves to the new social account (and those
 * stopped while it was gone are tracked again while their window is open),
 * its days and counters become the new one's in the store, and the old
 * social account goes. The old social account decides whether it still can: one
 * forgotten meanwhile records nothing, and the new one starts afresh.
 * Every command takes its id from the social accounts, so a redelivery moves
 * nothing twice.
 */
export class Return extends Domain.Policy(
  "Return",
  { from: SocialAccount, on: [SocialAccountTracked, SocialAccountHandedOver] },
  {
    description:
      "Hands a social account that left, and its posts, to the social account it came back as.",
  },
) {}

export const ReturnLive = Return.toLayer(
  Effect.gen(function* () {
    const socialAccounts = yield* SocialAccount;
    const posts = yield* Post;
    const snapshots = yield* Snapshots;
    return Effect.fn(function* ({ source, event }) {
      if (event._tag === "SocialAccountTracked") {
        if (event.from === null) return;
        yield* (
          socialAccounts
            .send(HandOverSocialAccount.make({ socialAccountId: event.from, to: source.id }), {
              commandId: `return:${event.from}`,
            })
            // The hand-over under this id was applied before: done.
            .pipe(Effect.catchTag("CommandIdReused", () => Effect.void))
        );
        return;
      }
      const from = source.id;
      const to = event.to;
      for (const targetId of yield* snapshots.postsOf(from)) {
        yield* posts
          .send(MovePost.make({ targetId, from, socialAccountId: to }), {
            commandId: `move:${targetId}:${to}`,
          })
          .pipe(Effect.catchTag("CommandIdReused", () => Effect.void));
      }
      yield* snapshots.moveSocialAccount(from, to);
      yield* socialAccounts
        .rewrite(source, DropSocialAccount.make(), { rewriteId: `drop:${from}` })
        .pipe(Effect.orDie);
    });
  }),
);
