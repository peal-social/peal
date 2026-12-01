"use client";

import {
  RegistryContext,
  useAtomRefresh,
  useAtomSet,
  useAtomValue,
} from "@effect/atom-react";
import { DateTime, Exit, Option } from "effect";
import { AsyncResult } from "effect/reactivity";
import { useTranslations } from "next-intl";
import { toast } from "peal-ui/components/toast";
import { useCallback, useContext, useEffect, useMemo } from "react";

import {
  answerChange,
  chatKey,
  deleteChat,
  detailsAtom,
  renameChat,
  sendMessage,
  starChat,
  transcriptAtom,
} from "#agent/atoms.ts";
import {
  draftAtom,
  emptyDraft,
  messageIdFor,
  newChatKey,
  refusedFrom,
  sendingFrom,
  sentFrom,
} from "#agent/drafts.ts";
import type { Draft } from "#agent/drafts.ts";
import { newConversationId, newMessageId } from "#agent/ids.ts";
import { closeChat } from "#agent/panel-state.ts";
import { sentTextOf } from "#agent/skill-picker.ts";
import { timelineOf } from "#agent/timeline.ts";
import type { ApprovalEntry, PickedSkill, Timeline } from "#agent/timeline.ts";
import { noTranscript } from "#agent/transcript.ts";
import { refusalOf, refusalOfResult } from "#api/refusals.ts";
import { useAgentPanel } from "#components/agent/agent-panel-context.tsx";
import type { ChatLinks } from "#components/agent/chat-views.tsx";
import { useHydrated } from "#components/media/use-hydrated.ts";
import { useRefusalText } from "#components/refusal-line.tsx";
import { AppLink } from "#components/shell/app-link.tsx";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";

/** How often a conversation is read again while the agent works. */
export const followEveryMs = 2500;

/** Copies a text, saying how it went. */
export const useCopy = () => {
  const t = useTranslations("Agent");

  return useCallback(
    async (text: string, done = t("copied")) => {
      try {
        await navigator.clipboard.writeText(text);
        toast.success(done);
      } catch {
        toast.error(t("copyFailed"));
      }
    },
    [t]
  );
};

/** Where the chat's approvals link, in the workspace. */
export const useChatLinks = (workspaceId: string): ChatLinks => {
  const workspaceHref = useWorkspaceHref();

  return useMemo(
    () => ({
      link: AppLink,
      post: (postId: string) => workspaceHref(workspaceId, `/posts/${postId}`),
    }),
    [workspaceHref, workspaceId]
  );
};

/** The current time, once the page has hydrated, for dates and ages. */
export const useNow = (): DateTime.Utc | null =>
  useHydrated() ? DateTime.nowUnsafe() : null;

// A draft, shared by every place that shows its conversation.
const useDraft = (key: string) => {
  const registry = useContext(RegistryContext);
  const atom = draftAtom(key);
  const draft = useAtomValue(atom);

  const change = useCallback(
    (update: (current: Draft) => Draft) => {
      registry.set(atom, update(registry.get(atom)));
    },
    [atom, registry]
  );

  return { change, draft };
};

/** The person in a workspace, as every command of theirs names them. */
export interface ChatOwner {
  readonly workspaceId: string;
  readonly userId: string;
}

/**
 * Sends the draft's message: starts the conversation first when it is
 * new (`start`), then writes, and hands back whether it went.
 */
const useSend = (
  owner: ChatOwner,
  key: string,
  change: (update: (current: Draft) => Draft) => void
) => {
  const send = useAtomSet(sendMessage, { mode: "promiseExit" });
  const registry = useContext(RegistryContext);

  return useCallback(
    async (
      conversationId: string,
      start: boolean,
      written: string,
      skills: readonly PickedSkill[]
    ): Promise<boolean> => {
      const text = sentTextOf(written, skills);

      const messageId = messageIdFor(
        registry.get(draftAtom(key)),
        text,
        newMessageId
      );

      change(sendingFrom);

      const exit = await send({
        conversationId,
        messageId,
        skillIds: skills.map(({ skillId }) => skillId),
        start,
        text,
        userId: owner.userId,
        workspaceId: owner.workspaceId,
      });

      if (Exit.isSuccess(exit)) {
        change(sentFrom);

        return true;
      }

      change((current) =>
        refusedFrom(
          current,
          { skills, text: written },
          refusalOf(exit.cause),
          messageId
        )
      );

      return false;
    },
    [change, key, owner.userId, owner.workspaceId, registry, send]
  );
};

/**
 * One conversation: its timeline (the person's messages, the agent's
 * answers, its changes), read again every few seconds while the agent
 * works, and what the person does in it. The page and the panel call it
 * for the same conversation and show the same state.
 */
