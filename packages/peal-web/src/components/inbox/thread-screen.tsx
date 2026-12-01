"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { DateTime, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import type { CommentRow } from "peal-domain-inbox/Comment/CommentStore";
import type { Reply } from "peal-domain-inbox/Comment/Reply";
import {
  privateRepliesAllowed,
  privateReplyWindow,
} from "peal-domain-inbox/Platform";
import type { ModerationAction, Platform } from "peal-domain-inbox/Platform";
import type { AbilitiesRow } from "peal-domain-inbox/SocialAccount/Abilities.query";
import type { ThreadRow } from "peal-domain-inbox/Thread/ThreadIndex";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "peal-ui/components/dialog";
import { Skeleton } from "peal-ui/components/skeleton";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";
import type { ReactElement, ReactNode } from "react";

import { newCommandId } from "#api/atoms.ts";
import { refusalOf } from "#api/refusals.ts";
import type { Refusal } from "#api/refusals.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { RefusalLine, useRefusalText } from "#components/refusal-line.tsx";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { Link } from "#i18n/navigation.ts";
import { commentTargetOf } from "#inbox/comment-target.ts";
import { choiceOnDraft, replyChoice } from "#inbox/composer-choice.ts";
import type { ComposerChoice } from "#inbox/composer-choice.ts";
import {
  accountsAtom,
  archiveComment,
  commentKey,
  commentsPage,
  confirmPrivateReply,
  confirmReply,
  handlingAtom,
  privateRepliesAtom,
  replyPrivately,
  replyToComment,
  abilitiesAtom,
  itemKey,
  moderateComment,
  threadAtom,
} from "#inbox/inbox.ts";
import { privateReplyFit } from "#inbox/private-reply-text.ts";
import { replyFit } from "#inbox/reply-text.ts";
import {
  nestComments,
  oldestFirst,
  pendingReplyOf,
  stateOf,
} from "#inbox/thread-tree.ts";
import { useRefreshWhileVisible } from "#notices/use-refresh-while-visible.ts";

import {
  CommentView,
  handleOf,
  isNameless,
  namelessKey,
  PrivateReplyFormView,
  PrivateReplyView,
  ReplyBoxView,
  ReplyView,
  ThreadSummaryView,
} from "./inbox-views.tsx";
import type { InboxAccount } from "./inbox-views.tsx";

// How often the comments are read again while the page shows: what a
// reply became comes live, through each comment's own view.
const refreshEvery = 60_000;

// The longest wait a timer takes, about 24 days: never, in a tab's life.
const longest = 2_147_483_647;

const appLink = (href: string, label: string) => (
  <Link href={href} className="underline underline-offset-4">
    {label}
  </Link>
);

/** What the page knows of the thread a comment belongs to. */
interface ThreadContext {
  /** Whether the reader holds messages:send: a private reply. */
  readonly mayMessage: boolean;
  /** Whether the reader holds messages:read: the private replies sent. */
  readonly mayReadMessages: boolean;
  /** Whether the reader holds inbox:reply. */
  readonly mayReply: boolean;
  /**
   * What the thread's social account can do now (the model's
   * `Abilities`); null while it is read or could not be: the screen then
   * offers what the reader's permissions allow, and the command decides.
   */
  readonly abilities: AbilitiesRow | null;
  readonly platform: Platform;
  readonly threadId: string;
  readonly workspaceId: string;
}

/** Whether the account can do it now, or may, unread. */
const able = (
  context: ThreadContext,
  ability: "reply" | "hide" | "delete" | "privateReply"
): boolean =>
  context.abilities === null || context.abilities[ability] === "available";

// The comment's call, as each command of the inbox names it.
const callOf = (context: ThreadContext, commentId: string) => ({
  commentId,
  threadId: context.threadId,
  workspaceId: context.workspaceId,
});

/** How the workspace dealt with a comment: none for a comment nobody acted on. */
const useHandling = (context: ThreadContext, commentId: string) => {
  const result = useAtomValue(
    handlingAtom(commentKey(context.workspaceId, context.threadId, commentId))
  );

  const state = AsyncResult.isSuccess(result) ? result.value : null;

  return state?._tag === "Known" ? state : null;
};

/** The replies a comment's view holds; none for a comment nobody acted on. */
const useReplies = (
  context: ThreadContext,
  commentId: string
): readonly Reply[] => useHandling(context, commentId)?.replies ?? [];

