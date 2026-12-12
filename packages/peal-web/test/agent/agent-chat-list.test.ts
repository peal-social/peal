import { describe, expect, it } from "@effect/vitest";
import { DateTime, Effect, Layer, Option, Schema, Stream } from "effect";
import { Command, Component, Query, Router, UiSchema } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Menu, MenuEvents, Select, SelectEvents } from "effect/ui/kit";
import { Locator, TestHost } from "effect/ui/testing";
import { AgentUI } from "#api/domain-ui.ts";
import { createTranslator } from "#i18n/translator.ts";
import { AgentChatList, AgentChatListEvents, AgentPage } from "#pages/agent.ts";
import { AppRoute } from "#routes.ts";
import { AgentNewChat, AgentNewChatMsg } from "#shell/context-lists.ts";

const tr = createTranslator("en");
const wsId = "ws_00000000000000000000000000000001";
const userId = "user_00000000000000000000000000000001";

const historyWith = (
  listed: ReadonlyArray<{
    readonly conversationId: string;
    readonly lastMessageAt: DateTime.Utc;
    readonly starred: boolean;
    readonly title: string;
  }>,
) => ({
  cursor: 1,
  state: Option.some({ listed }),
});

const history = historyWith([
  {
    conversationId: "conv_launch",
    lastMessageAt: DateTime.nowUnsafe(),
    starred: false,
    title: "Launch week drafts",
  },
]);

const toAgentHome = Router.push(
  AppRoute,
  AppRoute.WorkspaceAgent({ params: { workspaceId: wsId } }),
).pipe(Command.asNoop);

