"use client";

import { useShortcut, useShortcutHint } from "@ui-sdk/react/shortcuts";
import { BotIcon, HistoryIcon, XIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "peal-ui/components/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "peal-ui/components/popover";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "peal-ui/components/tooltip";
import { cn } from "peal-ui/lib/utils";
import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";

import { followAgentSurface } from "#agent/agent-surface.ts";
import {
  adoptChat,
  closeChat,
  minimize,
  newChat,
  openChat,
  pressTab,
  toggleAgent,
} from "#agent/panel-state.ts";
import type { PickedSkill } from "#agent/timeline.ts";
import {
  ChatBody,
  useCopyTranscript,
  useRecentChats,
} from "#components/agent/agent-chat.tsx";
import { AgentComposer } from "#components/agent/agent-composer.tsx";
import { useAgentPanel } from "#components/agent/agent-panel-context.tsx";
import {
  ChatRowContent,
  PanelEmptyView,
  PanelView,
  chatRowClass,
  chatTitle,
} from "#components/agent/agent-views.tsx";
import { ChatMoreMenu } from "#components/agent/chat-menus.tsx";
import {
  useAgentChat,
  useNewAgentChat,
  useNow,
} from "#components/agent/use-agent-chat.ts";
import { RefusalLine } from "#components/refusal-line.tsx";
import { useWorkspaceHref } from "#components/shell/workspace-addresses.tsx";
import { useRouter } from "#i18n/navigation.ts";
import { agentPanelKey } from "#shell/keys.ts";

// The panel's composer takes the focus once it shows and can be typed
// in, so ⌘J then typing writes to the agent.
const useFocusOnOpen = (
  input: RefObject<HTMLTextAreaElement | null>,
  ready: boolean
) => {
  useEffect(() => {
    if (ready) {
      input.current?.focus({ preventScroll: true });
    }
  }, [input, ready]);
};

const NewChatPanel = ({
  onClose,
  onFullPage,
  onMinimize,
}: {
  readonly onClose: () => void;
  readonly onFullPage: () => void;
  readonly onMinimize: () => void;
}) => {
  const t = useTranslations("Agent");
  const panel = useAgentPanel();
  const { userId, workspaceId } = panel;
  const input = useRef<HTMLTextAreaElement>(null);

  useFocusOnOpen(input, true);

  const chat = useNewAgentChat({ userId, workspaceId }, (chatId) => {
    panel.update((state) => adoptChat(state, chatId));
  });

  const send = (text: string, skills: readonly PickedSkill[] = []) => {
    void chat.send(text, skills);
  };

  return (
    <PanelView
      menu={null}
      title={t("newChat")}
      onClose={onClose}
      onFullPage={onFullPage}
      onMinimize={onMinimize}
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <PanelEmptyView
          disabled={chat.draft.sending}
          onPick={(prompt) => {
            send(prompt);
          }}
        />
      </div>
      <div className="flex flex-col gap-2 p-3">
        <RefusalLine refusal={chat.draft.refusal} />
        <AgentComposer
          disabled={false}
          inputRef={input}
          label={t("composerLabel")}
          placeholder={t("panelPlaceholder")}
          sending={chat.draft.sending}
          skills={chat.draft.skills}
          userId={userId}
          value={chat.draft.text}
          workspaceId={workspaceId}
          onSkills={(skills) => {
            chat.pick(skills);
          }}
          onChange={(text) => {
            chat.type(text);
          }}
          onEscape={() => {
            input.current?.blur();
          }}
          onSend={send}
        />
      </div>
    </PanelView>
  );
};

const ChatPanel = ({
  chatId,
  onClose,
  onDeleted,
  onFullPage,
  onMinimize,
}: {
  readonly chatId: string;
  readonly onClose: () => void;
  readonly onDeleted: () => void;
  readonly onFullPage: () => void;
  readonly onMinimize: () => void;
}) => {
  const t = useTranslations("Agent");
  const { userId, workspaceId } = useAgentPanel();
  const chat = useAgentChat({ userId, workspaceId }, chatId);
  const copyTranscript = useCopyTranscript(chat);
  const input = useRef<HTMLTextAreaElement>(null);
  const title = chatTitle(t, chat.title);

  useFocusOnOpen(input, true);

  const removeAndClose = async () => {
    if (await chat.remove()) {
      onDeleted();
    }
  };

  const empty = chat.timeline.entries.length === 0 && !chat.missing;

  return (
    <PanelView
      menu={
        <ChatMoreMenu
          keys="panel"
          title={title}
          onCopy={copyTranscript}
          onDelete={() => {
            void removeAndClose();
          }}
          onRename={async (renamed) => await chat.rename(renamed)}
        />
      }
      title={title}
      onClose={onClose}
      onFullPage={onFullPage}
      onMinimize={onMinimize}
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pt-4">
        {chat.missing ? (
          <p className="text-muted-foreground py-16 text-center text-sm">
            {t("errors.chatGone")}
          </p>
        ) : null}
        {empty ? (
          <PanelEmptyView
            disabled={chat.draft.sending}
            onPick={(text) => {
              void chat.send(text, []);
            }}
          />
        ) : null}
        {chat.missing ? null : (
          <ChatBody
            chat={chat}
            inputRef={input}
            placeholder={t("panelPlaceholder")}
            userId={userId}
            workspaceId={workspaceId}
            onEscape={() => {
              input.current?.blur();
            }}
          />
        )}
      </div>
    </PanelView>
  );
};

// A tab of the bar: the chat's title, truncated, pressed while it shows.
const PanelTab = ({
  chatId,
  onClose,
  onPress,
  shown,
}: {
  readonly chatId: string;
  readonly onClose: () => void;
  readonly onPress: () => void;
  readonly shown: boolean;
}) => {
  const t = useTranslations("Agent");
  const { userId, workspaceId } = useAgentPanel();

  // The title the person's list holds.
  const saved = useRecentChats(workspaceId, userId).find(
    ({ conversationId }) => conversationId === chatId
  );

  const name = chatTitle(t, chatId === newChat ? null : (saved?.title ?? null));

  return (
    <li
      className={cn(
        "group/tab flex h-7.5 max-w-40 items-center rounded-lg text-xs",
        shown ? "bg-accent" : "hover:bg-accent"
      )}
    >
      <button
        type="button"
        aria-pressed={shown}
        className="focus-visible:ring-ring/50 min-w-0 flex-1 truncate rounded-lg px-2.5 text-left outline-none focus-visible:ring-3"
        onClick={onPress}
      >
        {name}
      </button>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={t("dock.closeTab", { title: name })}
        onClick={onClose}
      >
        <XIcon aria-hidden />
      </Button>
    </li>
  );
};

const HistoryMenu = ({
  onChoose,
}: {
  readonly onChoose: (chatId: string) => void;
}) => {
  const t = useTranslations("Agent");
  const { userId, workspaceId } = useAgentPanel();
  const [open, setOpen] = useState(false);
  const chats = useRecentChats(workspaceId, userId);
  const now = useNow();

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("dock.history")}
          />
        }
      >
        <HistoryIcon aria-hidden />
      </PopoverTrigger>
      <PopoverContent align="end" side="top" className="w-80">
        <PopoverTitle>{t("dock.history")}</PopoverTitle>
        {chats.length === 0 ? (
          <p className="text-muted-foreground px-3 pb-3 text-sm">
            {t("dock.historyEmpty")}
          </p>
        ) : (
          <ul className="max-h-96 overflow-y-auto">
            {chats.map((chat) => (
              <li key={chat.conversationId}>
                <button
                  type="button"
                  className={cn(chatRowClass, "rounded-md px-3 py-2")}
                  onClick={() => {
                    setOpen(false);
                    onChoose(chat.conversationId);
                  }}
                >
                  <ChatRowContent chat={chat} now={now} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
};

/**
 * The agent's place at the bottom bar's end (DESIGN.md, "The agent"):
 * each chat open in the panel as a tab, **Agent** (a new chat in the
 * panel, or hides it while it shows; ⌘J), **History**, and the floating
 * panel over the page, open across the workspace's pages.
 */
export const AgentDock = () => {
  const t = useTranslations("Agent");
  const router = useRouter();
  const workspaceHref = useWorkspaceHref();
  const panel = useAgentPanel();
  const hint = useShortcutHint(agentPanelKey);
  const { state, update, workspaceId } = panel;

  // Whether a chat's keys act on the panel or the page.
  useEffect(followAgentSurface, []);

  useShortcut(
    agentPanelKey,
    () => {
      update(toggleAgent);
    },
    { description: t("dock.toggle"), when: () => panel.allowed }
  );

  if (!panel.allowed) {
    return null;
  }

  const { shown } = state;

  const close = (chatId: string) => {
    update((current) => closeChat(current, chatId));
  };

  const fullPage = (chatId: string) => {
    close(chatId);
    router.push(
      workspaceHref(
        workspaceId,
        chatId === newChat ? "/agent" : `/agent/${chatId}`
      )
    );
  };

  const hide = () => {
    update(minimize);
  };

  return (
    <>
      {state.tabs.length === 0 ? null : (
        <ul
          aria-label={t("dock.tabs")}
          className="hidden min-w-0 items-center gap-1 md:flex"
        >
          {state.tabs.map((tab) => (
            <PanelTab
              key={tab}
              chatId={tab}
              shown={tab === shown}
              onClose={() => {
                close(tab);
              }}
              onPress={() => {
                update((current) => pressTab(current, tab));
              }}
            />
          ))}
        </ul>
      )}
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={shown !== null}
              aria-keyshortcuts={hint.ariaKeyshortcuts}
              onClick={() => {
                update(toggleAgent);
              }}
            />
          }
        >
          <BotIcon aria-hidden />
          {t("dock.agent")}
        </TooltipTrigger>
        <TooltipContent>
          {t("dock.toggle")} {hint.text}
        </TooltipContent>
      </Tooltip>
      <HistoryMenu
        onChoose={(chatId) => {
          update((current) => openChat(current, chatId));
        }}
      />
      {shown === newChat ? (
        <NewChatPanel
          onClose={() => {
            close(newChat);
          }}
          onFullPage={() => {
            fullPage(newChat);
          }}
          onMinimize={hide}
        />
      ) : null}
      {shown === null || shown === newChat ? null : (
        <ChatPanel
          key={shown}
          chatId={shown}
          onClose={() => {
            close(shown);
          }}
          onDeleted={() => {
            close(shown);
          }}
          onFullPage={() => {
            fullPage(shown);
          }}
          onMinimize={hide}
        />
      )}
    </>
  );
};