// Hide, show again and delete, where the account can: the last one asked
// shows while it is on its way, and once the platform did it.
const ModerationActions = ({
  comment,
  context,
}: {
  readonly comment: CommentRow;
  readonly context: ThreadContext;
}) => {
  const t = useTranslations("Inbox.action");
  const refusalText = useRefusalText();
  const moderate = useAtomSet(moderateComment, { mode: "promiseExit" });
  const [isBusy, startRequest] = useTransition();
  const last = useHandling(context, comment.commentId)?.moderation;
  const pending = last?.status._tag === "Pending";
  const hidden = last?.action === "hide" && last.status._tag === "Done";

  const ask = (action: ModerationAction) => {
    startRequest(async () => {
      const exit = await moderate({
        ...callOf(context, comment.commentId),
        action,
      });

      if (Exit.isSuccess(exit)) {
        toast.success(t("asked", { action }));
      } else {
        toast.error(refusalText(exit));
      }
    });
  };

  const button = (action: ModerationAction) => (
    <Button
      key={action}
      variant="ghost"
      size="xs"
      disabled={isBusy || pending}
      focusableWhenDisabled
      onClick={() => {
        ask(action);
      }}
    >
      {t(action)}
    </Button>
  );

  return (
    <>
      {able(context, "hide") && context.abilities !== null
        ? button(hidden ? "unhide" : "hide")
        : null}
      {able(context, "delete") && context.abilities !== null
        ? button("delete")
        : null}
      {last === undefined ? null : (
        <span className="text-muted-foreground text-xs">
          {t("moderation", {
            action: last.action,
            status: last.status._tag,
          })}
        </span>
      )}
    </>
  );
};

// The buttons under a comment: Reply, and whether it still waits for an
// answer (archiving sets it aside; opening brings it back).
const CommentActions = ({
  comment,
  context,
  onReply,
}: {
  readonly comment: CommentRow;
  readonly context: ThreadContext;
  /** Aims the composer at the comment, where it may be answered. */
  readonly onReply?: () => void;
}) => {
  const t = useTranslations("Inbox.action");
  const refusalText = useRefusalText();
  const archive = useAtomSet(archiveComment, { mode: "promiseExit" });
  const [isBusy, startRequest] = useTransition();
  const state = stateOf(comment);

  const ask = (archived: boolean) => {
    startRequest(async () => {
      const exit = await archive({
        ...callOf(context, comment.commentId),
        archived,
      });

      if (Exit.isSuccess(exit)) {
        toast.success(t("done", { action: archived ? "answered" : "waiting" }));
      } else {
        toast.error(refusalText(exit));
      }
    });
  };

  return (
    <>
      {onReply === undefined || !able(context, "reply") ? null : (
        <Button variant="ghost" size="xs" onClick={onReply}>
          {t("reply")}
        </Button>
      )}
      <ModerationActions comment={comment} context={context} />
      {state === "new" ? (
        <Button
          variant="ghost"
          size="xs"
          disabled={isBusy}
          focusableWhenDisabled
          onClick={() => {
            ask(true);
          }}
        >
          {t("markAnswered")}
        </Button>
      ) : null}
      {state === "archived" ? (
        <Button
          variant="ghost"
          size="xs"
          disabled={isBusy}
          focusableWhenDisabled
          onClick={() => {
            ask(false);
          }}
        >
          {t("markWaiting")}
        </Button>
      ) : null}
    </>
  );
};

// What a member says they found on the platform for a reply in doubt:
// the two answers a person gives after checking, never a resend.
const ConfirmActions = ({
  onConfirm,
  disabled,
  labels,
}: {
  readonly disabled: boolean;
  readonly labels: { readonly found: string; readonly notFound: string };
  readonly onConfirm: (found: boolean) => void;
}) => (
  <>
    <Button
      variant="ghost"
      size="xs"
      disabled={disabled}
      focusableWhenDisabled
      onClick={() => {
        onConfirm(true);
      }}
    >
      {labels.found}
    </Button>
    <Button
      variant="ghost"
      size="xs"
      disabled={disabled}
      focusableWhenDisabled
      onClick={() => {
        onConfirm(false);
      }}
    >
      {labels.notFound}
    </Button>
  </>
);

