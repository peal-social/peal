"use client";

import { useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { DateTime, Exit } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import type { ConversationRow } from "peal-domain-inbox/Conversation/ConversationStore";
import { maxMessageLength } from "peal-domain-inbox/Conversation/Message";
import type { Message } from "peal-domain-inbox/Conversation/Message";
import { windowOf, windowOpen } from "peal-domain-inbox/Platform";
import { Alert, AlertDescription } from "peal-ui/components/alert";
import { Button } from "peal-ui/components/button";
import { Skeleton } from "peal-ui/components/skeleton";
import { toast } from "peal-ui/components/toast";
import { useId, useState, useTransition } from "react";
import type { ReactElement, ReactNode } from "react";

import { newCommandId } from "#api/atoms.ts";
import { refusalOf } from "#api/refusals.ts";
import type { Refusal } from "#api/refusals.ts";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { RefusalLine } from "#components/refusal-line.tsx";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { Link } from "#i18n/navigation.ts";
import {
  conversationSegmentOf,
  inboxStateOf,
  withInboxQuery,
} from "#inbox/inbox-query.ts";
import {
  accountsAtom,
  confirmMessage,
  conversationAtom,
  itemKey,
  markConversationRead,
  messagesPage,
  outboxAtom,
  sendMessage,
} from "#inbox/inbox.ts";
import { outgoingShown } from "#inbox/outgoing.ts";
import { unreadNow } from "#inbox/unread.ts";
import { useRefreshWhileVisible } from "#notices/use-refresh-while-visible.ts";

import type { InboxAccount } from "./inbox-views.tsx";
import {
  ConfirmMessageView,
  ConversationSummaryView,
  DirectMessageView,
  MessageBoxView,
  OutgoingMessageView,
  ReplyWindowView,
} from "./message-views.tsx";

// How often the conversation's messages are read again while the tab is
// visible; what the workspace sent comes live, from its own view.
const refreshEvery = 30_000;

// Whether a message to the conversation is on its way, or may be out.
const isPending = (sent: readonly Message[]) =>
  sent.some(
    ({ status }) => status._tag === "Pending" || status._tag === "Unconfirmed"
  );

// The links between a conversation's pages, above its messages (oldest
// first): to older messages while some are left, and back to the latest
// from an older page. Each keeps the inbox list's query, so the list
// beside the conversation stays as it was.
const PagesView = ({
  cursor,
  href,
  nextCursor,
}: {
  readonly cursor: string;
  /** The conversation's own address, without a query. */
  readonly href: string;
  readonly nextCursor: string | null;
}) => {
  const t = useTranslations("InboxMessages.thread");
  const list = inboxStateOf(useSearchParams());

  return nextCursor === null && cursor === "" ? null : (
    <nav className="flex flex-wrap gap-4 text-xs">
      {nextCursor === null ? null : (
        <Link
          href={withInboxQuery(href, list, { cursor: nextCursor })}
          className="underline underline-offset-4"
        >
          {t("older")}
        </Link>
      )}
      {cursor === "" ? null : (
        <Link
          href={withInboxQuery(href, list)}
          className="underline underline-offset-4"
        >
          {t("latest")}
        </Link>
      )}
    </nav>
  );
};

const LoadFailed = ({ onRetry }: { readonly onRetry: () => void }) => {
  const t = useTranslations("InboxMessages");

  return (
    <Alert variant="destructive">
      <AlertDescription>
        <span className="flex flex-wrap items-center justify-between gap-2">
          {t("loadFailed")}
          <Button variant="outline" size="sm" onClick={onRetry}>
            {t("retry")}
          </Button>
        </span>
      </AlertDescription>
    </Alert>
  );
};

// One page of the conversation's messages, oldest first, and the links to
// the others.
const MessagesPage = ({
  conversation,
  cursor,
  workspaceId,
}: {
  readonly conversation: ConversationRow;
  readonly cursor: string;
  readonly workspaceId: string;
}) => {
  const workspaceHref = useWorkspaceHref();

  const atom = messagesPage(
    workspaceId,
    conversation.conversationId,
    cursor === "" ? null : cursor
  );

  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);

  useRefreshWhileVisible(reload, refreshEvery);

  if (AsyncResult.isFailure(result)) {
    return <LoadFailed onRetry={reload} />;
  }

  if (!AsyncResult.isSuccess(result)) {
    return <Skeleton className="h-24" />;
  }

  return (
    <>
      <PagesView
        cursor={cursor}
        href={workspaceHref(
          workspaceId,
          `/inbox/messages/${conversationSegmentOf(conversation.conversationId)}`
        )}
        nextCursor={result.value.cursor}
      />
      <ul className="flex flex-col gap-6">
        {result.value.entries.toReversed().map((message) => (
          <DirectMessageView
            key={message.platformMessageId}
            conversation={conversation}
            message={message}
          />
        ))}
      </ul>
    </>
  );
};

