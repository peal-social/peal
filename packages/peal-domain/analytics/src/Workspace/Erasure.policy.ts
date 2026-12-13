import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DropPost } from "../Post/DropPost.rewrite.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { Snapshots } from "../Snapshots.ts";
import { DropSocialAccount } from "../SocialAccount/DropSocialAccount.rewrite.ts";
import { SocialAccount } from "../SocialAccount/SocialAccount.aggregate.ts";
import { WorkspaceErased } from "./EraseWorkspace.command.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/**
 * Whenever a workspace is erased, remove everything analytics kept of it:
 * drop each tracked post and social account first, then erase the store's
 * rows (after which it writes nothing more of that workspace). Dropping
 * aggregates first ensures an in-flight refresh cannot record or write new
 * snapshots after erasure, and a redelivered erasure after a crash still
 * sees any remaining aggregates in the store. A post or social account
 * tracked just before the erasure, whose row the store did not have yet, is
 * removed at its next refresh (`PostRefresh` / `SocialAccountRefresh`),
 * which reads the workspace first.
 */
export class Erasure extends Domain.Policy(
  "Erasure",
  { from: Workspace, on: [WorkspaceErased] },
  { description: "Removes everything analytics kept of an erased workspace." },
) {}

export const ErasureLive = Erasure.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const socialAccounts = yield* SocialAccount;
    const snapshots = yield* Snapshots;

    return Effect.fn(function* ({ source }) {
      const workspaceId = source.id;
      const targets = yield* snapshots.postsIn(workspaceId);
      const tracked = yield* snapshots.socialAccountsIn(workspaceId);
      for (const targetId of targets) {
        yield* posts
          .rewrite(targetId, DropPost.make(), { rewriteId: `drop:${targetId}` })
          .pipe(Effect.orDie);
      }
      for (const socialAccountId of tracked) {
        yield* socialAccounts
          .rewrite(socialAccountId, DropSocialAccount.make(), {
            rewriteId: `drop:${socialAccountId}`,
          })
          .pipe(Effect.orDie);
      }
      yield* snapshots.eraseWorkspace(workspaceId);
    });
  }),
);