const ReplyActions = ({
  commentId,
  context,
  reply,
}: {
  readonly commentId: string;
  readonly context: ThreadContext;
  readonly reply: Reply;
}) => {
  const t = useTranslations("Inbox.reply");
  const refusalText = useRefusalText();
  const confirm = useAtomSet(confirmReply, { mode: "promiseExit" });
  const [isBusy, startRequest] = useTransition();

  if (reply.status._tag !== "Unconfirmed") {
    return null;
  }

  return (
    <ConfirmActions
      disabled={isBusy}
      labels={{ found: t("confirmSent"), notFound: t("confirmNotSent") }}
      onConfirm={(found) => {
        startRequest(async () => {
          const exit = await confirm({
            ...callOf(context, commentId),
            found,
            replyId: reply.replyId,
          });

          if (Exit.isSuccess(exit)) {
            toast.success(t("confirmed", { sent: found ? "true" : "false" }));
          } else {
            toast.error(refusalText(exit));
          }
        });
      }}
    />
  );
};

// Who a comment's answer goes to: their handle, their name where the
// platform gives no handle, or what the inbox calls someone it has no
// name for.
const useAuthorName = () => {
  const t = useTranslations("Inbox");

  return (comment: CommentRow, platform: Platform): string => {
    const { author } = comment;

    if (author === null || isNameless(author)) {
      return t(`comment.${namelessKey(author, platform)}`);
    }

    return author.handle === "" ? (author.displayName ?? "") : handleOf(author);
  };
};

const PrivateReplyActions = ({
  commentId,
  context,
  reply,
}: {
  readonly commentId: string;
  readonly context: ThreadContext;
  readonly reply: Reply;
}) => {
  const t = useTranslations("Inbox.privateReply");
  const refusalText = useRefusalText();
  const confirm = useAtomSet(confirmPrivateReply, { mode: "promiseExit" });
  const [isBusy, startRequest] = useTransition();

  if (!context.mayMessage || reply.status._tag !== "Unconfirmed") {
    return null;
  }

  return (
    <ConfirmActions
      disabled={isBusy}
      labels={{ found: t("confirmSent"), notFound: t("confirmNotSent") }}
      onConfirm={(found) => {
        startRequest(async () => {
          const exit = await confirm({
            ...callOf(context, commentId),
            found,
            replyId: reply.replyId,
          });

          if (Exit.isSuccess(exit)) {
            toast.success(t("confirmed", { went: found ? "true" : "false" }));
          } else {
            toast.error(refusalText(exit));
          }
        });
      }}
    />
  );
};

// The button that opens the private reply's dialog, and the dialog: one
// message to the comment's author, under one command id for the text, so
// a lost answer sent again makes no second one.
const PrivateReplyAction = ({
  comment,
  context,
  until,
}: {
  readonly comment: CommentRow;
  readonly context: ThreadContext;
  readonly until: DateTime.Utc;
}) => {
  const t = useTranslations("Inbox.privateReply");
  const send = useAtomSet(replyPrivately, { mode: "promiseExit" });
  const authorName = useAuthorName()(comment, context.platform);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [commandId, setCommandId] = useState(newCommandId);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [isSending, startSending] = useTransition();

  const handleSend = () => {
    setRefusal(null);
    startSending(async () => {
      const exit = await send({
        ...callOf(context, comment.commentId),
        commandId,
        text,
      });

      if (Exit.isSuccess(exit)) {
        setOpen(false);
        setText("");
        setCommandId(newCommandId());
        toast.success(t("sent"));

        return;
      }

      setRefusal(refusalOf(exit.cause));
    });
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" size="xs" />}>
        {t("open")}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
        </DialogHeader>
        <PrivateReplyFormView
          author={authorName}
          error={<RefusalLine refusal={refusal} />}
          fit={privateReplyFit(context.platform, text)}
          sending={isSending}
          text={text}
          until={until}
          onCancel={() => {
            setOpen(false);
          }}
          onChange={(changed) => {
            // Another text is another message, under a command of its own.
            setText(changed);
            setCommandId(newCommandId());
          }}
          onSend={handleSend}
        />
      </DialogContent>
    </Dialog>
  );
};

