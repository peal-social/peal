import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { createTranslator } from "#i18n/translator.ts";
import { SettingsSidebar, SettingsSidebarEvent } from "#shell/settings-sidebar.ts";
import { permissionsOf } from "#workspaces/permissions.ts";

const en = createTranslator("en");
const workspaceId = "synthetic-studio";

const propsAt = (pathname: string) => ({
  collapsed: false,
  locale: "en" as const,
  pathname,
  pending: false,
  permissions: permissionsOf("owner"),
  unreadNotifications: 0,
  workspaceId,
});

const search = HtmlLocator.role("searchbox", { name: en.t("WorkspaceShell.settingsSearch.label") });
const link = (name: string) => HtmlLocator.role("link", { name });

describe("SettingsSidebar", () => {
  it.effect("keeps its query from one settings page to the next", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SettingsSidebar, propsAt(`/${workspaceId}/settings/tags`));

      yield* play.type(search, "rep");
      yield* play.expect(link("Repeating posts")).toExist();
      yield* play.expect(link("Tags")).toBeAbsent();

      // Another settings page: the same instance, the same query, and the
      // page open is now the current one.
      play.root.setProps(propsAt(`/${workspaceId}/settings/recycling`));
      yield* play.expect(link("Repeating posts")).toHaveAttribute("aria-current", "page");
      yield* play.expect(link("Tags")).toBeAbsent();
      expect(play.root.model()).toBe("rep");
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("says it navigated when a page or Back to app is pressed", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SettingsSidebar, propsAt(`/${workspaceId}/settings/tags`));

      yield* play.click(link("Members"));
      yield* play.click(link(en.t("WorkspaceShell.back")));

      expect(play.root.emitted).toEqual([
        SettingsSidebarEvent.Navigated(),
        SettingsSidebarEvent.Navigated(),
      ]);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("clears on Escape, but not while an input method composes", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SettingsSidebar, propsAt(`/${workspaceId}/settings/tags`));

      yield* play.type(search, "rep");
      // While composing, Escape sends nothing: the input method has it.
      yield* play.keydown(search, "Escape", { composing: true });
      yield* play.expectIgnored();
      expect(play.root.model()).toBe("rep");

      yield* play.keydown(search, "Escape");
      expect(play.root.model()).toBe("");
      yield* play.expect(link("Tags")).toExist();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect("starts empty when mounted again, and history saves no query", () =>
    Effect.gen(function* () {
      yield* Effect.scoped(
        Effect.gen(function* () {
          const first = yield* HtmlPlay.make(
            SettingsSidebar,
            propsAt(`/${workspaceId}/settings/tags`),
          );
          yield* first.type(search, "rep");
          expect(first.root.model()).toBe("rep");
        }),
      );

      const again = yield* HtmlPlay.make(SettingsSidebar, propsAt(`/${workspaceId}/settings/tags`));
      expect(again.root.model()).toBe("");
      yield* again.expect(link("Tags")).toExist();

      // Back in history to a settings page, the Router restores nothing of it.
      expect(SettingsSidebar.definition.restore).toBe(false);
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );
});