describe("AgentChatList in the contextual sidebar and the drawer", () => {
  it.effect(
    "the sidebar's New chat tells AgentNewChat and navigates without emitting drawer Followed; each row uses a single scoped ⋯ menu with Star/Unstar",
    () =>
      Effect.gen(function* () {
        const now = DateTime.nowUnsafe();
        const scene = yield* HtmlScene.make(AgentChatList, {
          chatId: "conv_launch",
          locale: "en",
          surface: "sidebar",
          userId,
          workspaceId: wsId,
        });

        scene.loaded(
          "history",
          historyWith([
            {
              conversationId: "conv_launch",
              lastMessageAt: now,
              starred: true,
              title: "Launch week drafts",
            },
            {
              conversationId: "conv_replies",
              lastMessageAt: now,
              starred: false,
              title: "Answer comments",
            },
          ]) as never,
        );
        scene
          .expect(Locator.attr("data-slot", "context-title"))
          .toHaveText(tr.t("WorkspaceShell.pages.agent"));
        // The open chat's row is the current one.
        scene
          .expect(HtmlLocator.role("link", { name: /^Launch week drafts/u }))
          .toHaveAttribute("aria-current", "page");
        scene.expect(HtmlLocator.role("list", { name: tr.t("Agent.groups.today") })).toExist();

        // Inline Star/Rename/Delete buttons are consolidated into a single scoped ⋯ menu per row.
        scene.expect(HtmlLocator.role("button", { name: tr.t("Agent.menu.star") })).toBeAbsent();
        scene.expect(HtmlLocator.role("button", { name: tr.t("Agent.menu.rename") })).toBeAbsent();
        scene.expect(HtmlLocator.role("button", { name: tr.t("Agent.menu.delete") })).toBeAbsent();

        const starredMenuBtn = HtmlLocator.role("button", {
          name: tr.t("Agent.menu.moreActionsFor", { title: "Launch week drafts" }),
        });
        const unstarredMenuBtn = HtmlLocator.role("button", {
          name: tr.t("Agent.menu.moreActionsFor", { title: "Answer comments" }),
        });

        scene.expect(starredMenuBtn).toExist();
        scene.expect(unstarredMenuBtn).toExist();

        // Starred chat menu reflects starred state ("Remove from favourites").
        scene.childEmit(
          Menu,
          "chat-menu-conv_launch",
          MenuEvents.RequestedOpen({ reason: "trigger-press", triggerId: null }),
        );
        scene.expect(HtmlLocator.role("menuitem", { name: tr.t("Agent.menu.unstar") })).toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: tr.t("Agent.menu.rename") })).toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: tr.t("Agent.menu.delete") })).toExist();

        // Unstarred chat menu offers "Favourite".
        scene.childEmit(
          Menu,
          "chat-menu-conv_replies",
          MenuEvents.RequestedOpen({ reason: "trigger-press", triggerId: null }),
        );
        scene.expect(HtmlLocator.role("menuitem", { name: tr.t("Agent.menu.star") })).toExist();

        // Clicking New chat in sidebar tells AgentNewChat and goes to agent home without emitting Followed.
        scene
          .click(HtmlLocator.role("button", { name: tr.t("Agent.newChat") }))
          .sent(AgentNewChat, AgentNewChatMsg.Requested())
          .expectExact(toAgentHome)
          .resolve(Router.Push, "navigated");
      }),
  );

  it.effect(
    "the drawer ignores modified link clicks, closes on plain click or active chat deletion, and tells AgentNewChat when deleting the open chat",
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

        const chatLink = HtmlLocator.role("link", { name: /^Launch week drafts/u });

        // Modified / non-primary clicks on drawer chat links must NOT close the drawer.
        scene.fire(chatLink, "click", { button: 0, meta: true }).expectIgnored();
        scene.fire(chatLink, "click", { button: 0, ctrl: true }).expectIgnored();
        scene.fire(chatLink, "click", { button: 1 }).expectIgnored();

        // Plain primary click closes the drawer.
        scene.click(chatLink).emitted(AgentChatListEvents.Followed());

        // New chat in drawer emits Followed.
        scene
          .click(HtmlLocator.role("button", { name: tr.t("Agent.newChat") }))
          .sent(AgentNewChat, AgentNewChatMsg.Requested())
          .emitted(AgentChatListEvents.Followed())
          .expectExact(toAgentHome)
          .resolve(Router.Push, "navigated");

        // Deleting the open chat via its ⋯ menu asks first, then resets AgentNewChat,
        // closes the drawer (Followed), and navigates to the new chat.
        scene
          .childEmit(Menu, "chat-menu-conv_launch", MenuEvents.Picked({ value: "delete" }))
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
          .sent(AgentNewChat, AgentNewChatMsg.Requested())
          .emitted(AgentChatListEvents.Followed())
          .expectExact(toAgentHome)
          .resolve(Router.Push, "navigated");
      }),
  );

  it.effect(
    "hands keyboard focus to the next chat, previous chat, or New chat when deleting rows in the sidebar",
    () =>
      Effect.gen(function* () {
        const now = DateTime.nowUnsafe();
        const scene = yield* HtmlScene.make(AgentChatList, {
          chatId: "conv_first",
          locale: "en",
          surface: "sidebar",
          userId,
          workspaceId: wsId,
        });

        scene.loaded(
          "history",
          historyWith([
            { conversationId: "conv_first", lastMessageAt: now, starred: false, title: "First" },
            { conversationId: "conv_second", lastMessageAt: now, starred: false, title: "Second" },
            { conversationId: "conv_third", lastMessageAt: now, starred: false, title: "Third" },
          ]) as never,
        );

        // Delete First (currently open) -> sends AgentNewChat, pushes agent home, focuses Second.
        scene.childEmit(Menu, "chat-menu-conv_first", MenuEvents.Picked({ value: "delete" }));
        const afterFirst = scene
          .click(
            Locator.inside(
              HtmlLocator.role("alertdialog"),
              HtmlLocator.role("button", { name: tr.t("Agent.menu.deleteConfirm") }),
            ),
          )
          .expectHas(AgentUI.DeleteConversation)
          .resolve(AgentUI.DeleteConversation, { _tag: "CommandDone" } as never)
          .sent(AgentNewChat, AgentNewChatMsg.Requested())
          .expectHas(Router.Push)
          .expectHas(HtmlCommand.Focus);

        const firstFocus = afterFirst.pending.find(
          (entry) => entry.command.name === HtmlCommand.Focus.name,
        );
        expect(firstFocus?.command.args).toMatchObject({
          ref: { key: "AgentChatRowLink[conv_second]" },
        });
        afterFirst.resolve(Router.Push, "navigated").resolve(HtmlCommand.Focus, { found: true });

        // Now only [Second, Third] remain; deleting last (Third) focuses previous (Second).
        scene.loaded(
          "history",
          historyWith([
            { conversationId: "conv_second", lastMessageAt: now, starred: false, title: "Second" },
            { conversationId: "conv_third", lastMessageAt: now, starred: false, title: "Third" },
          ]) as never,
        );
        scene.childEmit(Menu, "chat-menu-conv_third", MenuEvents.Picked({ value: "delete" }));
        const afterThird = scene
          .click(
            Locator.inside(
              HtmlLocator.role("alertdialog"),
              HtmlLocator.role("button", { name: tr.t("Agent.menu.deleteConfirm") }),
            ),
          )
          .expectHas(AgentUI.DeleteConversation)
          .resolve(AgentUI.DeleteConversation, { _tag: "CommandDone" } as never);

        const thirdFocus = afterThird.pending.find(
          (entry) => entry.command.name === HtmlCommand.Focus.name,
        );
        expect(thirdFocus?.command.args).toMatchObject({
          ref: { key: "AgentChatRowLink[conv_second]" },
        });
        afterThird.resolve(HtmlCommand.Focus, { found: true });

        // Deleting the last remaining chat (Second) focuses the New chat button.
        scene.loaded(
          "history",
          historyWith([
            { conversationId: "conv_second", lastMessageAt: now, starred: false, title: "Second" },
          ]) as never,
        );
        scene.childEmit(Menu, "chat-menu-conv_second", MenuEvents.Picked({ value: "delete" }));
        const afterLast = scene
          .click(
            Locator.inside(
              HtmlLocator.role("alertdialog"),
              HtmlLocator.role("button", { name: tr.t("Agent.menu.deleteConfirm") }),
            ),
          )
          .expectHas(AgentUI.DeleteConversation)
          .resolve(AgentUI.DeleteConversation, { _tag: "CommandDone" } as never);

        const lastFocus = afterLast.pending.find(
          (entry) => entry.command.name === HtmlCommand.Focus.name,
        );
        expect(lastFocus?.command.args).toMatchObject({ ref: { name: "AgentNewChatButton" } });
        afterLast.resolve(HtmlCommand.Focus, { found: true });
      }),
  );

  it("closes sidebar delete confirmation dialog when the sidebar collapses or narrows below 880px", async () => {
    const listeners = new Set<(event: MediaQueryListEvent) => void>();
    const fakeMediaQuery = {
      addEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) => {
        listeners.add(cb);
      },
      matches: true,
      removeEventListener: (_type: string, cb: (event: MediaQueryListEvent) => void) => {
        listeners.delete(cb);
      },
    };
    const originalMatchMedia = globalThis.matchMedia;

    Object.defineProperty(globalThis, "matchMedia", {
      configurable: true,
      value: () => fakeMediaQuery,
    });

    try {
      await Effect.gen(function* () {
        const layer = Layer.mergeAll(
          Router.memory({ routes: AppRoute, url: `/${wsId}/agent/conv_launch` }),
          AgentUI.History.toLayer(Effect.succeed(() => Stream.make(history) as never)),
          AgentUI.DeleteConversation.toLayer(Effect.succeed(() => Effect.void as never)),
          AgentUI.RenameConversation.toLayer(Effect.succeed(() => Effect.void as never)),
          AgentUI.StarConversation.toLayer(Effect.succeed(() => Effect.void as never)),
        ).pipe(Layer.provideMerge(Query.layer()));

        const Host = Html.component({
          message: UiSchema.TaggedEnum({}),
          model: Schema.Struct({}),
          name: "TestAgentChatListHost",
          props: Schema.Struct({ sidebarCollapsed: Schema.Boolean }),
        }).make({
          init: () => ({}),
          update: {},
          view: (h) =>
            AgentNewChat(h, {
              key: "agent-new-chat",
              props: {},
              view: () =>
                AgentChatList(h, {
                  key: "agent-chat-list",
                  props: {
                    chatId: "conv_launch",
                    locale: "en",
                    sidebarCollapsed: h.props.sidebarCollapsed,
                    surface: "sidebar",
                    userId,
                    workspaceId: wsId,
                  },
                }),
            }),
        });

        const play = yield* HtmlPlay.make(Component.provide(Host, layer), {
          sidebarCollapsed: false,
        });

        const menuBtn = HtmlLocator.role("button", {
          name: tr.t("Agent.menu.moreActionsFor", { title: "Launch week drafts" }),
        });
        const confirmDialog = HtmlLocator.role("alertdialog", {
          name: tr.t("Agent.menu.deleteTitle"),
        });

        // Open delete dialog, then collapse sidebar -> closes and stays closed on expand.
        yield* play.click(menuBtn);
        yield* play.click(HtmlLocator.role("menuitem", { name: tr.t("Agent.menu.delete") }));
        yield* play.expect(confirmDialog).toExist();
        play.root.setProps({ sidebarCollapsed: true });
        yield* play.expect(confirmDialog).toBeAbsent();
        play.root.setProps({ sidebarCollapsed: false });
        yield* play.expect(confirmDialog).toBeAbsent();

        // Open delete dialog again, then narrow viewport <= 880px -> closes automatically.
        yield* play.click(menuBtn);
        yield* play.click(HtmlLocator.role("menuitem", { name: tr.t("Agent.menu.delete") }));
        yield* play.expect(confirmDialog).toExist();
        fakeMediaQuery.matches = false;
        for (const listener of listeners) {
          listener({ matches: false } as MediaQueryListEvent);
        }
        yield* play.expect(confirmDialog).toBeAbsent();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped, Effect.runPromise);
    } finally {
      Object.defineProperty(globalThis, "matchMedia", {
        configurable: true,
        value: originalMatchMedia,
      });
    }
  });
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
      // Full-page expand lives in the floating drawer header (shell.ts), never duplicated here.
      panel.expect(HtmlLocator.role("link", { name: tr.t("Agent.panel.fullPage") })).toBeAbsent();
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

  it.effect("compact panel renders picked skills with uiAgentComposerPill", () =>
    Effect.gen(function* () {
      const panel = yield* HtmlScene.make(AgentPage, {
        chatId: null,
        compact: true,
        locale: "en",
        userId,
        workspaceId: wsId,
      });
      const field = HtmlLocator.role("textbox", { name: tr.t("Agent.composerLabel") });

      panel
        .loaded("history", history as never)
        .loaded("personalSkills", {
          cursor: 1,
          state: Option.some({
            skills: [
              {
                instructions: "Write concise launch summaries.",
                name: "launch-brief",
                scope: "personal" as const,
                skillId: "skl_compact_01",
              },
            ],
          }),
        } as never)
        .loaded("workspaceSkills", { cursor: 1, state: Option.none() } as never);

      panel.fire(field, "input", { value: "/launch" });
      panel.click(HtmlLocator.role("button", { name: "launch-brief" }));
      panel.expect(Locator.attr("data-slot", "agent-composer-pill")).toHaveCount(1);
      panel.expect(Locator.attr("data-slot", "agent-composer-pill-remove")).toHaveCount(1);
      panel.click(
        HtmlLocator.role("button", {
          name: tr.t("Agent.add.removeSkill", { name: "launch-brief" }),
        }),
      );
      panel.expect(Locator.attr("data-slot", "agent-composer-pill")).toBeAbsent();
    }),
  );
});
