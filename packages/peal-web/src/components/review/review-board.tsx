"use client";

import { useTranslations } from "next-intl";
import type { Poll } from "peal-domain-publishing/Post/Content";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import type { ReactNode } from "react";
import { useState, useTransition } from "react";

import type { DescribeOption } from "#review/shown-options.ts";
import { stillSays } from "#review/threads.ts";
import type { ChosenWords, NewComment, ShownThread } from "#review/threads.ts";
import { useChosenWords } from "#review/use-chosen-words.ts";

import { ChannelPreviewsView } from "./channel-previews-view.tsx";
import type {
  PreviewedChannel,
  PreviewedMedia,
} from "./channel-previews-view.tsx";
import { CommentForm } from "./comment-form.tsx";
import { ThreadView } from "./comment-threads-view.tsx";
import type { MemberName } from "./comment-threads-view.tsx";

export interface ReviewBoardProps {
  /** Whether the reader may comment and answer. */
  readonly canComment: boolean;
  readonly channels: readonly PreviewedChannel[];
  /** The composer's names for each platform's options, where known. */
  readonly describe?: DescribeOption | undefined;
  /** What went wrong with the last request, in words. */
  readonly failure: string | null;
  /**
   * Whether the reader said who they are, where each comment needs it: a
   * visitor's name. Members are known.
   */
  readonly identityComplete?: boolean | undefined;
  readonly media: readonly PreviewedMedia[];
  /** A member's name by their id, where the page knows it. */
  readonly memberName?: MemberName | undefined;
  /** What the board says under the threads: those it cannot list. */
  readonly note?: ReactNode;
  /** Sends a comment, and says whether it was taken. */
  readonly onComment: (comment: NewComment) => Promise<boolean>;
  /** Resolves or reopens a thread; none where the reader may not. */
  readonly onResolve?:
    | ((threadId: string, resolved: boolean) => Promise<void>)
    | undefined;
  /** The poll the post asks, which an approval covers. */
  readonly poll?: Poll | undefined;
  readonly threads: readonly ShownThread[];
}

// What the answer form and the resolve button of one thread do.
const ThreadActions = ({
  canComment,
  identityComplete,
  onComment,
  onResolve,
  shown,
}: Pick<
  ReviewBoardProps,
  "canComment" | "identityComplete" | "onComment" | "onResolve"
> & { readonly shown: ShownThread }) => {
  const t = useTranslations("Review");
  const [answering, setAnswering] = useState(false);
  const [isPending, startTransition] = useTransition();
  const { resolved } = shown;

  if (!canComment && onResolve === undefined) {
    return null;
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {canComment && !answering ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setAnswering(true);
            }}
          >
            {t("thread.answer")}
          </Button>
        ) : null}
        {onResolve === undefined ? null : (
          <Button
            variant="ghost"
            size="sm"
            disabled={isPending}
            focusableWhenDisabled
            onClick={() => {
              startTransition(async () => {
                await onResolve(shown.id, !resolved);
              });
            }}
          >
            {t(resolved ? "thread.reopen" : "thread.resolve")}
          </Button>
        )}
      </div>
      {answering ? (
        <CommentForm
          complete={identityComplete ?? true}
          label={t("form.answerLabel")}
          submitLabel={t("form.answer")}
          submittingLabel={t("form.sending")}
          onSubmit={async (text) => {
            const taken = await onComment({
              anchor: null,
              text,
              threadId: shown.id,
            });

            if (taken) {
              setAnswering(false);
            }

            return taken;
          }}
        />
      ) : null}
    </div>
  );
};

const anchorOf = (chosen: ChosenWords | null) =>
  chosen === null
    ? null
    : {
        selection: { quote: chosen.quote, start: chosen.start },
        socialAccountId: SocialAccountId.make(chosen.channelId),
      };

/**
 * A post under review: how each channel will receive it, then its comments
 * and where to add one. Selecting words of a channel's text makes the next
 * comment about them.
 */
export const ReviewBoard = ({
  canComment,
  channels,
  describe,
  failure,
  identityComplete,
  media,
  memberName,
  note,
  onComment,
  onResolve,
  poll,
  threads,
}: ReviewBoardProps) => {
  const t = useTranslations("Review");
  const [chosen, forget] = useChosenWords();

  const channelNames: ReadonlyMap<string, string> = new Map(
    channels.map(({ channelId, handle }) => [
      channelId,
      handle ?? t("preview.disconnected"),
    ])
  );

  const textOf = (channelId: string) =>
    channels.find((channel) => channel.channelId === channelId)?.text;

  return (
    <div className="flex flex-col gap-6">
      <section
        aria-labelledby="review-preview-title"
        className="flex flex-col gap-3"
      >
        <h2 id="review-preview-title" className="text-lg font-semibold">
          {t("preview.title")}
        </h2>
        <p className="text-muted-foreground text-sm">
          {t(canComment ? "preview.hintSelect" : "preview.hint")}
        </p>
        <ChannelPreviewsView
          channels={channels}
          describe={describe}
          media={media}
          poll={poll}
        />
      </section>
      <section
        aria-labelledby="review-comments-title"
        className="flex flex-col gap-4"
      >
        <h2 id="review-comments-title" className="text-lg font-semibold">
          {t("thread.title")}
        </h2>
        {threads.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("thread.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-4">
            {threads.map((shown) => (
              <ThreadView
                key={shown.id}
                channelNames={channelNames}
                located={
                  shown.anchor === null || stillSays(shown.anchor, textOf)
                }
                memberName={memberName}
                shown={shown}
              >
                <ThreadActions
                  canComment={canComment}
                  identityComplete={identityComplete}
                  shown={shown}
                  onComment={onComment}
                  onResolve={onResolve}
                />
              </ThreadView>
            ))}
          </ul>
        )}
        {note}
        {failure === null ? null : (
          <Alert variant="destructive">
            <AlertDescription>{failure}</AlertDescription>
          </Alert>
        )}
        {canComment ? (
          <div className="flex flex-col gap-3 rounded-lg border p-4">
            {chosen === null ? null : (
              <output className="flex flex-col gap-2">
                <p className="text-muted-foreground text-xs">
                  {t("form.aboutWords", {
                    channel:
                      channelNames.get(chosen.channelId) ??
                      t("thread.aChannel"),
                  })}
                </p>
                <blockquote
                  dir="auto"
                  className="border-l-2 pl-3 text-sm whitespace-pre-wrap"
                >
                  {chosen.quote}
                </blockquote>
                <div>
                  <Button variant="ghost" size="sm" onClick={forget}>
                    {t("form.wholePost")}
                  </Button>
                </div>
              </output>
            )}
            <CommentForm
              complete={identityComplete ?? true}
              label={t("form.commentLabel")}
              submitLabel={t("form.comment")}
              submittingLabel={t("form.sending")}
              onSubmit={async (text) => {
                const taken = await onComment({
                  anchor: anchorOf(chosen),
                  text,
                  threadId: null,
                });

                if (taken) {
                  forget();
                }

                return taken;
              }}
            />
          </div>
        ) : null}
      </section>
    </div>
  );
};
