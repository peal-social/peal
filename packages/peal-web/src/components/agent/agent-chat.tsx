"use client";

import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import type { RefObject } from "react";

import { historyAtom, historyKey } from "#agent/atoms.ts";
import type { ListedChat } from "#agent/history.ts";
import { markdownOf } from "#agent/timeline.ts";
import { AgentComposer } from "#components/agent/agent-composer.tsx";
import { chatTitle } from "#components/agent/agent-views.tsx";
import { TimelineView } from "#components/agent/chat-views.tsx";
import type { useAgentChat } from "#components/agent/use-agent-chat.ts";
import {
  useChatLinks,
  useCopy,
  useNow,
} from "#components/agent/use-agent-chat.ts";
import { RefusalLine } from "#components/refusal-line.tsx";

const noChats: readonly ListedChat[] = [];

/** The person's conversations, the latest first, or none while read. */
export const useRecentChats = (
  workspaceId: string,
  userId: string
): readonly ListedChat[] =>
  AsyncResult.getOrElse(
    useAtomValue(historyAtom(historyKey(workspaceId, userId))),
    () => null
  )?.listed ?? noChats;

/**
 * Keeps the end of a chat in view as answers come, unless the person
 * scrolled up to read.
 */
const useFollow = (end: RefObject<HTMLDivElement | null>, written: string) => {
  useEffect(() => {
    const element = end.current;

    if (element === null || written === "") {
      return;
    }

    const box = element.getBoundingClientRect();

    // Within a screen of the end: follow it.
    if (box.top < window.innerHeight * 2) {
      element.scrollIntoView({ block: "end" });
    }
  }, [end, written]);
};

/**
 * A chat's messages and its composer, as the page and the panel show it:
 * the composer at its foot.
 */
export const ChatBody = ({
  chat,
  inputRef,
  onEscape,
  placeholder,
  userId,
  workspaceId,
}: {
  readonly chat: ReturnType<typeof useAgentChat>;
  readonly inputRef?: RefObject<HTMLTextAreaElement | null>;
  readonly onEscape?: () => void;
  readonly placeholder: string;
  readonly userId: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Agent");
  const ownInput = useRef<HTMLTextAreaElement>(null);
  const links = useChatLinks(workspaceId);
  const copy = useCopy();
  const now = useNow();
  const end = useRef<HTMLDivElement>(null);
  const { draft, timeline } = chat;
  const last = timeline.entries.at(-1);

  useFollow(
    end,
    `${String(timeline.entries.length)}:${String(last?.text.length ?? 0)}:${String(timeline.approvals.length)}`
  );

  return (
    <>
      <TimelineView
        actions={{
          approve: (approval) => {
            void chat.answer(approval, true);
          },
          decline: (approval) => {
            void chat.answer(approval, false);
          },
        }}
        busy={false}
        links={links}
        now={now}
        timeline={timeline}
        unread={chat.unread}
        onCopy={(text) => {
          void copy(text);
        }}
      />
      <div className="bg-card sticky bottom-0 z-10 mt-auto flex flex-col gap-2 pt-2 pb-3">
        <RefusalLine refusal={draft.refusal} />
        <AgentComposer
          disabled={false}
          inputRef={inputRef ?? ownInput}
          label={t("composerLabel")}
          placeholder={placeholder}
          sending={draft.sending}
          skills={draft.skills}
          userId={userId}
          value={draft.text}
          workspaceId={workspaceId}
          onSkills={(skills) => {
            chat.pick(skills);
          }}
          onChange={(text) => {
            chat.type(text);
          }}
          onEscape={onEscape}
          onSend={(text, skills) => {
            void chat.send(text, skills);
          }}
        />
      </div>
      {/* After the composer, which covers the end of the chat. */}
      <div ref={end} />
    </>
  );
};

/** What a chat's **…** copies: its messages as markdown, titled. */
export const useCopyTranscript = (chat: ReturnType<typeof useAgentChat>) => {
  const t = useTranslations("Agent");
  const shell = useTranslations("WorkspaceShell");
  const copy = useCopy();

  return () => {
    void copy(
      markdownOf(chat.timeline.entries, {
        agent: shell("productName"),
        person: t("you"),
        title: chatTitle(t, chat.title),
      }),
      t("menu.copiedMarkdown")
    );
  };
};
