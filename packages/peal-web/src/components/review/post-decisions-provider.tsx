"use client";

import { useAtomSet } from "@effect/atom-react";
import { Exit } from "effect";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { usePostFailureText } from "#components/publishing/post-words.ts";
import { PostDecisionsContext } from "#components/review/use-post-decisions.ts";
import type {
  DecisionOutcome,
  PostDecisions,
} from "#components/review/use-post-decisions.ts";
import { decisionsOf } from "#posts/bulk.ts";
import type { Decision } from "#posts/bulk.ts";
import type { Post } from "#posts/shapes.ts";
import { approvePost, rejectPost } from "#publishing/atoms.ts";
import { decisionOf } from "#publishing/listing.ts";
import { oneAfterAnother } from "#review/decision-queue.ts";

/**
 * Decides on the posts of a list that wait for an approval, for a member
 * who may approve: approves, or tells the author what to change (a thread
 * on the post) and sends it back to draft, naming the request and the
 * fingerprint of what was read, which the post's own state holds.
 * Decisions from the rows and from the choice run one after the other, and
 * every other waits while one runs.
 */
export const PostDecisionsProvider = ({
  children,
  workspaceId,
}: {
  readonly children: ReactNode;
  readonly workspaceId: string;
}) => {
  const approve = useAtomSet(approvePost, { mode: "promiseExit" });
  const reject = useAtomSet(rejectPost, { mode: "promiseExit" });
  const failureText = usePostFailureText();
  // One queue for the list, kept across renders.
  const queue = useRef(oneAfterAnother());
  const [running, setRunning] = useState(0);

  const refusedBy = (exit: Exit.Exit<unknown, unknown>): DecisionOutcome => ({
    kind: "refused",
    reason: failureText(exit),
  });

  // Runs a decision in its turn, the list busy until it ends.
  const decide = async (
    task: () => Promise<DecisionOutcome>
  ): Promise<DecisionOutcome> => {
    setRunning((count) => count + 1);

    return await queue.current(task).finally(() => {
      setRunning((count) => count - 1);
    });
  };

  const decisions: PostDecisions = {
    approve: async ({ post, shown }: Decision<Post>) =>
      await decide(async () => {
        const exit = await approve({ postId: post.id, workspaceId, ...shown });

        return Exit.isSuccess(exit) ? { kind: "approved" } : refusedBy(exit);
      }),
    busy: running > 0,
    decisionsOf: (posts) => decisionsOf(posts, decisionOf),
    requestChanges: async ({ post, shown }: Decision<Post>, text: string) =>
      await decide(async () => {
        // What to change goes with the decision, in one command: the post's
        // approval history keeps it beside who sent it back.
        const exit = await reject({
          comment: text,
          postId: post.id,
          workspaceId,
          ...shown,
        });

        return Exit.isSuccess(exit) ? { kind: "sentBack" } : refusedBy(exit);
      }),
  };

  return (
    <PostDecisionsContext value={decisions}>{children}</PostDecisionsContext>
  );
};