const LoadedConversation = ({
  account,
  conversation,
  cursor,
  mayAnswer,
  workspaceId,
}: {
  readonly account: InboxAccount | undefined;
  readonly conversation: ConversationRow;
  readonly cursor: string;
  readonly mayAnswer: boolean;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("InboxMessages");
  const listId = useId();

  const outbox = useAtomValue(
    outboxAtom(`${workspaceId} ${conversation.conversationId}`)
  );

  // The latest messages, which a message sent joins at the next read of the platform.
  const latest = useAtomValue(
    messagesPage(workspaceId, conversation.conversationId, null)
  );

  const send = useAtomSet(sendMessage, { mode: "promiseExit" });
  const mark = useAtomSet(markConversationRead, { mode: "promiseExit" });
  const confirm = useAtomSet(confirmMessage, { mode: "promiseExit" });
  const [text, setText] = useState("");
  const [commandId, setCommandId] = useState(newCommandId);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [isSending, startSending] = useTransition();
  const [isActing, startActing] = useTransition();

  const call = {
    conversationId: conversation.conversationId,
    workspaceId,
  };

  const state = AsyncResult.isSuccess(outbox) ? outbox.value : null;
  const sent = state?._tag === "Known" ? state.messages : [];

  const now = DateTime.nowUnsafe();
  const window = windowOf(conversation.platform, conversation.lastFromOthersAt);
  const answers = mayAnswer && windowOpen(window, now);

  const handleSend = () => {
    setRefusal(null);
    startSending(async () => {
      // The same command id until the message is made: one sent again
      // after a lost answer is the one the first made.
      const exit = await send({ ...call, commandId, text });

      if (Exit.isSuccess(exit)) {
        setCommandId(newCommandId());
        setText("");
        toast.success(t("box.sentToast"));

        return;
      }

      setRefusal(refusalOf(exit.cause));
    });
  };

  const handleMark = () => {
    setRefusal(null);
    startActing(async () => {
      const exit = await mark(call);

      if (Exit.isFailure(exit)) {
        setRefusal(refusalOf(exit.cause));
      }
    });
  };

  const handleConfirm = (messageId: string, found: boolean) => {
    setRefusal(null);
    startActing(async () => {
      const exit = await confirm({ ...call, found, messageId });

      if (Exit.isFailure(exit)) {
        setRefusal(refusalOf(exit.cause));
      }
    });
  };

  // On the latest page, what was sent and is not listed yet; on an older one, what is not settled.
  const unsettled =
    cursor === "" && AsyncResult.isSuccess(latest)
      ? outgoingShown(sent, latest.value.entries)
      : sent.filter(({ status }) => status._tag !== "Sent");

  const unread = unreadNow(conversation, state);

  let actions: ReactNode = null;

  if (mayAnswer && unread) {
    actions = (
      <Button
        variant="ghost"
        size="xs"
        disabled={isActing}
        focusableWhenDisabled
        onClick={handleMark}
      >
        {t("thread.markRead")}
      </Button>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-5">
      <ConversationSummaryView
        account={account}
        conversation={{ ...conversation, unread }}
        {...(actions === null ? {} : { actions })}
      />
      {mayAnswer ? null : (
        <p className="text-muted-foreground text-sm">{t("thread.readOnly")}</p>
      )}
      <section aria-labelledby={listId} className="flex flex-col gap-4">
        <h3 id={listId} className="sr-only">
          {t("thread.title")}
        </h3>
        <MessagesPage
          conversation={conversation}
          cursor={cursor}
          workspaceId={workspaceId}
        />
        {unsettled.length === 0 ? null : (
          <ul className="flex flex-col gap-3">
            {unsettled.map((message) => (
              <OutgoingMessageView
                key={message.messageId}
                message={message}
                {...(mayAnswer && message.status._tag === "Unconfirmed"
                  ? {
                      actions: (
                        <ConfirmMessageView
                          disabled={isActing}
                          onConfirm={(found) => {
                            handleConfirm(message.messageId, found);
                          }}
                        />
                      ),
                    }
                  : {})}
              />
            ))}
          </ul>
        )}
      </section>
      {mayAnswer || refusal !== null ? (
        <div className="bg-card sticky bottom-0 mt-auto flex flex-col gap-2 pt-2">
          {conversation.request && answers ? (
            <p className="text-muted-foreground text-xs">
              {t("thread.request")}
            </p>
          ) : null}
          {mayAnswer ? <ReplyWindowView now={now} window={window} /> : null}
          {answers ? (
            <MessageBoxView
              error={<RefusalLine refusal={refusal} />}
              maximum={maxMessageLength}
              pending={isPending(sent)}
              sending={isSending}
              text={text}
              onChange={(changed) => {
                // Another text is another message, under a command of its own.
                setText(changed);
                setCommandId(newCommandId());
              }}
              onSend={handleSend}
            />
          ) : (
            <RefusalLine refusal={refusal} />
          )}
        </div>
      ) : null}
    </div>
  );
};

/** Reads the conversation by its id (the model's `Conversations`, filtered to it). */
const ConversationFinder = ({
  children,
  conversationId,
  workspaceId,
}: {
  readonly children: (conversation: ConversationRow) => ReactElement;
  readonly conversationId: string;
  readonly workspaceId: string;
}): ReactElement => {
  const t = useTranslations("InboxMessages");
  const atom = conversationAtom(itemKey(workspaceId, conversationId));
  const result = useAtomValue(atom);
  const reload = useAtomRefresh(atom);

  if (AsyncResult.isFailure(result)) {
    return <LoadFailed onRetry={reload} />;
  }

  if (!AsyncResult.isSuccess(result)) {
    return <Skeleton className="h-48" />;
  }

  return result.value === null ? (
    <p className="text-muted-foreground">{t("thread.notFound")}</p>
  ) : (
    children(result.value)
  );
};

/**
 * A conversation whole, as one: a summary, its messages oldest first,
 * those sent from Peal and how each ended, and, for a member who may
 * answer while the platform takes an answer, one composer at the pane's
 * foot. Rendered in the browser, where the reader's time zone is known.
 * `cursor` shows the page of older messages it names.
 */
export const MessageScreen = ({
  conversationId,
  cursor,
  mayAnswer,
  workspaceId,
}: {
  readonly conversationId: string;
  readonly cursor: string;
  /** Whether the reader holds messages:send. */
  readonly mayAnswer: boolean;
  readonly workspaceId: string;
}) => {
  const hydrated = useHydrated();
  const roster = useAtomValue(accountsAtom(workspaceId));

  if (!hydrated) {
    return <Skeleton className="h-48" />;
  }

  return (
    <ConversationFinder
      conversationId={conversationId}
      workspaceId={workspaceId}
    >
      {(conversation) => (
        <LoadedConversation
          account={
            AsyncResult.isSuccess(roster)
              ? roster.value?.accounts[conversation.socialAccountId]
              : undefined
          }
          conversation={conversation}
          cursor={cursor}
          mayAnswer={mayAnswer}
          workspaceId={workspaceId}
        />
      )}
    </ConversationFinder>
  );
};
