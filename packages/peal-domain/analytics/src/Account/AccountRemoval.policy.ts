import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DropPost } from "../Post/DropPost.rewrite.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { Snapshots } from "../Snapshots.ts";
import { Account } from "./Account.aggregate.ts";
import { DropAccount } from "./DropAccount.rewrite.ts";
import { AccountForgotten } from "./ForgetAccount.command.ts";

/**
 * Whenever an account that left is forgotten, remove it, its days and its
 * posts with their snapshots: from the store, then each post and the
 * account itself. Each rewrite id names what it removes, so a redelivered
 * event removes each once.
 */
export class AccountRemoval extends Domain.Policy(
  "AccountRemoval",
  { from: Account, on: [AccountForgotten] },
  { description: "Removes a forgotten account, its days and its posts." },
) {}

export const AccountRemovalLive = AccountRemoval.toLayer(
  Effect.gen(function* () {
    const accounts = yield* Account;
    const posts = yield* Post;
    const snapshots = yield* Snapshots;
    return Effect.fn(function* ({ source }) {
      const targets = yield* snapshots.postsOf(source.id);
      yield* snapshots.forgetAccount(source.id);
      for (const targetId of targets) {
        yield* posts.rewrite(targetId, new DropPost(), { rewriteId: `drop:${targetId}` }).pipe(Effect.orDie);
      }
      yield* accounts.rewrite(source, new DropAccount(), { rewriteId: `drop:${source.id}` }).pipe(Effect.orDie);
    });
  }),
);