export const useAgentChat = (owner: ChatOwner, conversationId: string) => {
  const key = chatKey(owner.workspaceId, conversationId);
  const details = useAtomValue(detailsAtom(key));
  const transcript = useAtomValue(transcriptAtom(key));
  const rereadDetails = useAtomRefresh(detailsAtom(key));
  const rereadTranscript = useAtomRefresh(transcriptAtom(key));
  const { change, draft } = useDraft(conversationId);
  const send = useSend(owner, conversationId, change);
  const answer = useAtomSet(answerChange, { mode: "promiseExit" });
  const rename = useAtomSet(renameChat, { mode: "promiseExit" });
  const star = useAtomSet(starChat, { mode: "promiseExit" });
  const remove = useAtomSet(deleteChat, { mode: "promiseExit" });
  const refusalText = useRefusalText();
  const panel = useAgentPanel();
  const registry = useContext(RegistryContext);
  const hydrated = useHydrated();
  const now = useNow();

  const state = AsyncResult.getOrElse(details, () => null);

  const timeline: Timeline = timelineOf(
    state,
    AsyncResult.getOrElse(transcript, () => noTranscript),
    now ?? DateTime.makeUnsafe(0)
  );

  // While the agent works, or a change is on its way, read again.
  const following =
    timeline.working ||
    timeline.approvals.some(
      ({ state: where }) => where === "preparing" || where === "approved"
    );

  useEffect(() => {
    const timer =
      hydrated && following
        ? setInterval(() => {
            if (document.visibilityState === "visible") {
              rereadTranscript();
              rereadDetails();
            }
          }, followEveryMs)
        : null;

    return () => {
      if (timer !== null) {
        clearInterval(timer);
      }
    };
  }, [following, hydrated, rereadDetails, rereadTranscript]);

  const refused = refusalOfResult(details);

  const ids = { conversationId, workspaceId: owner.workspaceId };

  return {
    /** Approves a change as shown, or declines it. */
    answer: async (approval: ApprovalEntry, approve: boolean) => {
      const exit = await answer({
        ...ids,
        approvalId: approval.approvalId,
        digest: approve ? approval.digest : null,
      });

      if (Exit.isFailure(exit)) {
        toast.error(refusalText(exit));
        rereadDetails();
      }
    },
    draft,
    /** The conversation is not the person's, or no longer exists. */
    missing:
      hydrated &&
      ((AsyncResult.isSuccess(details) && details.value === null) ||
        (Option.isSome(refused) && refused.value._tag === "Refused")),
    /** Picks the skills for the message being written. */
    pick: (skills: readonly PickedSkill[]) => {
      change((current) => ({ ...current, skills }));
    },
    remove: async (): Promise<boolean> => {
      const exit = await remove(ids);

      if (Exit.isSuccess(exit)) {
        // A deleted conversation leaves the panel and the tab's memory.
        panel.update((current) => closeChat(current, conversationId));
        registry.set(draftAtom(conversationId), emptyDraft);
      } else {
        toast.error(refusalText(exit));
      }

      return Exit.isSuccess(exit);
    },
    rename: async (title: string): Promise<boolean> => {
      const exit = await rename({ ...ids, title });

      if (Exit.isFailure(exit)) {
        toast.error(refusalText(exit));
      }

      return Exit.isSuccess(exit);
    },
    send: async (text: string, skills: readonly PickedSkill[]) => {
      await send(conversationId, false, text, skills);
    },
    star: async (starred: boolean) => {
      const exit = await star({ ...ids, starred });

      if (Exit.isFailure(exit)) {
        toast.error(refusalText(exit));
      }
    },
    starred: state?.starred ?? false,
    timeline,
    title: state?.title ?? null,
    type: (text: string) => {
      change((current) => ({ ...current, text }));
    },
    /** The agent's answers could not be read. */
    unread: AsyncResult.isFailure(transcript),
  };
};

/**
 * A conversation not started yet: its draft, and Send, which starts it,
 * writes its first message and hands its id to `onCreated` (the page
 * opens it, the panel's tab takes it).
 */
export const useNewAgentChat = (
  owner: ChatOwner,
  onCreated: (conversationId: string) => void
) => {
  const key = newChatKey(owner.workspaceId);
  const { change, draft } = useDraft(key);
  const send = useSend(owner, key, change);
  const registry = useContext(RegistryContext);

  return {
    draft,
    pick: (skills: readonly PickedSkill[]) => {
      change((current) => ({ ...current, skills }));
    },
    send: async (text: string, skills: readonly PickedSkill[]) => {
      // A lost first message keeps its conversation, so it starts once.
      const conversationId =
        registry.get(draftAtom(key)).retry?.messageId === undefined
          ? newConversationId()
          : (pendingConversation.get(key) ?? newConversationId());

      pendingConversation.set(key, conversationId);

      if (await send(conversationId, true, text, skills)) {
        pendingConversation.delete(key);
        registry.set(draftAtom(key), emptyDraft);
        onCreated(conversationId);
      }
    },
    type: (text: string) => {
      change((current) => ({ ...current, text }));
    },
  };
};

// The conversation a new chat's first message started, while that
// message's answer is lost: tried again, it starts the same one. Kept for
// the tab's life, as the drafts are.
const pendingConversation = new Map<string, string>();
