"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import type { Written } from "peal-domain-publishing/Post/PostState";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "peal-ui/components/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "peal-ui/components/dialog";
import { Separator } from "peal-ui/components/separator";
import { toast } from "peal-ui/components/toast";
import { useMemo, useState, useTransition } from "react";

import { newCommandId } from "#api/atoms.ts";
import { approvePost, rejectPost } from "#publishing/atoms.ts";
import {
  addComment,
  approvalHistoryAtom,
  linksKey,
  postThreadIdsAtom,
  resolveThread,
  threadsAtom,
  threadsKey,
} from "#review/api.ts";
import { requestsOf } from "#review/approval-history.ts";
import { failureOfExit, failureText } from "#review/failure-text.ts";
import type { ReviewFailure } from "#review/failure-text.ts";
import { previewOf } from "#review/previewed.ts";
import type { KnownChannel, MediaFacts } from "#review/previewed.ts";
import type { DescribeOption } from "#review/shown-options.ts";
import type { NewComment, ShownThread } from "#review/threads.ts";

import { ApprovalHistoryView } from "./approval-history-view.tsx";
import { CommentForm } from "./comment-form.tsx";
import type { MemberName } from "./comment-threads-view.tsx";
import { ReviewBoard } from "./review-board.tsx";
import { ReviewLinksPanel } from "./review-links-panel.tsx";

export interface PostReviewSectionProps {
  /** The workspace's channels, named as the page names them. */
  readonly channels: readonly KnownChannel[];
  /** The composer's names for each platform's options, where known. */
  readonly describe?: DescribeOption | undefined;
  /** Where each file is read from, where the page knows it. */
  readonly media?: MediaFacts | undefined;
  /** A member's name by their id, where the page knows it. */
  readonly memberName?: MemberName | undefined;
  readonly permissions: readonly string[];
  readonly post: Written;
  readonly postId: string;
  readonly workspaceId: string;
}

const noThreads: readonly ShownThread[] = [];

/**
 * A post's review, in the app: the approval it waits for and who may
 * decide, the post as its channels will receive it, which is what the
 * decision is for, its comments, and the links that show it to people
 * without an account: its threads as the model lists them
 * (`ReviewThreads`), and its approvals (`ApprovalHistory`).
 */
