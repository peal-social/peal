import { describe, it } from "@effect/vitest";
import { DateTime, Effect, Option } from "effect";
import { Command, Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Select, SelectEvents } from "effect/ui/kit";
import { Locator } from "effect/ui/testing";
import { TooltipTrigger, TooltipTriggerEvents } from "peal-ui/effect/overlays/tooltip-trigger";
import { AgentUI } from "#api/domain-ui.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AgentChatList, AgentChatListEvents, AgentPage } from "#pages/agent.ts";
import { AppRoute } from "#routes.ts";
import { AgentNewChat, AgentNewChatMsg } from "#shell/context-lists.ts";

const tr = createTranslator("en");
const wsId = "ws_00000000000000000000000000000001";
const userId = "user_00000000000000000000000000000001";

const history = {
  cursor: 1,
  state: Option.some({
    listed: [
      {
        conversationId: "conv_launch",
        lastMessageAt: DateTime.nowUnsafe(),
        starred: false,
        title: "Launch week drafts",
      },
    ],
  }),
};

const toAgentHome = Router.push(
  AppRoute,
  AppRoute.WorkspaceAgent({ params: { workspaceId: wsId } }),
).pipe(Command.asNoop);

describe("AgentChatList in the contextual sidebar and the drawer", () => {
  it.effect(
    "the sidebar's New chat is the header's compose button: it tells AgentNewChat and goes to the new chat",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(AgentChatList, {
          chatId: "conv_launch",
          locale: "en",
          surface: "sidebar",
          userId,
          workspaceId: wsId,
        });

        scene.loaded("history", history as never);
        scene
          .expect(Locator.attr("data-slot", "context-title"))
          .toHaveText(tr.t("WorkspaceShell.pages.agent"));
        // The open chat's row is the current one.
        scene
          .expect(HtmlLocator.role("link", { name: /^Launch week drafts/u }))
          .toHaveAttribute("aria-current", "page");
        scene.expect(HtmlLocator.role("list", { name: tr.t("Agent.groups.today") })).toExist();

        scene
          .childEmit(TooltipTrigger, "agent-new-chat", TooltipTriggerEvents.Pressed())
          .sent(AgentNewChat, AgentNewChatMsg.Requested())
          .emitted(AgentChatListEvents.Followed())
          .expectExact(toAgentHome)
          .resolve(Router.Push, "navigated");
      }),
  );

  it.effect(
    "the drawer starts with a New chat row; a chosen chat closes it; deleting the open chat goes to the new chat",
    () =>
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(AgentChatList, {
          chatId: "conv_launch",
          locale: "en",
          surface: "drawer",
          userId,
          workspaceId: wsId,
        });

        scene.loaded("history", history as never);
        // No header row in the drawer: the drawer has the title.
        scene.expect(Locator.attr("data-slot", "context-title")).toBeAbsent();

        scene
          .click(HtmlLocator.role("link", { name: /^Launch week drafts/u }))
          .emitted(AgentChatListEvents.Followed());

        scene
          .click(
            Locator.inside(
              HtmlLocator.role("listitem"),
              HtmlLocator.role("button", { name: tr.t("Agent.menu.delete") }),
            ),
          )
          .expect(HtmlLocator.role("alertdialog", { name: tr.t("Agent.menu.deleteTitle") }))
          .toExist();

        scene
          .click(
            Locator.inside(
              HtmlLocator.role("alertdialog"),
              HtmlLocator.role("button", { name: tr.t("Agent.menu.deleteConfirm") }),
            ),
          )
          .expectHas(AgentUI.DeleteConversation)
          .resolve(AgentUI.DeleteConversation, { _tag: "CommandDone" } as never)
          .expectExact(toAgentHome)
          .resolve(Router.Push, "navigated");
      }),
  );
});

describe("AgentPage hears the chat list's New chat", () => {
  it.effect("starts over with an empty composer; the ⌘J panel keeps its draft", () =>
    Effect.gen(function* () {
      const page = yield* HtmlScene.make(AgentPage, {
        chatId: null,
        locale: "en",
        userId,
        workspaceId: wsId,
      });
      const composer = HtmlLocator.role("textbox", { name: tr.t("Agent.composerLabel") });

      page.keepPending("history").keepPending("personalSkills").keepPending("workspaceSkills");
      page.shared(AgentNewChat, 0);
      page.fire(composer, "input", { value: "Draft three posts" });
      page.expect(composer).toHaveValue("Draft three posts");
      page.shared(AgentNewChat, 1);
      page.expect(composer).toHaveValue("");

      const panel = yield* HtmlScene.make(AgentPage, {
        chatId: null,
        compact: true,
        locale: "en",
        userId,
        workspaceId: wsId,
      });
      const field = HtmlLocator.role("textbox", { name: tr.t("Agent.composerLabel") });

      panel.keepPending("history").keepPending("personalSkills").keepPending("workspaceSkills");
      panel.shared(AgentNewChat, 0);
      panel.fire(field, "input", { value: "Keep me" });
      panel.shared(AgentNewChat, 1);
      panel.expect(field).toHaveValue("Keep me");
    }),
  );

  it.effect("compact panel switches chats with uiSelect (no native select)", () =>
    Effect.gen(function* () {
      const panel = yield* HtmlScene.make(AgentPage, {
        chatId: null,
        compact: true,
        locale: "en",
        userId,
        workspaceId: wsId,
      });

      panel
        .loaded("history", history as never)
        .keepPending("personalSkills")
        .keepPending("workspaceSkills");
      panel.expect(Locator.tag("select")).toBeAbsent();
      panel.expect(HtmlLocator.role("combobox", { name: tr.t("Agent.menu.switch") })).toExist();
      panel.childEmit(
        Select,
        "agent-compact-chat-switch",
        SelectEvents.RequestedOpen({ reason: "trigger-press" }),
      );
      panel.expect(HtmlLocator.role("option", { name: "Launch week drafts" })).toExist();
      panel.childEmit(
        Select,
        "agent-compact-chat-switch",
        SelectEvents.Picked({ reason: "item-press", value: "" }),
      );
      panel.expect(HtmlLocator.role("option", { name: "Launch week drafts" })).toBeAbsent();
    }),
  );
});
