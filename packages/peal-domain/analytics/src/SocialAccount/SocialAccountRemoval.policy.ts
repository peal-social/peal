import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DropPost } from "../Post/DropPost.rewrite.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { Snapshots } from "../Snapshots.ts";
import { DropSocialAccount } from "./DropSocialAccount.rewrite.ts";
import { SocialAccountForgotten } from "./ForgetSocialAccount.command.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";

/**
 * Whenever a social account that left is forgotten, remove it, its days and its
 * posts with their snapshots: from the store, then each post and the
 * social account itself. Each rewrite id names what it removes, so a redelivered
 * event removes each once.
 */
export class SocialAccountRemoval extends Domain.Policy(
  "SocialAccountRemoval",
  { from: SocialAccount, on: [SocialAccountForgotten] },
  { description: "Removes a forgotten social account, its days and its posts." },
) {}

export const SocialAccountRemovalLive = SocialAccountRemoval.toLayer(
  Effect.gen(function* () {
    const socialAccounts = yield* SocialAccount;
    const posts = yield* Post;
    const snapshots = yield* Snapshots;

    return Effect.fn(function* ({ source }) {
      const targets = yield* snapshots.postsOf(source.id);
      yield* snapshots.forgetSocialAccount(source.id);
      for (const targetId of targets) {
        yield* posts
          .rewrite(targetId, DropPost.make(), { rewriteId: `drop:${targetId}` })
          .pipe(Effect.orDie);
      }
      yield* socialAccounts
        .rewrite(source, DropSocialAccount.make(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
