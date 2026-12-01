"use client";

import { PanelBottomOpenIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "peal-ui/components/button";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { openChat } from "#agent/panel-state.ts";
import { pickSkill } from "#agent/skill-picker.ts";
import type { UsableSkill } from "#agent/skills.ts";
import type { PickedSkill } from "#agent/timeline.ts";
import {
  ChatBody,
  useCopyTranscript,
  useRecentChats,
} from "#components/agent/agent-chat.tsx";
import { AgentComposer, useSkills } from "#components/agent/agent-composer.tsx";
import { useAgentPanel } from "#components/agent/agent-panel-context.tsx";
import {
  AgentHomeView,
  ExampleCardsView,
  RecentChatsView,
  chatTitle,
} from "#components/agent/agent-views.tsx";
import {
  ChatMoreMenu,
  ChatSwitcher,
  StarButton,
} from "#components/agent/chat-menus.tsx";
import {
  useAgentChat,
  useNewAgentChat,
  useNow,
} from "#components/agent/use-agent-chat.ts";
import { RefusalLine } from "#components/refusal-line.tsx";
import { AppLink } from "#components/shell/app-link.tsx";
import { PageActions, PageTitle } from "#components/shell/frame-view.tsx";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { useRouter } from "#i18n/navigation.ts";

// Whether this browser hid the examples under the agent page's composer:
// a convenience of the browser, as the hour format is.
const examplesKey = "peal.agent-examples-hidden";
const examplesChanged = "peal:agent-examples";

const examplesHidden = (): boolean => {
  try {
    return window.localStorage.getItem(examplesKey) === "1";
  } catch {
    return false;
  }
};

const hideExamples = (): void => {
  try {
    window.localStorage.setItem(examplesKey, "1");
  } catch {
    // Storage is closed to this page: they come back on the next visit.
  }

  window.dispatchEvent(new Event(examplesChanged));
};

const subscribeExamples = (listener: () => void) => {
  window.addEventListener(examplesChanged, listener);

  return () => {
    window.removeEventListener(examplesChanged, listener);
  };
};

/** The most chats the agent page lists under its examples. */
const recentCount = 8;

/**
 * Picks the skill the address names (`?skill=<id>`, a skill's "Use in
 * chat") once the person's skills are read, then drops it from the
 * address, so a reload or a link copied picks nothing again. A skill they
 * may not use is dropped too.
 */
const usePickFromAddress = ({
  onPick,
  picked,
  skillId,
  skills,
}: {
  readonly onPick: (skills: readonly PickedSkill[]) => void;
  readonly picked: readonly PickedSkill[];
  readonly skillId: string | null;
  readonly skills: readonly UsableSkill[];
}) => {
  const done = useRef(false);

  useEffect(() => {
    // Once the skills are read: an address may name one not read yet.
    if (done.current || skillId === null || skills.length === 0) {
      return;
    }

    done.current = true;

    const skill = skills.find((each) => each.skillId === skillId);

    if (skill !== undefined) {
      onPick(pickSkill(picked, skill));
    }

    const address = new URL(window.location.href);

    address.searchParams.delete("skill");
    window.history.replaceState(window.history.state, "", address);
  }, [onPick, picked, skillId, skills]);
};

/**
 * The agent's page (`…/agent`): a new chat's composer in the centre, the
 * examples, and the person's latest chats. Sending opens the chat's page.
 */
export const AgentHomeScreen = ({
  skillId,
  userId,
  workspaceId,
}: {
  /** The skill the address asks to pick, if any. */
  readonly skillId: string | null;
  readonly userId: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Agent");
  const router = useRouter();
  const workspaceHref = useWorkspaceHref();
  const now = useNow();
  const recent = useRecentChats(workspaceId, userId).slice(0, recentCount);
  const skills = useSkills(workspaceId, userId);

  const hidden = useSyncExternalStore(
    subscribeExamples,
    examplesHidden,
    () => true
  );

  const input = useRef<HTMLTextAreaElement>(null);

  const chat = useNewAgentChat({ userId, workspaceId }, (chatId) => {
    router.push(workspaceHref(workspaceId, `/agent/${chatId}`));
  });

  usePickFromAddress({
    onPick: chat.pick,
    picked: chat.draft.skills,
    skillId,
    skills,
  });

  const send = (text: string, picked: readonly PickedSkill[] = []) => {
    void chat.send(text, picked);
  };

  return (
    <AgentHomeView
      composer={
        <AgentComposer
          disabled={false}
          inputRef={input}
          label={t("composerLabel")}
          placeholder={t("placeholder")}
          sending={chat.draft.sending}
          skills={chat.draft.skills}
          userId={userId}
          value={chat.draft.text}
          workspaceId={workspaceId}
          onSkills={(picked) => {
            chat.pick(picked);
          }}
          onChange={(text) => {
            chat.type(text);
          }}
          onSend={send}
        />
      }
      examples={
        hidden ? null : (
          <ExampleCardsView
            disabled={chat.draft.sending}
            onDismiss={hideExamples}
            onPick={(prompt) => {
              send(prompt);
            }}
          />
        )
      }
      notice={<RefusalLine refusal={chat.draft.refusal} />}
      recent={
        <RecentChatsView
          chats={recent}
          hrefOf={(chatId) => workspaceHref(workspaceId, `/agent/${chatId}`)}
          link={AppLink}
          now={now}
        />
      }
    />
  );
};

/**
 * A chat's page (`…/agent/[chatId]`): its title in the panel's header,
 * with the switcher, the star, **…** and **Move to panel**, then its
 * messages and the composer.
 */
export const AgentChatScreen = ({
  chatId,
  userId,
  workspaceId,
}: {
  readonly chatId: string;
  readonly userId: string;
  readonly workspaceId: string;
}) => {
  const t = useTranslations("Agent");
  const router = useRouter();
  const workspaceHref = useWorkspaceHref();
  const panel = useAgentPanel();
  const chat = useAgentChat({ userId, workspaceId }, chatId);
  const copyTranscript = useCopyTranscript(chat);
  const now = useNow();
  const chats = useRecentChats(workspaceId, userId);
  const title = chatTitle(t, chat.title);
  const home = workspaceHref(workspaceId, "/agent");

  const removeAndLeave = async () => {
    if (await chat.remove()) {
      router.push(home);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <PageTitle>{title}</PageTitle>
      <PageActions>
        <ChatSwitcher
          chats={chats}
          current={chatId}
          now={now}
          onChoose={(id) => {
            router.push(workspaceHref(workspaceId, `/agent/${id}`));
          }}
          onNewChat={() => {
            router.push(home);
          }}
        />
        <StarButton
          starred={chat.starred}
          onStar={(starred) => {
            void chat.star(starred);
          }}
        />
        <ChatMoreMenu
          keys="page"
          title={title}
          onCopy={copyTranscript}
          onDelete={() => {
            void removeAndLeave();
          }}
          onRename={async (renamed) => await chat.rename(renamed)}
        />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            panel.update((state) => openChat(state, chatId));
            router.push(home);
          }}
        >
          <PanelBottomOpenIcon aria-hidden />
          {t("menu.moveToPanel")}
        </Button>
      </PageActions>
      {chat.missing ? (
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <p className="text-muted-foreground text-sm">
            {t("errors.chatGone")}
          </p>
          <AppLink
            href={home}
            className="text-brand-text text-sm hover:underline"
          >
            {t("newChat")}
          </AppLink>
        </div>
      ) : (
        <ChatBody
          chat={chat}
          placeholder={t("placeholder")}
          userId={userId}
          workspaceId={workspaceId}
        />
      )}
    </div>
  );
};
