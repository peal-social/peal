import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Router } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { App, defaultRoute } from "../src/App.ts";
import { AppRoute } from "../src/routes.ts";
import { AppShell } from "../src/shell/AppShell.ts";
import { SidebarDrawerTrigger } from "../src/shell/Navigation.ts";
import { ShellUiProvider, ThemeProvider } from "../src/shell/providers.ts";

describe("peal-web AppShell, routing, and Command Palette", () => {
  it.effect(
    "opens Command Palette with Cmd+K, fuzzy searches without dangling groups, and navigates cleanly",
    () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(App, { route: defaultRoute });

        yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");

        // Open Command Palette via Cmd+K
        yield* play.press("k", { meta: true });
        const input = HtmlLocator.role("combobox", { name: "Command palette" });
        yield* play.expect(input).toHaveValue("");

        // Fuzzy search for Channels
        yield* play.type(input, "chan");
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
        ]),
      ),
  );

  it.effect("navigates across sections with keyboard sequences (g then i)", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(App, { route: defaultRoute });

      yield* play.expect(HtmlLocator.role("heading", { name: "Posts" })).toHaveText("Posts");

      yield* play.press("g");
      yield* play.press("i");

      yield* play.expect(HtmlLocator.role("heading", { name: "Inbox" })).toHaveText("Inbox");
    }).pipe(
      Effect.provide([TestHost.layer(), Router.memory({ routes: AppRoute, url: "/studio/posts" })]),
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

        // Main screen never re-rendered during any shell overlay or theme change
        expect(mainCanvasRenders).toBe(1);
      }).pipe(
        Effect.provide([
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/studio/posts" }),
        ]),
      ),
  );
});
