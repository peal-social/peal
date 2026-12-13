import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Dialog } from "effect/ui/kit";
import { TestHost } from "effect/ui/testing";
import { App, defaultRoute } from "../src/App.ts";
import { AuthProvider } from "../src/auth/AuthProvider.ts";
import { OfflineAuthCommandsLayer, VerifySessionCommand } from "../src/auth/commands.ts";
import { AppRoute } from "../src/routes.ts";
import { AppShell } from "../src/shell/AppShell.ts";
import { SidebarDrawerTrigger } from "../src/shell/Navigation.ts";
import { ShellUiProvider, ThemeProvider } from "../src/shell/providers.ts";
import { OfflineConnectCommandsLayer } from "../src/sync/connect.ts";
import { DefaultTestWorkspaceDomainsLayer } from "../src/sync/workspace-layers.ts";

const DefaultTestDomainsAndConnectLayer = Layer.merge(
  DefaultTestWorkspaceDomainsLayer,
  OfflineConnectCommandsLayer,
);
import { DialogBackdrop, DialogPopup, DialogTitle, DialogViewport } from "../src/ui/dialog.ts";

const SignedInTestAuthLayer = Layer.merge(
  OfflineAuthCommandsLayer,
  VerifySessionCommand.toLayer(() =>
    Effect.succeed({
      _tag: "Authenticated" as const,
      user: {
        id: "user-shell-test",
        email: "shell@example.com",
        name: "Shell Tester",
        image: null,
        impersonatedBy: null,
      },
    }),
  ),
);

describe("peal-web AppShell, routing, and Command Palette", () => {
  it("redirects / to /studio/posts and resolves unknown paths to NotFound", () => {
    const rootResolved = AppRoute.resolve("/");
    expect(Option.isSome(rootResolved)).toBe(true);
    if (Option.isSome(rootResolved)) {
      expect(rootResolved.value.redirected).toBe(true);
      expect(rootResolved.value.route._tag).toBe("WorkspacePosts");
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
          name: /Go to Channels/u,
        });
        yield* play.click(goChannels);

        // Route updates cleanly to Channels
        yield* play
          .expect(HtmlLocator.role("heading", { name: "Channels" }))
          .toHaveText("Channels");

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

        // Unrelated sequence does not navigate
        yield* play.press("g");
        yield* play.press("z");
        yield* play.expectIgnored();
        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");

        // Valid g then i sequence navigates to Inbox
        yield* play.press("g");
        yield* play.press("i");
        yield* play.expect(HtmlLocator.role("heading", { name: "Inbox" })).toHaveText("Inbox");

        // Typing g then p inside Command Palette input does not trigger navigation sequence
        yield* play.press("k", { meta: true });
        const input = HtmlLocator.role("combobox", { name: "Command palette" });
        yield* play.type(input, "gp");
        yield* play.keydown(input, "Escape");
        yield* play.expect(HtmlLocator.role("heading", { name: "Inbox" })).toHaveText("Inbox");

        // Workspace switcher menu navigates to Settings
        yield* play.click(HtmlLocator.role("button", { name: "Workspace menu" }));
        yield* play.click(HtmlLocator.role("menuitem", { name: "Settings" }));
        yield* play
          .expect(HtmlLocator.role("heading", { name: "Settings" }))
          .toHaveText("Settings");
      }).pipe(
        Effect.provide([
          TestHost.layer(),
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
              SidebarDrawerTrigger(h, { key: "trigger" }),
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
            ThemeProvider(h, {
              key: "theme",
              view: () =>
                ShellUiProvider(h, {
                  key: "shell-ui",
                  view: () =>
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

        // 2. Open unrelated modal dialog inside <main> -> Cmd+K must NOT stack palette over it
        yield* play.click(HtmlLocator.role("button", { name: "Open unrelated modal" }));
        yield* play.expect(HtmlLocator.role("dialog", { name: "Confirm delete" })).toHaveCount(1);
        yield* play.press("k", { meta: true, modal: true });
        yield* play.expectIgnored();
        yield* play
          .expect(HtmlLocator.role("combobox", { name: "Command palette" }))
          .toHaveCount(0);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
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
              SidebarDrawerTrigger(h, { key: "trigger" }),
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
            ThemeProvider(h, {
              key: "theme",
              view: () =>
                AuthProvider(h, {
                  key: "auth",
                  view: () =>
                    ShellUiProvider(h, {
                      key: "shell-ui",
                      view: () =>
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

        // Toggle theme from desktop rail
        yield* play.click(HtmlLocator.role("button", { name: "Switch color theme" }));

        // Toggle tablet sidebar drawer
        yield* play.click(HtmlLocator.role("button", { name: "Open navigation menu" }));

        // Main screen never re-rendered during AuthProvider verify, palette, drawer, or theme change
        expect(mainCanvasRenders).toBe(1);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
          OfflineAuthCommandsLayer,
        ]),
      ),
  );
});
