import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { Account } from "../Account/Account.aggregate.ts";
import { DropAccount } from "../Account/DropAccount.rewrite.ts";
import { DropPost } from "../Post/DropPost.rewrite.ts";
import { Post } from "../Post/Post.aggregate.ts";
import { Snapshots } from "../Snapshots.ts";
import { WorkspaceErased } from "./EraseWorkspace.command.ts";
import { Workspace } from "./Workspace.aggregate.ts";

/**
 * Whenever a workspace is erased, remove everything analytics kept of it:
 * the store's rows (after which it writes nothing more of that
 * workspace), then each tracked post and account. A post tracked just
 * before the erasure, whose row the store did not have yet, is removed at
 * its next refresh (`PostRefresh`), which reads the workspace first.
 */
export class Erasure extends Domain.Policy(
  "Erasure",
  { from: Workspace, on: [WorkspaceErased] },
  { description: "Removes everything analytics kept of an erased workspace." },
) {}

export const ErasureLive = Erasure.toLayer(
  Effect.gen(function* () {
    const posts = yield* Post;
    const accounts = yield* Account;
    const snapshots = yield* Snapshots;
    return Effect.fn(function* ({ source }) {
      const workspaceId = source.id;
      const targets = yield* snapshots.postsIn(workspaceId);
      const tracked = yield* snapshots.accountsIn(workspaceId);
      yield* snapshots.eraseWorkspace(workspaceId);
      for (const targetId of targets) {
        yield* posts.rewrite(targetId, new DropPost(), { rewriteId: `drop:${targetId}` }).pipe(Effect.orDie);
      }
      for (const accountId of tracked) {
        yield* accounts.rewrite(accountId, new DropAccount(), { rewriteId: `drop:${accountId}` }).pipe(Effect.orDie);
      }
    });
  }),
);
