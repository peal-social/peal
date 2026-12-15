import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Query, Router, UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import {
  HtmlLocator,
  HtmlPlay,
  TestGlobalEvents,
  TestImages,
  TestMediaQueries,
} from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { MemberApi as NotificationsApi } from "peal-domain-notifications/MemberApi.api";
import { NoticeId } from "peal-domain-notifications/Notice/Notice.id";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { App, defaultRoute } from "../src/App.ts";
import { AuthProvider } from "../src/auth/AuthProvider.ts";
import { OfflineAuthCommandsLayer, VerifySessionCommand } from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
import { AppShell } from "../src/shell/AppShell.ts";
import { DESKTOP_SIDEBAR_QUERY, SidebarDrawerTrigger } from "../src/shell/Navigation.ts";
import { ShellUiProvider, ThemeProvider } from "../src/shell/providers.ts";
import {
  DEFAULT_SIDEBAR_CONFIG,
  moveSidebarItemInGroup,
  normalizeSidebarConfig,
  setSidebarItemVisible,
  stepSidebarItemInGroup,
} from "../src/shell/sections.ts";
import { OfflineConnectCommandsLayer } from "../src/sync/connect.ts";
import { NotificationsUI } from "../src/sync/domain.ts";
import {
  DefaultTestWorkspaceDomainsLayer,
  makeTestWorkspaceDomainsLayer,
} from "../src/sync/workspace-layers.ts";
import {
  Dialog,
  DialogBackdrop,
  DialogPopup,
  DialogTitle,
  DialogViewport,
} from "../src/ui/dialog.ts";
import { ResizeHandleSurface } from "../src/ui/resize-handle.ts";
import { PealToastViewport, ToastProvider } from "../src/ui/toast.ts";

const DefaultTestDomainsAndConnectLayer = Layer.merge(
  DefaultTestWorkspaceDomainsLayer,
  OfflineConnectCommandsLayer,
);

const StubNotificationsUiLayer = Layer.merge(
  Query.layer(),
  NotificationsUI.layer.pipe(
    Layer.provide(
      Layer.succeed(NotificationsApi.Client, {
        Choices: {
          snapshot: () => Effect.succeed({ state: null, cursor: 0 }),
          watch: () => Stream.never,
        },
        ChoosePreferences: () => Effect.die("unused in shell test"),
        List: () => Effect.succeed({ entries: [], more: false, cursor: null }),
        Unread: () => Effect.succeed({ count: 0 }),
        MarkRead: () => Effect.undefined,
        MarkAllRead: () => Effect.undefined,
      } as never),
    ),
  ),
);

const SignedInTestAuthLayer = Layer.merge(
  OfflineAuthCommandsLayer,
  VerifySessionCommand.toLayer(() =>
    Effect.succeed({
      _tag: "Authenticated" as const,
      user: {
        id: "user-shell-test",
        email: "shell@example.com",
        name: "Shell Tester",
        image: "https://cdn.example.com/shell-avatar.png",
        impersonatedBy: null,
      },
    }),
  ),
);