// What a comment shows of its private replies, for who may read
// messages: those sent, and, while none holds the comment and the
// platform still takes one, what sends one.
const PrivateReplyPart = ({
  comment,
  context,
}: {
  readonly comment: CommentRow;
  readonly context: ThreadContext;
}) => {
  const result = useAtomValue(
    privateRepliesAtom(
      commentKey(context.workspaceId, context.threadId, comment.commentId)
    )
  );

  const state = AsyncResult.isSuccess(result) ? result.value : null;
  const replies = state?._tag === "Known" ? state.replies : [];

  const until = DateTime.addDuration(comment.writtenAt, privateReplyWindow);

  const offered =
    context.mayMessage &&
    privateRepliesAllowed(context.platform) &&
    able(context, "privateReply") &&
    stateOf(comment) !== "deleted" &&
    DateTime.isLessThan(DateTime.nowUnsafe(), until) &&
    replies.every(({ status }) => status._tag === "Failed");

  if (replies.length === 0 && !offered) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2">
      {replies.map((reply) => (
        <PrivateReplyView
          key={reply.replyId}
          reply={reply}
          actions={
            <PrivateReplyActions
              commentId={comment.commentId}
              context={context}
              reply={reply}
            />
          }
        />
      ))}
      {offered ? (
        <div className="-ml-2">
          <PrivateReplyAction
            comment={comment}
            context={context}
            until={until}
          />
        </div>
      ) : null}
    </div>
  );
};

// The box that answers one comment. What it sends shows at once, as the
// comment's view follows it: on its way.
const ReplyBox = ({
  comment,
  context,
  inputId,
  onDraft,
  onSent,
}: {
  readonly comment: CommentRow;
  readonly context: ThreadContext;
  readonly inputId: string;
  /** Pins the draft to the comment it answers, until it is emptied. */
  readonly onDraft: (text: string) => void;
  readonly onSent: () => void;
}) => {
  const t = useTranslations("Inbox");
  const send = useAtomSet(replyToComment, { mode: "promiseExit" });
  const replies = useReplies(context, comment.commentId);
  const [text, setText] = useState("");
  const [commandId, setCommandId] = useState(newCommandId);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [isSending, startSending] = useTransition();
  const fit = replyFit(context.platform, comment.author?.handle ?? null, text);
  const authorName = useAuthorName()(comment, context.platform);

  const handleSend = () => {
    setRefusal(null);
    startSending(async () => {
      const exit = await send({
        ...callOf(context, comment.commentId),
        commandId,
        text,
      });

      if (Exit.isSuccess(exit)) {
        setText("");
        setCommandId(newCommandId());
        onSent();
        toast.success(t("box.sent"));

        return;
      }

      setRefusal(refusalOf(exit.cause));
    });
  };

  return (
    <ReplyBoxView
      author={authorName}
      error={<RefusalLine refusal={refusal} />}
      fit={fit}
      inputId={inputId}
      pending={pendingReplyOf(replies)}
      sending={isSending}
      text={text}
      onChange={(changed) => {
        setText(changed);
        setCommandId(newCommandId());
        onDraft(changed);
      }}
      onSend={handleSend}
    />
  );
};

// One comment with everything under it but the comments that answer it,
// which `children` are. The thread's one composer answers it.
const CommentItem = ({
  children,
  comment,
  context,
  onReply,
}: {
  readonly children?: ReactNode;
  readonly comment: CommentRow;
  readonly context: ThreadContext;
  /** Aims the composer at this comment. */
  readonly onReply: (comment: CommentRow) => void;
}) => {
  const replies = useReplies(context, comment.commentId);
  const present = stateOf(comment) !== "deleted";

  return (
    <CommentView
      comment={comment}
      platform={context.platform}
      privateReply={
        context.mayReadMessages ? (
          <PrivateReplyPart comment={comment} context={context} />
        ) : undefined
      }
      {...(context.mayReply && present
        ? {
            actions: (
              <CommentActions
                comment={comment}
                context={context}
                onReply={() => {
                  onReply(comment);
                }}
              />
            ),
          }
        : {})}
      {...(replies.length > 0
        ? {
            replies: replies.map((reply) => (
              <ReplyView
                key={reply.replyId}
                reply={reply}
                {...(context.mayReply
                  ? {
                      actions: (
                        <ReplyActions
                          commentId={comment.commentId}
                          context={context}
                          reply={reply}
                        />
                      ),
                    }
                  : {})}
              />
            )),
          }
        : {})}
    >
      {children}
    </CommentView>
  );
};