export const PostReviewSection = ({
  channels,
  describe,
  media,
  memberName,
  permissions,
  post,
  postId,
  workspaceId,
}: PostReviewSectionProps) => {
  const t = useTranslations("Review");
  const comment = useAtomSet(addComment, { mode: "promiseExit" });
  const resolve = useAtomSet(resolveThread, { mode: "promiseExit" });
  const approve = useAtomSet(approvePost, { mode: "promiseExit" });
  const sendBack = useAtomSet(rejectPost, { mode: "promiseExit" });
  // The post's threads as the model lists them, and those started here since.
  const listed = useAtomValue(postThreadIdsAtom(linksKey(workspaceId, postId)));
  const [startedHere, setStartedHere] = useState<readonly string[]>([]);

  const threadIds = [
    ...new Set([
      ...(AsyncResult.isSuccess(listed) ? listed.value : []),
      ...startedHere,
    ]),
  ];

  const threadsQuery = threadsAtom(threadsKey(workspaceId, threadIds));

  const history = useAtomValue(
    approvalHistoryAtom(linksKey(workspaceId, postId))
  );

  const read = useAtomValue(threadsQuery);
  const reload = useAtomRefresh(threadsQuery);
  const [failure, setFailure] = useState<ReviewFailure | null>(null);
  const [isPending, startTransition] = useTransition();
  const [asking, setAsking] = useState(false);
  const can = (permission: string) => permissions.includes(permission);
  const { status } = post;
  const waiting = status._tag === "PendingApproval";
  const mayDecide = waiting && can("post:approve");
  const mayWrite = can("post:create") || can("post:approve");

  const preview = useMemo(
    () => previewOf(post.content, post.targets, channels, media),
    [post, channels, media]
  );

  const threads = AsyncResult.isSuccess(read) ? read.value : noThreads;

  const settled = (exit: Exit.Exit<unknown, unknown>) => {
    const failed = failureOfExit(exit);

    setFailure(failed);

    return Exit.isSuccess(exit);
  };

  // The approval that waits, as the post shows it: a decision names it,
  // so it is for what was read here.
  const shown =
    status._tag === "PendingApproval"
      ? { requestId: status.requestId, subjectHash: status.subjectHash }
      : null;

  const onComment = async (draft: NewComment) => {
    const threadId = draft.threadId ?? newCommandId();

    const taken = settled(
      await comment({
        anchor: draft.anchor,
        postId,
        text: draft.text,
        threadId,
        workspaceId,
      })
    );

    if (taken && draft.threadId === null) {
      setStartedHere((known) => [...known, threadId]);
    }

    return taken;
  };

  const onResolve = async (threadId: string, resolved: boolean) => {
    settled(await resolve({ resolved, threadId, workspaceId }));
  };

  const decide = () => {
    if (shown === null) {
      return;
    }

    startTransition(async () => {
      const exit = await approve({ ...shown, postId, workspaceId });

      if (settled(exit) && Exit.isSuccess(exit)) {
        toast.success(
          t(
            exit.value.reply.status === "Draft"
              ? "decide.approvedLate"
              : "decide.approved"
          )
        );
      }
    });
  };

  // Asking for changes sends the post back to draft with what to change,
  // in one command: its approval history keeps the comment.
  const requestChanges = async (text: string) => {
    if (shown === null) {
      return false;
    }

    const taken = settled(
      await sendBack({ ...shown, comment: text, postId, workspaceId })
    );

    if (taken) {
      setAsking(false);
      toast.success(t("decide.sentBack"));
    }

    return taken;
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2 className="text-xl font-semibold tracking-tight">{t("title")}</h2>
        </CardTitle>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-6">
          {waiting ? (
            <Alert>
              <AlertDescription>
                <span className="flex flex-col gap-3">
                  {t(mayDecide ? "decide.waitingForYou" : "decide.waiting")}
                  {mayDecide && shown !== null ? (
                    <span className="flex flex-wrap gap-2">
                      <Button
                        disabled={isPending}
                        focusableWhenDisabled
                        onClick={decide}
                      >
                        {isPending
                          ? t("decide.approving")
                          : t("decide.approve")}
                      </Button>
                      <Dialog open={asking} onOpenChange={setAsking}>
                        <DialogTrigger render={<Button variant="outline" />}>
                          {t("decide.requestChanges")}
                        </DialogTrigger>
                        <DialogContent closeLabel={t("close")}>
                          <DialogHeader>
                            <DialogTitle>
                              {t("decide.changesTitle")}
                            </DialogTitle>
                            <DialogDescription>
                              {t("decide.changesDescription")}
                            </DialogDescription>
                          </DialogHeader>
                          <CommentForm
                            label={t("decide.changesLabel")}
                            submitLabel={t("decide.sendBack")}
                            submittingLabel={t("form.sending")}
                            onSubmit={requestChanges}
                          />
                        </DialogContent>
                      </Dialog>
                    </span>
                  ) : null}
                </span>
              </AlertDescription>
            </Alert>
          ) : null}
          {AsyncResult.isSuccess(history) ? (
            <ApprovalHistoryView
              memberName={memberName ?? (() => null)}
              requests={requestsOf(history.value)}
            />
          ) : null}
          <ReviewBoard
            canComment={mayWrite}
            channels={preview.channels}
            describe={describe}
            failure={failure === null ? null : failureText(t, failure)}
            media={preview.media}
            memberName={memberName}
            note={
              <p className="text-muted-foreground text-sm">
                {AsyncResult.isFailure(read) ? (
                  <span className="flex flex-wrap items-center gap-2">
                    {t("loadFailed")}
                    <Button variant="outline" size="sm" onClick={reload}>
                      {t("retry")}
                    </Button>
                  </span>
                ) : null}
              </p>
            }
            poll={preview.poll}
            threads={threads}
            onComment={onComment}
            onResolve={mayWrite ? onResolve : undefined}
          />
          <Separator />
          <ReviewLinksPanel
            canManage={can("post:approve")}
            postId={postId}
            workspaceId={workspaceId}
          />
        </div>
      </CardContent>
    </Card>
  );
};