describe("peal-web AppShell, routing, and Command Palette", () => {
  beforeEach(() => {
    if (typeof globalThis.localStorage !== "undefined") {
      globalThis.localStorage.removeItem("peal.sidebarCollapsed");
      globalThis.localStorage.removeItem("peal.sidebarConfig");
      globalThis.localStorage.removeItem("peal.railExpanded");
      globalThis.localStorage.removeItem("peal:session-hint");
    }
  });

  afterEach(() => {
    if (typeof globalThis.localStorage !== "undefined") {
      globalThis.localStorage.removeItem("peal.sidebarCollapsed");
      globalThis.localStorage.removeItem("peal.sidebarConfig");
      globalThis.localStorage.removeItem("peal.railExpanded");
      globalThis.localStorage.removeItem("peal:session-hint");
    }
  });

  it("redirects /, /:workspace/drafts, and /:workspace/calendar into WorkspacePosts and resolves unknown paths to NotFound", () => {
    const rootResolved = AppRoute.resolve("/");
    expect(Option.isSome(rootResolved)).toBe(true);
    if (Option.isSome(rootResolved)) {
      expect(rootResolved.value.redirected).toBe(true);
      expect(rootResolved.value.route._tag).toBe("WorkspacePosts");
    }

    const draftsResolved = AppRoute.resolve("/studio/drafts");
    expect(Option.isSome(draftsResolved)).toBe(true);
    if (Option.isSome(draftsResolved)) {
      expect(draftsResolved.value.redirected).toBe(true);
      expect(draftsResolved.value.route._tag).toBe("WorkspacePosts");
      if (draftsResolved.value.route._tag === "WorkspacePosts") {
        expect(draftsResolved.value.route.search.view).toBe("drafts");
      }
    }

    const calendarResolved = AppRoute.resolve("/studio/calendar?view=week&date=2026-06-15");
    expect(Option.isSome(calendarResolved)).toBe(true);
    if (Option.isSome(calendarResolved)) {
      expect(calendarResolved.value.redirected).toBe(true);
      expect(calendarResolved.value.route._tag).toBe("WorkspacePosts");
      if (calendarResolved.value.route._tag === "WorkspacePosts") {
        expect(calendarResolved.value.route.search.layout).toBe("calendar");
        expect(calendarResolved.value.route.search.calView).toBe("week");
        expect(calendarResolved.value.route.search.date).toBe("2026-06-15");
      }
    }

    const calendarNewParam = AppRoute.resolve("/studio/calendar?calView=week&date=2026-06-15");
    expect(Option.isSome(calendarNewParam)).toBe(true);
    if (Option.isSome(calendarNewParam)) {
      expect(calendarNewParam.value.redirected).toBe(true);
      if (calendarNewParam.value.route._tag === "WorkspacePosts") {
        expect(calendarNewParam.value.route.search.calView).toBe("week");
      }
    }

    const unknownResolved = AppRoute.resolve("/studio/unknown/extra");
    expect(Option.isSome(unknownResolved)).toBe(true);
    if (Option.isSome(unknownResolved)) {
      expect(unknownResolved.value.route._tag).toBe("NotFound");
    }
  });

  it.effect(
    "renders standalone callback and NotFound routes without mounting workspace chrome",
    () =>
      Effect.gen(function* () {
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Page not found" }))
            .toHaveText("Page not found");
          yield* play
            .expect(HtmlLocator.role("navigation", { name: "Main navigation" }))
            .toHaveCount(0);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/studio/unknown/extra" }),
            OfflineAuthCommandsLayer,
            DefaultTestDomainsAndConnectLayer,
          ]),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
          yield* play
            .expect(HtmlLocator.role("heading", { name: "Connection could not be completed" }))
            .toHaveText("Connection could not be completed");
          yield* play
            .expect(HtmlLocator.role("navigation", { name: "Main navigation" }))
            .toHaveCount(0);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Router.memory({ routes: AppRoute, url: "/connect/instagram/callback" }),
            OfflineAuthCommandsLayer,
            DefaultTestDomainsAndConnectLayer,
          ]),
        );
      }),
  );

  it.effect(
    "opens Command Palette with Cmd+K, fuzzy searches with valid listbox ARIA and live empty status, and navigates cleanly",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, { route: defaultRoute });

        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");

        // Open Command Palette via Cmd+K
        yield* play.press("k", { meta: true });
        const input = HtmlLocator.role("combobox", { name: "Command palette" });
        const listbox = HtmlLocator.role("listbox", { name: "Command palette" });
        yield* play.expect(input).toHaveValue("");
        yield* play.expect(listbox).toHaveCount(1);

        // Unmatched query announces empty state via mounted live status region
        yield* play.type(input, "zzzznotfound");
        yield* play.expect(HtmlLocator.role("status")).toHaveText("No matching commands");

        // Replace query and fuzzy search for Channels — flat options sit directly in listbox
        yield* play.type(input, "chan");
        const listboxNode = play.root.get(listbox);
        expect(listboxNode._tag).toBe("Element");
        if (listboxNode._tag === "Element") {
          expect(listboxNode.children.length).toBeGreaterThan(0);
          for (const child of listboxNode.children) {
            expect(child._tag === "Element" && child.attrs["role"]).toBe("option");
          }
        }

        const goChannels = HtmlLocator.role("option", {
          name: /Go to Connections/u,
        });
        yield* play.click(goChannels);

        // Route updates cleanly to Connections
        yield* play
          .expect(HtmlLocator.role("heading", { name: "Connections" }))
          .toHaveText("Connections");

        // Rapid reopen resets query cleanly via paletteOpenSeq, and Escape closes it
        yield* play.press("k", { meta: true });
        yield* play.expect(input).toHaveValue("");
        yield* play.keydown(input, "Escape");
        yield* play.expect(input).toHaveCount(0);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
          SignedInTestAuthLayer,
          DefaultTestDomainsAndConnectLayer,
        ]),
      ),
  );

  it.effect(
    "handles g-sequences, ignores unrelated keys or typing inside inputs, and opens workspace menu actions",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, { route: defaultRoute });

        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");

        // Posts mounts contextual desktop sidebar + resize separator without Calendar/Drafts links or Agent header pill
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("separator", { name: "Resize sidebar" }))
          .toHaveCount(1);
        yield* play.expect(HtmlLocator.role("link", { name: "Drafts" })).toHaveCount(0);
        yield* play.expect(HtmlLocator.role("link", { name: "Calendar" })).toHaveCount(0);
        yield* play.expect(HtmlLocator.role("button", { name: "Agent" })).toHaveCount(0);
        yield* play
          .expect(HtmlLocator.role("button", { name: "Switch color theme" }))
          .toHaveCount(0);

        // Unrelated sequence does not navigate
        yield* play.press("g");
        yield* play.press("z");
        yield* play.expectIgnored();
        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");

        // Valid g then i sequence navigates to Inbox and hides the secondary desktop sidebar
        yield* play.press("g");
        yield* play.press("i");
        yield* play.expect(HtmlLocator.role("heading", { name: "Inbox" })).toHaveText("Inbox");
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(0);
        yield* play
          .expect(HtmlLocator.role("separator", { name: "Resize sidebar" }))
          .toHaveCount(0);

        // Agent also renders without the secondary desktop sidebar
        yield* play.press("g");
        yield* play.press("a");
        yield* play.expect(HtmlLocator.role("heading", { name: "Agent" })).toHaveText("Agent");
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(0);

        // Typing g then p inside Command Palette input does not trigger navigation sequence
        yield* play.press("k", { meta: true });
        const input = HtmlLocator.role("combobox", { name: "Command palette" });
        yield* play.type(input, "gp");
        yield* play.keydown(input, "Escape");
        yield* play.expect(HtmlLocator.role("heading", { name: "Agent" })).toHaveText("Agent");

        // Top workspace menu owns Workspace settings and Switch workspace (no user email or Sign out)
        yield* play.click(HtmlLocator.role("button", { name: "Workspace menu" }));
        yield* play
          .expect(HtmlLocator.role("menuitem", { name: "Workspace settings" }))
          .toHaveCount(1);
        yield* play.expect(HtmlLocator.role("group", { name: "Switch workspace" })).toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("menuitem", { name: "Peal Studio" }))
          .toHaveAttribute("aria-current", "true");
        yield* play.expect(HtmlLocator.role("menuitem", { name: "Sign out" })).toHaveCount(0);

        // Bottom Account avatar is the single bottom-left trigger (no separate Peal help button), renders initials fallback before image loads, displays the user picture once loaded, and owns Preferences, Notifications, Help resources, and Sign out
        const accountButton = HtmlLocator.role("button", { name: "Account menu" });
        yield* play.expect(accountButton).toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("button", { name: "Help and resources" }))
          .toHaveCount(0);
        yield* play.expect(Locator.inside(accountButton, Locator.text("ST"))).toHaveCount(1);
        yield* TestImages.load({ src: "https://cdn.example.com/shell-avatar.png" });
        yield* TestHost.settle;
        yield* play.expect(Locator.inside(accountButton, Locator.tag("img"))).toHaveAttributes({
          src: "https://cdn.example.com/shell-avatar.png",
          alt: "Shell Tester",
        });
        yield* play.click(accountButton);
        yield* play.expect(Locator.text("Shell Tester")).toHaveCount(1);
        yield* play.expect(Locator.text("shell@example.com")).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("menuitem", { name: "Preferences" })).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("menuitem", { name: "Notifications" })).toHaveCount(1);
        const docsItem = HtmlLocator.role("menuitem", { name: "Docs" });
        yield* play.expect(docsItem).toHaveAttributes({
          href: "https://docs.peal.social",
          target: "_blank",
          rel: "noopener noreferrer",
        });
        yield* play.expect(HtmlLocator.role("menuitem", { name: "Status" })).toHaveAttributes({
          href: "https://status.peal.social",
          target: "_blank",
        });
        yield* play.expect(HtmlLocator.role("menuitem", { name: "Support" })).toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("menuitem", { name: "Discord community" }))
          .toHaveAttributes({ href: "https://discord.gg/VBZ5pPT9ss", target: "_blank" });
        yield* play.expect(HtmlLocator.role("menuitem", { name: "Changelog" })).toHaveAttributes({
          href: "https://peal.social/changelog",
          target: "_blank",
        });
        yield* play.expect(HtmlLocator.role("menuitem", { name: "Sign out" })).toHaveCount(1);

        // Clicking Preferences opens the two-pane Preferences modal (Appearance, Notifications, Interface)
        yield* play.click(HtmlLocator.role("menuitem", { name: "Preferences" }));
        yield* play.expect(HtmlLocator.role("dialog", { name: "Preferences" })).toHaveCount(1);
        const lightPrefBtn = HtmlLocator.role("button", { name: "Light" });
        const darkPrefBtn = HtmlLocator.role("button", { name: "Dark" });
        yield* play.click(lightPrefBtn);
        yield* play.expect(lightPrefBtn).toHaveAttribute("aria-pressed", "true");
        yield* play.click(darkPrefBtn);
        yield* play.expect(darkPrefBtn).toHaveAttribute("aria-pressed", "true");
        yield* play.click(HtmlLocator.role("button", { name: "Close" }));
        yield* play.expect(HtmlLocator.role("dialog", { name: "Preferences" })).toHaveCount(0);

        // Account menu -> Keyboard shortcuts opens the floating right-hand Keyboard shortcuts sheet
        yield* play.click(accountButton);
        yield* play.click(HtmlLocator.role("menuitem", { name: "Keyboard shortcuts" }));
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Keyboard shortcuts" }))
          .toHaveCount(1);
        // Live search inside the floating right-hand Keyboard shortcuts sheet filters rows cleanly
        yield* play.type(HtmlLocator.role("searchbox", { name: "Search shortcuts" }), "Select all");
        yield* play.expect(Locator.text("Select all")).toHaveCount(1);
        yield* play.expect(Locator.text("Month view")).toHaveCount(0);
        yield* play.click(HtmlLocator.role("button", { name: "Close" }));
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Keyboard shortcuts" }))
          .toHaveCount(0);

        // `?` opens the Help & resources dialog (not Shortcuts directly), and its Keyboard shortcuts button opens the floating sheet
        yield* play.press("?");
        yield* play.expect(HtmlLocator.role("dialog", { name: "Help & resources" })).toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: /Keyboard shortcuts/u }));
        yield* play.expect(HtmlLocator.role("dialog", { name: "Help & resources" })).toHaveCount(0);
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Keyboard shortcuts" }))
          .toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Close" }));

        // Account menu -> Notifications opens the global Notifications sheet, and its settings gear opens Preferences -> Notifications
        yield* play.click(accountButton);
        yield* play.click(HtmlLocator.role("menuitem", { name: "Notifications" }));
        yield* play.click(HtmlLocator.role("button", { name: "Notification settings" }));
        yield* play.expect(HtmlLocator.role("dialog", { name: "Preferences" })).toHaveCount(1);
        yield* play
          .expect(
            Locator.inside(
              HtmlLocator.role("dialog", { name: "Preferences" }),
              HtmlLocator.role("heading", { name: "Notifications" }),
            ),
          )
          .toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Close" }));
        yield* play.expect(HtmlLocator.role("dialog", { name: "Preferences" })).toHaveCount(0);

        // Sidebar omits the old bottom pinned Settings link (Workspace settings lives in the top workspace menu)
        yield* play
          .expect(
            Locator.inside(
              HtmlLocator.role("navigation", { name: "Workspace navigation" }),
              HtmlLocator.role("link", { name: "Settings" }),
            ),
          )
          .toHaveCount(0);

        // Workspace switcher menu keeps only Workspace settings & Switch workspace
        yield* play.click(HtmlLocator.role("button", { name: "Workspace menu" }));
        yield* play
          .expect(HtmlLocator.role("menuitem", { name: "Command palette" }))
          .toHaveCount(0);
        yield* play
          .expect(HtmlLocator.role("menuitem", { name: /Switch to (Light|Dark) theme/u }))
          .toHaveCount(0);
        yield* play.click(HtmlLocator.role("menuitem", { name: "Workspace settings" }));
        yield* play.expect(HtmlLocator.role("heading", { name: "General" })).toHaveText("General");
        // Settings opens its dedicated full-focus shell (hiding main rail & Home sidebar) with Back to app
        yield* play.expect(HtmlLocator.role("navigation", { name: "Settings" })).toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Main navigation" }))
          .toHaveCount(0);
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(0);
        yield* play.click(HtmlLocator.role("link", { name: "Back to app" }));
        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Main navigation" }))
          .toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(1);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          TestImages.layer,
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
          SignedInTestAuthLayer,
          DefaultTestDomainsAndConnectLayer,
        ]),
      ),
  );

  it.effect("moves focus to <main> on skip-to-content activation", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(App, { route: defaultRoute });

      const skipLink = HtmlLocator.role("link", { name: "Skip to content" });
      yield* play.click(skipLink);

      yield* play.expect(HtmlLocator.role("main")).toBeFocused();
    }).pipe(
      Effect.provide([
        TestHost.layer(),
        Router.memory({ routes: AppRoute, url: "/studio/posts" }),
        SignedInTestAuthLayer,
        DefaultTestDomainsAndConnectLayer,
      ]),
    ),
  );

  it.effect(
    "lets Cmd+K replace TabletSidebarDrawer but blocks Cmd+K over unrelated modal dialogs",
    () =>
      Effect.gen(function* () {
        const ModalCanvasMsg = UiSchema.TaggedEnum({
          SetModalOpen: { open: Schema.Boolean },
        });

        const ModalCanvas = Html.component({
          name: "ModalCanvas",
          model: Schema.Struct({ modalOpen: Schema.Boolean }),
          message: ModalCanvasMsg,
        }).make({
          init: () => ({ modalOpen: false }),
          update: {
            SetModalOpen: ($, { open }) => $.evolve({ modalOpen: open }),
          },
          view: (h, model) =>
            h.div.children(
              SidebarDrawerTrigger(h, { key: "trigger", props: {} }),
              h.button
                .attrs({ type: "button" })
                .on("click", ModalCanvasMsg.SetModalOpen({ open: true }))
                .children("Open unrelated modal"),
              Dialog(h, {
                key: "unrelated-modal",
                props: { open: model.modalOpen },
                onEmit: {
                  RequestedOpen: () => ModalCanvasMsg.SetModalOpen({ open: true }),
                  RequestedClose: () => ModalCanvasMsg.SetModalOpen({ open: false }),
                  Settled: () => undefined,
                },
                view: (dialog) =>
                  dialog
                    .portal(h.div)
                    ?.children(
                      DialogBackdrop(h, dialog),
                      DialogViewport(h, dialog).children(
                        DialogPopup(h, dialog).children(
                          DialogTitle(h, dialog).children("Confirm delete"),
                        ),
                      ),
                    ) ?? h.span.attr("aria-hidden", "true").class("hidden"),
              }),
            ),
        });

        const Harness = Html.component({
          name: "ModalIsolationHarness",
          model: Schema.Null,
          message: Schema.Never,
        }).make({
          init: () => null,
          update: ($) => $.model,
          view: (h) =>
            ToastProvider(h, {
              key: "toast",
              props: { timeout: 4000, limit: 3 },
              view: (tp) =>
                ThemeProvider(h, {
                  key: "theme",
                  view: () =>
                    ShellUiProvider(h, {
                      key: "shell-ui",
                      view: () =>
                        h.div.children(
                          AppShell(h, {
                            key: "shell",
                            props: {
                              workspace: "studio",
                              activeSection: "posts",
                              unreadInbox: false,
                            },
                            slots: {
                              main: ModalCanvas(h, { key: "canvas" }),
                            },
                          }),
                          PealToastViewport(h, tp),
                        ),
                    }),
                }),
            }),
        });

        const play = yield* HtmlPlay.make(Harness, {});

        // 1. Open TabletSidebarDrawer, then press Cmd+K (while modal is active) -> drawer closes and palette opens
        yield* play.click(HtmlLocator.role("button", { name: "Open navigation menu" }));
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Workspace navigation" }))
          .toHaveCount(1);
        yield* play.press("k", { meta: true, modal: true });
        yield* play
          .expect(HtmlLocator.role("combobox", { name: "Command palette" }))
          .toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Workspace navigation" }))
          .toHaveCount(0);

        // Close palette via Cmd+K while palette modal is active
        yield* play.press("k", { meta: true, modal: true });
        yield* play
          .expect(HtmlLocator.role("combobox", { name: "Command palette" }))
          .toHaveCount(0);

        // 2. Open unrelated modal dialog inside <main> -> Cmd+K and Cmd+/ must NOT stack over it
        yield* play.click(HtmlLocator.role("button", { name: "Open unrelated modal" }));
        yield* play.expect(HtmlLocator.role("dialog", { name: "Confirm delete" })).toHaveCount(1);
        yield* play.press("k", { meta: true, modal: true });
        yield* play.expectIgnored();
        yield* play
          .expect(HtmlLocator.role("combobox", { name: "Command palette" }))
          .toHaveCount(0);
        yield* play.press("/", { meta: true, modal: true });
        yield* play.expectIgnored();
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Keyboard shortcuts" }))
          .toHaveCount(0);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
          StubNotificationsUiLayer,
        ]),
      ),
  );

  it.effect(
    "keeps zero re-render blast radius on main canvas when opening palette, typing, toggling theme, or opening sidebar drawer",
    () =>
      Effect.gen(function* () {
        let mainCanvasRenders = 0;

        const SpyCanvas = Html.component({
          name: "SpyCanvas",
          model: Schema.Null,
          message: Schema.Never,
        }).make({
          init: () => null,
          update: ($) => $.model,
          view: (h) => {
            mainCanvasRenders += 1;
            return h.div.children(
              SidebarDrawerTrigger(h, { key: "trigger", props: {} }),
              h.h1.children("Spy Canvas"),
            );
          },
        });

        const IsolatedShell = Html.component({
          name: "IsolatedShell",
          model: Schema.Null,
          message: Schema.Never,
        }).make({
          init: () => null,
          update: ($) => $.model,
          view: (h) =>
            ToastProvider(h, {
              key: "toast",
              props: { timeout: 4000, limit: 3 },
              view: (tp) =>
                ThemeProvider(h, {
                  key: "theme",
                  view: () =>
                    AuthProvider(h, {
                      key: "auth",
                      view: () =>
                        ShellUiProvider(h, {
                          key: "shell-ui",
                          view: () =>
                            h.div.children(
                              AppShell(h, {
                                key: "shell",
                                props: {
                                  workspace: "studio",
                                  activeSection: "posts",
                                  unreadInbox: false,
                                },
                                slots: {
                                  main: SpyCanvas(h, { key: "spy" }),
                                },
                              }),
                              PealToastViewport(h, tp),
                            ),
                        }),
                    }),
                }),
            }),
        });

        const play = yield* HtmlPlay.make(IsolatedShell, {});
        expect(mainCanvasRenders).toBe(1);

        // Open Command Palette, type a query, close it
        yield* play.press("k", { meta: true });
        const input = HtmlLocator.role("combobox", { name: "Command palette" });
        yield* play.type(input, "inbox");
        yield* play.press("k", { meta: true });

        // `?` while typing is ignored; `?` toggles Help & resources and `Cmd+/` toggles floating Keyboard shortcuts
        yield* play.press("?", { editable: true });
        yield* play.expectIgnored();
        yield* play.expect(HtmlLocator.role("dialog", { name: "Help & resources" })).toHaveCount(0);
        yield* play.press("?");
        yield* play.expect(HtmlLocator.role("dialog", { name: "Help & resources" })).toHaveCount(1);
        yield* play.press("?", { modal: true });
        yield* play.expect(HtmlLocator.role("dialog", { name: "Help & resources" })).toHaveCount(0);
        yield* play.press("/", { meta: true });
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Keyboard shortcuts" }))
          .toHaveCount(1);
        yield* play.press("/", { meta: true, modal: true });
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Keyboard shortcuts" }))
          .toHaveCount(0);

        // Collapse desktop Home sidebar via `[`, hover-peek, cancel hide on re-enter, then un-hover & expand back
        yield* play.press("[");
        yield* play.expect(HtmlLocator.role("button", { name: "Show sidebar" })).toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(0);

        const hotzone = Locator.attr("data-sidebar-peek-hotzone", "true");
        yield* play.fire(hotzone, "pointerenter");
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(1);
        // Gliding off then back inside 180ms cancels hide timer cleanly
        yield* play.fire(hotzone, "pointerleave");
        yield* TestClock.adjust("100 millis");
        yield* play.fire(Locator.attr("data-sidebar-peek", "open"), "pointerenter");
        yield* TestClock.adjust("200 millis");
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(1);

        // Leaving peek card for > 180ms tucks it away cleanly
        yield* play.fire(Locator.attr("data-sidebar-peek", "open"), "pointerleave");
        yield* TestClock.adjust("200 millis");
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(0);

        // Clicking "Show sidebar" expands and pins back open
        yield* play.click(HtmlLocator.role("button", { name: "Show sidebar" }));
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(1);
        yield* play.expect(HtmlLocator.role("button", { name: "Show sidebar" })).toHaveCount(0);

        // Sidebar header has no Hide/Pin sidebar button; offline/signed-out rail omits Account menu; Sidebar options opens Customize sidebar only (no Reset sidebar width)
        yield* play.expect(HtmlLocator.role("button", { name: "Hide sidebar" })).toHaveCount(0);
        yield* play.expect(HtmlLocator.role("button", { name: "Account menu" })).toHaveCount(0);
        yield* play.click(HtmlLocator.role("button", { name: "Content" }));
        yield* play.click(HtmlLocator.role("button", { name: "Content" }));
        yield* play.click(HtmlLocator.role("button", { name: "Growth & Ops" }));
        yield* play.click(HtmlLocator.role("button", { name: "Growth & Ops" }));
        yield* play.click(HtmlLocator.role("button", { name: "Sidebar options" }));
        yield* play
          .expect(HtmlLocator.role("menuitem", { name: "Customize sidebar…" }))
          .toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("menuitem", { name: "Reset sidebar width" }))
          .toHaveCount(0);
        yield* play.click(HtmlLocator.role("menuitem", { name: "Customize sidebar…" }));
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Customize sidebar" }))
          .toHaveCount(1);

        // Customize sidebar removes all up/down arrow buttons and uses "Don't show"
        yield* play.expect(HtmlLocator.role("button", { name: "Move Home down" })).toHaveCount(0);
        yield* play
          .expect(HtmlLocator.role("button", { name: "Move Overview section down" }))
          .toHaveCount(0);

        // Toggle visibility via Select -> "Don't show" hides Analytics from sidebar; hiding 7 items guards last visible item
        yield* play.click(HtmlLocator.role("combobox", { name: "Visibility for Analytics" }));
        yield* play.click(HtmlLocator.role("option", { name: "Don't show" }));
        yield* play
          .expect(
            Locator.inside(
              HtmlLocator.role("navigation", { name: "Workspace navigation" }),
              HtmlLocator.role("link", { name: "Analytics" }),
            ),
          )
          .toHaveCount(0);
        for (const name of ["Home", "Articles", "Media", "Connections", "Ads", "Automations"]) {
          yield* play.click(HtmlLocator.role("combobox", { name: `Visibility for ${name}` }));
          yield* play.click(HtmlLocator.role("option", { name: "Don't show" }));
        }
        yield* play
          .expect(HtmlLocator.role("combobox", { name: "Visibility for Posts" }))
          .toHaveAttribute("disabled", "");

        // Opening a Select then externally closing the dialog via Cmd+K clears ephemeral openSelectItem on reopen
        yield* play.click(HtmlLocator.role("combobox", { name: "Visibility for Analytics" }));
        yield* play
          .expect(HtmlLocator.role("listbox", { name: "Visibility for Analytics" }))
          .toHaveCount(1);
        yield* play.press("k", { meta: true, modal: true });
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Customize sidebar" }))
          .toHaveCount(0);
        yield* play.press("k", { meta: true, modal: true });
        yield* play.click(HtmlLocator.role("button", { name: "Sidebar options" }));
        yield* play.click(HtmlLocator.role("menuitem", { name: "Customize sidebar…" }));
        yield* play
          .expect(HtmlLocator.role("listbox", { name: "Visibility for Analytics" }))
          .toHaveCount(0);

        // Reset restores all items in sidebar and disables Reset to default
        yield* play.click(HtmlLocator.role("button", { name: "Reset to default" }));
        yield* play
          .expect(
            Locator.inside(
              HtmlLocator.role("navigation", { name: "Workspace navigation" }),
              HtmlLocator.role("link", { name: "Analytics" }),
            ),
          )
          .toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Done" }));
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Customize sidebar" }))
          .toHaveCount(0);

        // Snap-resizing the primary navigation rail reveals labels under icons and collapses back with zero <main> re-renders
        const mainNav = HtmlLocator.role("navigation", { name: "Main navigation" });
        const railResize = HtmlLocator.role("separator", { name: "Resize navigation rail" });
        const railHomeLink = Locator.inside(mainNav, HtmlLocator.role("link", { name: "Home" }));
        const railInboxLink = Locator.inside(mainNav, HtmlLocator.role("link", { name: "Inbox" }));
        const railAgentLink = Locator.inside(mainNav, HtmlLocator.role("link", { name: "Agent" }));
        const railSearchBtn = Locator.inside(
          mainNav,
          HtmlLocator.role("button", { name: "Search" }),
        );
        yield* play.expect(mainNav).toHaveAttribute("data-rail-expanded", "false");
        yield* play.expect(Locator.inside(railInboxLink, Locator.text("Inbox"))).toHaveCount(0);
        yield* play.fireElement(ResizeHandleSurface, railResize, "peal-snap", { expanded: true });
        yield* play.expect(mainNav).toHaveAttribute("data-rail-expanded", "true");
        yield* play.expect(Locator.inside(railHomeLink, Locator.text("Home"))).toHaveCount(1);
        yield* play.expect(Locator.inside(railInboxLink, Locator.text("Inbox"))).toHaveCount(1);
        yield* play.expect(Locator.inside(railAgentLink, Locator.text("Agent"))).toHaveCount(1);
        yield* play.expect(Locator.inside(railSearchBtn, Locator.text("Search"))).toHaveCount(1);
        yield* play.fireElement(ResizeHandleSurface, railResize, "peal-snap", { expanded: false });
        yield* play.expect(mainNav).toHaveAttribute("data-rail-expanded", "false");
        yield* play.expect(Locator.inside(railInboxLink, Locator.text("Inbox"))).toHaveCount(0);

        // Toggle tablet sidebar drawer
        yield* play.click(HtmlLocator.role("button", { name: "Open navigation menu" }));

        // Main screen never re-rendered during AuthProvider verify, palette, shortcuts, customize dialog, rail snap, drawer, collapse, or peek
        expect(mainCanvasRenders).toBe(1);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
          OfflineAuthCommandsLayer,
          StubNotificationsUiLayer,
        ]),
      ),
  );

  it.effect(
    "dismisses hover-peek on Escape without swallowing Escape when expanded, keeps peek open during Sidebar options menu, and omits desktop sidebar toggle on Inbox/Agent",
    () =>
      Effect.gen(function* () {
        let mainEscapes = 0;

        const EscapeCanvasMsg = UiSchema.TaggedEnum({ Escaped: {} });
        const EscapeCanvas = Html.component({
          name: "EscapeCanvas",
          model: Schema.Null,
          message: EscapeCanvasMsg,
        }).make({
          init: () => null,
          update: {
            Escaped: ($) => {
              mainEscapes += 1;
              return $.model;
            },
          },
          subscriptions: () => [
            HtmlSubscription.keySequences([{ key: "Escape", message: EscapeCanvasMsg.Escaped() }]),
          ],
          view: (h) =>
            h.div.children(
              SidebarDrawerTrigger(h, { key: "trigger", props: {} }),
              h.h1.children("Escape Canvas"),
            ),
        });

        const Harness = Html.component({
          name: "PeekEscapeHarness",
          model: Schema.Null,
          message: Schema.Never,
        }).make({
          init: () => null,
          update: ($) => $.model,
          view: (h) =>
            ToastProvider(h, {
              key: "toast",
              props: { timeout: 4000, limit: 3 },
              view: (tp) =>
                ThemeProvider(h, {
                  key: "theme",
                  view: () =>
                    AuthProvider(h, {
                      key: "auth",
                      view: () =>
                        ShellUiProvider(h, {
                          key: "shell-ui",
                          view: () =>
                            h.div.children(
                              AppShell(h, {
                                key: "shell",
                                props: {
                                  workspace: "studio",
                                  activeSection: "posts",
                                  unreadInbox: false,
                                },
                                slots: { main: EscapeCanvas(h, { key: "esc-canvas" }) },
                              }),
                              PealToastViewport(h, tp),
                            ),
                        }),
                    }),
                }),
            }),
        });

        const play = yield* HtmlPlay.make(Harness, {});

        // 1. When sidebar is expanded (not peeking), Escape reaches `<main>` cleanly
        yield* play.press("Escape");
        expect(mainEscapes).toBe(1);

        // 2. Collapse via `[`, open hover-peek, then Escape dismisses peek without hitting `<main>`
        yield* play.press("[");
        yield* play.fire(Locator.attr("data-sidebar-peek-hotzone", "true"), "pointerenter");
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(1);
        yield* play.press("Escape");
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(0);
        expect(mainEscapes).toBe(1);

        // 3. Open hover-peek -> open Sidebar options menu -> pointerleave does NOT hide while menu is open -> no Pin button on sidebar
        yield* play.fire(Locator.attr("data-sidebar-peek-hotzone", "true"), "pointerenter");
        yield* play.expect(HtmlLocator.role("button", { name: "Pin sidebar" })).toHaveCount(0);
        yield* play.click(HtmlLocator.role("button", { name: "Sidebar options" }));
        yield* play.fire(Locator.attr("data-sidebar-peek", "open"), "pointerleave");
        yield* TestClock.adjust("300 millis");
        yield* play
          .expect(HtmlLocator.role("menuitem", { name: "Customize sidebar…" }))
          .toHaveCount(1);
        yield* play.click(HtmlLocator.role("menuitem", { name: "Customize sidebar…" }));
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Customize sidebar" }))
          .toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Done" }));
        // Expand sidebar via Show sidebar header button
        yield* play.click(HtmlLocator.role("button", { name: "Show sidebar" }));
        yield* play.expect(HtmlLocator.role("button", { name: "Show sidebar" })).toHaveCount(0);
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(1);

        // 4. Dragging the sidebar resize handle collapses via `peal-collapse`, suppresses hover-peek until pointerup, and Command Palette toggles back open
        yield* play.fire(
          HtmlLocator.role("separator", { name: "Resize sidebar" }),
          "peal-collapse",
        );
        yield* play.expect(HtmlLocator.role("button", { name: "Show sidebar" })).toHaveCount(1);
        // Sweeping into hotzone before pointerup does NOT bounce peek open
        yield* play.fire(Locator.attr("data-sidebar-peek-hotzone", "true"), "pointerenter", {
          pointerType: "mouse",
        });
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(0);
        // Releasing pointer restores normal hover-to-peek immediately
        yield* TestGlobalEvents.fire("document", "pointerup");
        yield* TestHost.settle;
        yield* play.fire(Locator.attr("data-sidebar-peek-hotzone", "true"), "pointerenter", {
          pointerType: "mouse",
        });
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(1);
        yield* play.press("k", { meta: true });
        yield* play.type(
          HtmlLocator.role("combobox", { name: "Command palette" }),
          "Toggle sidebar",
        );
        yield* play.click(HtmlLocator.role("option", { name: /Toggle sidebar/u }));
        yield* play.expect(HtmlLocator.role("button", { name: "Show sidebar" })).toHaveCount(0);

        // 5. Out-of-window drag release self-heals peek suppression after timeout without pointerup
        yield* play.fire(
          HtmlLocator.role("separator", { name: "Resize sidebar" }),
          "peal-collapse",
        );
        yield* play.fire(Locator.attr("data-sidebar-peek-hotzone", "true"), "pointerenter", {
          pointerType: "mouse",
        });
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(0);
        yield* TestClock.adjust("1300 millis");
        yield* play.fire(Locator.attr("data-sidebar-peek-hotzone", "true"), "pointerenter", {
          pointerType: "mouse",
        });
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(1);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          TestGlobalEvents.layer,
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
          OfflineAuthCommandsLayer,
          StubNotificationsUiLayer,
        ]),
      ),
  );

  it.effect(
    "omits desktop Show sidebar trigger, peek hotzone, and Toggle sidebar command on Inbox/Agent, clears peek across route jumps, and gates [ and touch pointers cleanly",
    () =>
      Effect.gen(function* () {
        yield* TestMediaQueries.set(DESKTOP_SIDEBAR_QUERY, true);
        const play = yield* HtmlPlay.make(App, Router.props(AppRoute));
        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");

        // Collapse on Posts -> Show sidebar & hotzone appear
        yield* play.press("[");
        yield* play.expect(HtmlLocator.role("button", { name: "Show sidebar" })).toHaveCount(1);
        yield* play.expect(Locator.attr("data-sidebar-peek-hotzone", "true")).toHaveCount(1);

        // Touch pointerenter on hotzone must NOT open hover-peek
        yield* play.fire(Locator.attr("data-sidebar-peek-hotzone", "true"), "pointerenter", {
          pointerType: "touch",
        });
        yield* play.expectIgnored();
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(0);

        // Mouse hover opens peek; jumping to Inbox via G I dismisses peek and omits Toggle sidebar in Command Palette
        yield* play.fire(Locator.attr("data-sidebar-peek-hotzone", "true"), "pointerenter", {
          pointerType: "mouse",
        });
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(1);

        yield* play.press("g");
        yield* play.press("i");
        yield* play.expect(HtmlLocator.role("heading", { name: "Inbox" })).toHaveText("Inbox");
        yield* play.expect(HtmlLocator.role("button", { name: "Show sidebar" })).toHaveCount(0);
        yield* play.expect(Locator.attr("data-sidebar-peek-hotzone", "true")).toHaveCount(0);

        // Command Palette on Inbox omits "Toggle sidebar"
        yield* play.press("k", { meta: true });
        yield* play.type(
          HtmlLocator.role("combobox", { name: "Command palette" }),
          "Toggle sidebar",
        );
        yield* play.expect(HtmlLocator.role("option", { name: /Toggle sidebar/u })).toHaveCount(0);
        yield* play.press("k", { meta: true, modal: true });

        // Hover rail Home link on Inbox so its tooltip opens, jump to Posts (suppresses it), then back to Inbox -> no stale tooltip resurrection
        const railHome = HtmlLocator.role("link", { name: "Home" });
        yield* play.fire(railHome, "pointerenter", { pointerType: "mouse" });
        yield* TestClock.adjust("400 millis");
        yield* play.expect(Locator.attr("data-open", "")).toHaveCount(2);

        // Jump to Posts -> peek sheet must NOT resurrect stuck open, and Escape still works after a fresh hover-peek
        yield* play.press("g");
        yield* play.press("p");
        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(0);
        yield* play.fire(Locator.attr("data-sidebar-peek-hotzone", "true"), "pointerenter", {
          pointerType: "mouse",
        });
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(1);
        yield* play.press("Escape");
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(0);

        // Jump back to Inbox -> Home tooltip does NOT spontaneously pop open
        yield* play.press("g");
        yield* play.press("i");
        yield* play.expect(HtmlLocator.role("heading", { name: "Inbox" })).toHaveText("Inbox");
        yield* play.expect(Locator.attr("data-open", "")).toHaveCount(0);

        // Navigate to Agent -> neither Show sidebar, peek hotzone, nor Toggle sidebar palette action renders
        yield* play.press("g");
        yield* play.press("a");
        yield* play.expect(HtmlLocator.role("heading", { name: "Agent" })).toHaveText("Agent");
        yield* play.expect(HtmlLocator.role("button", { name: "Show sidebar" })).toHaveCount(0);
        yield* play.expect(Locator.attr("data-sidebar-peek-hotzone", "true")).toHaveCount(0);
        yield* play.press("k", { meta: true });
        yield* play.type(
          HtmlLocator.role("combobox", { name: "Command palette" }),
          "Toggle sidebar",
        );
        yield* play.expect(HtmlLocator.role("option", { name: /Toggle sidebar/u })).toHaveCount(0);
        yield* play.press("k", { meta: true, modal: true });

        // Back to Posts on narrow viewport (<= 880px): `[` does NOT mutate collapsed state and shrinking dismisses active peek
        yield* play.press("g");
        yield* play.press("p");
        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
        yield* play.fire(Locator.attr("data-sidebar-peek-hotzone", "true"), "pointerenter", {
          pointerType: "mouse",
        });
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(1);
        yield* TestMediaQueries.set(DESKTOP_SIDEBAR_QUERY, false);
        yield* TestHost.settle;
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(0);
        yield* play.press("[");
        yield* play.expectIgnored();
        yield* TestMediaQueries.set(DESKTOP_SIDEBAR_QUERY, true);
        yield* TestHost.settle;
        // Still collapsed — `[` while <= 880px did not flip desktopSidebarCollapsed
        yield* play.expect(HtmlLocator.role("button", { name: "Show sidebar" })).toHaveCount(1);

        // Expand, drag-collapse, immediately jump to Inbox -> back to Posts without pointerup -> peek suppression clears cleanly on route exit/remount
        yield* play.click(HtmlLocator.role("button", { name: "Show sidebar" }));
        yield* play.fire(
          HtmlLocator.role("separator", { name: "Resize sidebar" }),
          "peal-collapse",
        );
        yield* play.press("g");
        yield* play.press("i");
        yield* play.expect(HtmlLocator.role("heading", { name: "Inbox" })).toHaveText("Inbox");
        yield* play.press("g");
        yield* play.press("p");
        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
        yield* play.fire(Locator.attr("data-sidebar-peek-hotzone", "true"), "pointerenter", {
          pointerType: "mouse",
        });
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(1);

        // Entering Settings from open hover-peek / drag-collapse clears peek & omits "Toggle sidebar" in Command Palette
        yield* play.press("g");
        yield* play.press("s");
        yield* play.expect(HtmlLocator.role("heading", { name: "General" })).toHaveText("General");
        yield* play.press("k", { meta: true });
        yield* play.type(
          HtmlLocator.role("combobox", { name: "Command palette" }),
          "Toggle sidebar",
        );
        yield* play.expect(HtmlLocator.role("option", { name: /Toggle sidebar/u })).toHaveCount(0);
        yield* play.press("k", { meta: true, modal: true });
        yield* play.click(HtmlLocator.role("link", { name: "Back to app" }));
        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(0);

        // Entering Settings via external Router navigation while TabletSidebarDrawer is open clears mobileDrawerOpen
        yield* play.click(HtmlLocator.role("button", { name: "Open navigation menu" }));
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Workspace navigation" }))
          .toHaveCount(1);
        const router = yield* Router.Router;
        yield* router.push(
          AppRoute.WorkspaceSettings({ params: { workspace: "studio" }, search: {} }),
        );
        yield* TestHost.settle;
        yield* play.expect(HtmlLocator.role("heading", { name: "General" })).toHaveText("General");
        yield* play.click(HtmlLocator.role("link", { name: "Back to app" }));
        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
        yield* play
          .expect(HtmlLocator.role("dialog", { name: "Workspace navigation" }))
          .toHaveCount(0);

        // Drag-collapse (`peekSuppressed`) -> Settings -> Back to app clears suppression so fresh hover-peek works
        yield* play.click(HtmlLocator.role("button", { name: "Show sidebar" }));
        yield* play.fire(
          HtmlLocator.role("separator", { name: "Resize sidebar" }),
          "peal-collapse",
        );
        yield* play.press("g");
        yield* play.press("s");
        yield* play.expect(HtmlLocator.role("heading", { name: "General" })).toHaveText("General");
        yield* play.click(HtmlLocator.role("link", { name: "Back to app" }));
        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");
        yield* play.fire(Locator.attr("data-sidebar-peek-hotzone", "true"), "pointerenter", {
          pointerType: "mouse",
        });
        yield* play
          .expect(HtmlLocator.role("navigation", { name: "Workspace navigation" }))
          .toHaveCount(1);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          TestMediaQueries.layer,
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
          SignedInTestAuthLayer,
          DefaultTestDomainsAndConnectLayer,
        ]),
      ),
  );

  it("normalizes, migrates legacy personal/workspace layouts, reorders across 3 groups, and guards minimum visibility for sidebarConfig", () => {
    // Corrupted / partial configs self-heal cleanly
    expect(normalizeSidebarConfig(null)).toEqual(DEFAULT_SIDEBAR_CONFIG);
    // Legacy 2-group localStorage payloads adopt the 3-group default order while preserving hidden guards
    expect(
      normalizeSidebarConfig({
        groupOrder: ["workspace", "bogus", "personal"],
        personal: ["media", "media", "unknown"],
        workspace: ["posts"],
        hidden: ["home", "posts", "blogs", "media", "channels", "analytics", "ads", "automations"],
      }),
    ).toEqual({
      ...DEFAULT_SIDEBAR_CONFIG,
      hidden: ["home", "posts", "blogs", "media", "channels", "analytics", "ads"],
    });
    // Current 3-group partial/corrupted payloads self-heal while preserving group order
    expect(
      normalizeSidebarConfig({
        groupOrder: ["growth", "bogus", "content"],
        overview: [],
        content: ["media", "media", "unknown"],
        growth: ["posts"],
        hidden: ["ads"],
      }),
    ).toEqual({
      groupOrder: ["overview", "content", "growth"],
      overview: ["home"],
      content: ["media", "posts", "blogs"],
      growth: ["channels", "analytics", "ads", "automations"],
      hidden: ["ads"],
    });

    // Stepping & dragging reorders strictly within an item's own category (never crossing categories)
    const steppedInContent = stepSidebarItemInGroup(DEFAULT_SIDEBAR_CONFIG, "posts", 1);
    expect(steppedInContent.content).toEqual(["blogs", "posts", "media"]);
    expect(stepSidebarItemInGroup(DEFAULT_SIDEBAR_CONFIG, "home", 1)).toEqual(
      DEFAULT_SIDEBAR_CONFIG,
    );

    const movedInGrowth = moveSidebarItemInGroup(
      DEFAULT_SIDEBAR_CONFIG,
      "automations",
      "growth",
      0,
    );
    expect(movedInGrowth.growth).toEqual(["automations", "channels", "analytics", "ads"]);
    expect(movedInGrowth.content).toEqual(DEFAULT_SIDEBAR_CONFIG.content);
    // Cross-category drop is strictly rejected
    expect(moveSidebarItemInGroup(DEFAULT_SIDEBAR_CONFIG, "automations", "content", 0)).toEqual(
      DEFAULT_SIDEBAR_CONFIG,
    );

    // Guard prevents hiding the last visible destination
    let cfg = DEFAULT_SIDEBAR_CONFIG;
    for (const id of [
      "home",
      "blogs",
      "media",
      "channels",
      "analytics",
      "ads",
      "automations",
    ] as const) {
      cfg = setSidebarItemVisible(cfg, id, false);
    }
    expect(cfg.hidden).toHaveLength(7);
    expect(setSidebarItemVisible(cfg, "posts", false).hidden).toHaveLength(7);
    expect(setSidebarItemVisible(cfg, "media", true).hidden).toHaveLength(6);
  });

  it.effect(
    "renders the live Bell Notifications popover with unread badge, lists notices, and executes MarkRead / MarkAllRead",
    () =>
      Effect.gen(function* () {
        const wsId = Schema.decodeSync(WorkspaceId)("ws-studio");
        const notice1 = NoticeId.make("notice-1");
        const notice2 = NoticeId.make("notice-2");
        const post1 = PostId.make("post-1");
        const post2 = PostId.make("post-2");
        let readIds = new Set<string>();
        let markAllCalls = 0;

        const domains = Layer.merge(
          makeTestWorkspaceDomainsLayer({
            notificationsClient: {
              Unread: () => Effect.succeed({ count: 2 - readIds.size }),
              List: () =>
                Effect.succeed({
                  entries: [
                    {
                      noticeId: notice1,
                      workspaceId: wsId,
                      kind: {
                        _tag: "PostPublished" as const,
                        postId: post1,
                        socialAccountId: null,
                      },
                      issuedAt: DateTime.makeUnsafe("2026-12-13T10:00:00Z"),
                      read: readIds.has(notice1),
                    },
                    {
                      noticeId: notice2,
                      workspaceId: wsId,
                      kind: {
                        _tag: "PostFailed" as const,
                        postId: post2,
                        socialAccountId: null,
                        reason: "rateLimited" as const,
                      },
                      issuedAt: DateTime.makeUnsafe("2026-12-13T09:00:00Z"),
                      read: readIds.has(notice2),
                    },
                  ],
                  more: false,
                  cursor: null,
                }),
              MarkRead: (input: { readonly noticeId: string }) => {
                readIds.add(input.noticeId);
                return Effect.succeed({ allBefore: null, notices: [...readIds] });
              },
              MarkAllRead: () => {
                markAllCalls += 1;
                readIds = new Set([notice1, notice2]);
                return Effect.succeed({
                  allBefore: DateTime.makeUnsafe("2026-12-13T12:00:00Z"),
                  notices: [...readIds],
                });
              },
            },
          }),
          OfflineConnectCommandsLayer,
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(App, Router.props(AppRoute));

          // Unread notification indicator renders directly on the rail avatar (no separate Bell button)
          yield* play
            .expect(HtmlLocator.role("status", { name: "2 unread notifications" }))
            .toHaveCount(1);
          yield* play.click(HtmlLocator.role("button", { name: "Account menu" }));
          yield* play.click(HtmlLocator.role("menuitem", { name: "Notifications" }));
          yield* play.expect(Locator.text("Post published")).toHaveCount(1);
          yield* play.expect(Locator.text("Post failed to publish")).toHaveCount(1);

          // Clicking an unread notice fires MarkRead
          yield* play.click(HtmlLocator.role("button", { name: /Post published — Mark as read/u }));
          expect(readIds.has(notice1)).toBe(true);

          // Clicking "Mark all read" marks remaining notices read and clears the avatar dot
          yield* play.click(HtmlLocator.role("button", { name: "Mark all read" }));
          expect(markAllCalls).toBe(1);
          yield* play
            .expect(HtmlLocator.role("status", { name: "2 unread notifications" }))
            .toHaveCount(0);
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            TestMediaQueries.layer,
            Router.memory({ routes: AppRoute, url: "/studio/posts" }),
            SignedInTestAuthLayer,
            domains,
          ]),
        );
      }),
  );
});