const LoadedThread = ({
  account,
  context,
  thread,
}: {
  readonly account: InboxAccount | undefined;
  readonly context: ThreadContext;
  readonly thread: ThreadRow;
}) => {
  const t = useTranslations("Inbox");
  const workspaceHref = useWorkspaceHref();
  const listId = useId();
  const composerId = useId();
  // How many older pages "Older comments" asked for.
  const [more, setMore] = useState(0);
  // The comment the composer answers, once a member chose one.
  const [chosen, setChosen] = useState<ComposerChoice | null>(null);

  return (
    <div className="flex flex-1 flex-col gap-5">
      <ThreadSummaryView
        account={account}
        link={appLink}
        postHref={workspaceHref(context.workspaceId, `/posts/${thread.postId}`)}
        thread={thread}
      />
      {context.mayReply ? null : (
        <p className="text-muted-foreground text-sm">{t("readOnly")}</p>
      )}
      {context.mayReply &&
      context.abilities !== null &&
      context.abilities.reply !== "available" ? (
        <p className="text-muted-foreground text-sm">
          {t("standing", { standing: context.abilities.reply })}
        </p>
      ) : null}
      <PageChain
        after={null}
        context={context}
        more={more}
        read={[]}
        render={(pages, older) => (
          <CommentPages
            chosen={chosen}
            composerId={composerId}
            context={context}
            listId={listId}
            older={older}
            pages={pages}
            onChoose={setChosen}
            onOlder={() => {
              setMore((asked) => asked + 1);
            }}
          />
        )}
      />
    </div>
  );
};

// The pages of a thread's comments, read one after the other: each page,
// newest first, holds the cursor of the next, older one. `more` pages
// past this one are read (as many as "Older comments" asked); the first
// page is read again while the tab is visible.
const PageChain = ({
  after,
  context,
  more,
  read,
  render,
}: {
  readonly after: string | null;
  readonly context: ThreadContext;
  readonly more: number;
  readonly read: readonly (readonly CommentRow[])[];
  readonly render: (
    pages: readonly (readonly CommentRow[])[],
    older: string | null
  ) => ReactElement;
}): ReactElement => {
  const t = useTranslations("Inbox");
  const atom = commentsPage(context.workspaceId, context.threadId, after);
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);

  // Older pages change little: read again only when the tab shows again.
  useRefreshWhileVisible(reload, after === null ? refreshEvery : longest);

  if (AsyncResult.isFailure(result)) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          <span className="flex flex-wrap items-center justify-between gap-2">
            {t("loadFailed")}
            <Button variant="outline" size="sm" onClick={reload}>
              {t("retry")}
            </Button>
          </span>
        </AlertDescription>
      </Alert>
    );
  }

  if (!AsyncResult.isSuccess(result)) {
    return read.length === 0 ? (
      <div className="flex flex-col gap-3" aria-busy>
        <span className="sr-only">{t("loading")}</span>
        <Skeleton className="h-24" />
      </div>
    ) : (
      render(read, null)
    );
  }

  const pages = [...read, result.value.entries];
  const { cursor } = result.value;

  return more > 0 && cursor !== null ? (
    <PageChain
      after={cursor}
      context={context}
      more={more - 1}
      read={pages}
      render={render}
    />
  ) : (
    render(pages, cursor)
  );
};

const CommentPages = ({
  chosen,
  composerId,
  context,
  listId,
  onChoose,
  onOlder,
  pages,
  older,
}: {
  readonly chosen: ComposerChoice | null;
  readonly composerId: string;
  readonly context: ThreadContext;
  readonly listId: string;
  readonly older: string | null;
  readonly onChoose: (choice: ComposerChoice | null) => void;
  readonly onOlder: () => void;
  readonly pages: readonly (readonly CommentRow[])[];
}) => {
  const t = useTranslations("Inbox");
  const comments = oldestFirst(pages);

  const handleReply = (comment: CommentRow) => {
    onChoose(replyChoice(comment.commentId));
    // React's ids hold colons, which a plain `#id` selector cannot.
    globalThis.document
      .querySelector<HTMLTextAreaElement>(`[id="${composerId}"]`)
      ?.focus();
  };

  const target = commentTargetOf(comments, chosen);

  return (
    <>
      <section aria-labelledby={listId} className="flex flex-col gap-4">
        <h3 id={listId} className="sr-only">
          {t("thread.listTitle")}
        </h3>
        {older === null ? null : (
          <div>
            <Button variant="ghost" size="sm" onClick={onOlder}>
              {t("thread.older")}
            </Button>
          </div>
        )}
        {comments.length === 0 ? (
          <p className="text-muted-foreground">{t("thread.empty")}</p>
        ) : (
          <ul className="flex flex-col gap-6">
            {nestComments(context.threadId, comments).map(
              ({ answers, comment }) => (
                <CommentItem
                  key={comment.commentId}
                  comment={comment}
                  context={context}
                  onReply={handleReply}
                >
                  {answers.length === 0
                    ? undefined
                    : answers.map((answer) => (
                        <CommentItem
                          key={answer.commentId}
                          comment={answer}
                          context={context}
                          onReply={handleReply}
                        />
                      ))}
                </CommentItem>
              )
            )}
          </ul>
        )}
      </section>
      {context.mayReply && able(context, "reply") && target !== undefined ? (
        <div className="bg-card sticky bottom-0 mt-auto pt-2">
          <ReplyBox
            key={target.commentId}
            comment={target}
            context={context}
            inputId={composerId}
            onDraft={(text) => {
              onChoose(choiceOnDraft(chosen, target.commentId, text));
            }}
            onSent={() => {
              // The draft is gone: the composer moves on to the next comment waiting.
              onChoose(null);
            }}
          />
        </div>
      ) : null}
    </>
  );
};

/** The thread with what its social account can do now, read before anything is offered. */
const ThreadWithAbilities = ({
  account,
  context,
  thread,
}: {
  readonly account: InboxAccount | undefined;
  readonly context: Omit<ThreadContext, "abilities">;
  readonly thread: ThreadRow;
}) => {
  const result = useAtomValue(
    abilitiesAtom(itemKey(context.workspaceId, thread.socialAccountId))
  );

  return (
    <LoadedThread
      account={account}
      context={{
        ...context,
        abilities: AsyncResult.isSuccess(result) ? result.value : null,
      }}
      thread={thread}
    />
  );
};

/** Reads the thread by its id (the model's `Threads`, filtered to it). */
const ThreadFinder = ({
  children,
  threadId,
  workspaceId,
}: {
  readonly children: (thread: ThreadRow) => ReactElement;
  readonly threadId: string;
  readonly workspaceId: string;
}): ReactElement => {
  const t = useTranslations("Inbox");
  const atom = threadAtom(itemKey(workspaceId, threadId));
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);

  if (AsyncResult.isInitial(result)) {
    return (
      <div className="flex flex-col gap-3" aria-busy>
        <span className="sr-only">{t("loading")}</span>
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
    );
  }

  if (AsyncResult.isFailure(result)) {
    return (
      <Alert variant="destructive">
        <AlertDescription>
          <span className="flex flex-wrap items-center justify-between gap-2">
            {t("loadFailed")}
            <Button variant="outline" size="sm" onClick={reload}>
              {t("retry")}
            </Button>
          </span>
        </AlertDescription>
      </Alert>
    );
  }

  return result.value === null ? (
    <p className="text-muted-foreground">{t("thread.notFound")}</p>
  ) : (
    children(result.value)
  );
};

/**
 * One thread of the inbox: the comments under a post, the replies sent
 * from Peal, and what the reader may do about each. Each comment's replies
 * come live from its view, so what shows is what the model recorded. It
 * renders in the browser, where the reader's time zone is known.
 */
export const ThreadScreen = ({
  mayMessage,
  mayReadMessages,
  mayReply,
  threadId,
  workspaceId,
}: {
  /** Whether the reader holds messages:send: a private reply. */
  readonly mayMessage: boolean;
  /** Whether the reader holds messages:read: the private replies sent. */
  readonly mayReadMessages: boolean;
  /** Whether the reader holds inbox:reply. */
  readonly mayReply: boolean;
  readonly threadId: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Inbox");
  const hydrated = useHydrated();
  const roster = useAtomValue(accountsAtom(workspaceId));

  if (!hydrated) {
    return (
      <div className="flex flex-col gap-3" aria-busy>
        <span className="sr-only">{t("loading")}</span>
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
    );
  }

  return (
    <ThreadFinder threadId={threadId} workspaceId={workspaceId}>
      {(thread) => (
        <ThreadWithAbilities
          account={
            AsyncResult.isSuccess(roster)
              ? roster.value?.accounts[thread.socialAccountId]
              : undefined
          }
          context={{
            mayMessage,
            mayReadMessages,
            mayReply,
            platform: thread.platform,
            threadId,
            workspaceId,
          }}
          thread={thread}
        />
      )}
    </ThreadFinder>
  );
};
