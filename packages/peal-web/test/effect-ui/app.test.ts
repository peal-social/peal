import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { FetchHttpClient } from "effect/http";
import { Component, Query, Router } from "effect/ui";
import { HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { TestHost } from "effect/ui/testing";
import { ServerDomainLayer } from "#api/domain-ui.ts";
import { StaffHttpQueriesLayer } from "#api/staff-queries.ts";
import {
  CurrentCalendarDayQuery,
  CurrentSessionQuery,
  ShowToastCommand,
  SignOutCommand,
} from "#app-context.ts";
import { App } from "#App.ts";
import { AuthCommandsLayer } from "#auth/commands.ts";
import { AuthService } from "#auth/service.ts";
import { ReadRouterHashCommand } from "#browser/router-commands.ts";
import { BrowserStorageCommandsLayer } from "#browser/storage-commands.ts";
import { BrowserStorage } from "#browser/storage.ts";
import { createTranslator } from "#i18n/translator.ts";
import { LoginPage } from "#pages/auth.ts";
import { AppRoute, localeFromPathname, localizePath, stripLocalePrefix } from "#routes.ts";

describe("Effect UI routes and i18n", () => {
  it("resolves and prints typed AppRoute paths", () => {
    const resolved = AppRoute.resolve("/ws_abc/posts/new");

    assert.strictEqual(Option.isSome(resolved), true);

    if (Option.isSome(resolved)) {
      assert.strictEqual(resolved.value.route._tag, "WorkspacePostsNew");
      assert.strictEqual(AppRoute.print(resolved.value.route), "/ws_abc/posts/new");
    }

    assert.strictEqual(localeFromPathname("/fr/login"), "fr");
    assert.strictEqual(localeFromPathname("/login"), "en");
    assert.strictEqual(stripLocalePrefix("/fr/login"), "/login");
    assert.strictEqual(localizePath("/login", "fr"), "/fr/login");
    assert.strictEqual(localizePath("/fr/login", "en"), "/login");
  });

  it("translates en and fr messages with ICU interpolation", () => {
    const en = createTranslator("en");
    const fr = createTranslator("fr");

    assert.strictEqual(en.t("Metadata.title"), "Peal");
    assert.strictEqual(fr.t("Metadata.title"), "Peal");
    assert.strictEqual(en.t("SignInPage.title"), "Sign in to Peal");
    assert.notStrictEqual(fr.t("SignInPage.title"), "SignInPage.title");
    assert.notStrictEqual(fr.t("SignInPage.title"), en.t("SignInPage.title"));
    assert.include(en.t("ChannelsPage.catalogue.connected", { count: 2 }), "2");
    assert.strictEqual(en.t("Analytics.metric", { metric: "impressions" }), "Impressions");
    assert.include(en.t("Tags.rules", { max: 50 }), "50");
  });
});

describe("Effect UI SSR and component play tests", () => {
  const SignedOutSession = CurrentSessionQuery.toLayer(
    Effect.succeed(() =>
      Effect.succeed({ hasPassword: false, origin: "http://127.0.0.1:3001", user: null }),
    ),
  );

  const NoopSignOut = SignOutCommand.toLayer(Effect.succeed(() => Effect.void));

  const TestAppCommands = Layer.mergeAll(AuthCommandsLayer, BrowserStorageCommandsLayer).pipe(
    Layer.provide(
      Layer.mergeAll(AuthService.ssrLayer, BrowserStorage.memoryLayer, FetchHttpClient.layer),
    ),
  );

  const Root = Component.provide(
    App,
    Layer.mergeAll(
      ReadRouterHashCommand.layer,
      Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
    ),
  );

  it.effect("renders /login on the server with HtmlServer.renderToHtml", () =>
    Effect.gen(function* () {
      const rendered = yield* HtmlServer.renderToHtml(Root, Router.props(AppRoute));

      assert.include(rendered.html, "Sign in to Peal");
      assert.include(rendered.html, 'id="login-email"');
      assert.include(rendered.html, 'id="login-password"');
      assert.include(rendered.html, 'fill="#ffca00"');
      assert.include(rendered.html, 'role="region"');
      assert.include(rendered.html, 'aria-label="Notifications"');
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Router.static({ routes: AppRoute, url: "/login" }),
          ServerDomainLayer,
          CurrentCalendarDayQuery.layer,
          StaffHttpQueriesLayer,
          SignedOutSession,
          NoopSignOut,
          TestAppCommands,
        ).pipe(Layer.provideMerge(Query.layer())),
      ),
    ),
  );

  it.effect("renders /fr/login in French on the server", () =>
    Effect.gen(function* () {
      const fr = createTranslator("fr");

      const rendered = yield* HtmlServer.renderToHtml(Root, Router.props(AppRoute));

      assert.include(rendered.html, fr.t("SignInPage.title"));
      assert.include(rendered.html, fr.t("Auth.email"));
      assert.notInclude(rendered.html, "SignInPage.title");
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Router.static({ routes: AppRoute, url: "/fr/login" }),
          ServerDomainLayer,
          CurrentCalendarDayQuery.layer,
          StaffHttpQueriesLayer,
          SignedOutSession,
          NoopSignOut,
          TestAppCommands,
        ).pipe(Layer.provideMerge(Query.layer())),
      ),
    ),
  );

  it.effect("drives LoginPage inputs interactively with HtmlPlay", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(LoginPage, {
        initialError: null,
        locale: "en",
        next: null,
      });

      const tr = createTranslator("en");

      yield* play.type(HtmlLocator.label(tr.t("Auth.email")), "ada@peal.social");
      yield* play.type(HtmlLocator.label(tr.t("Auth.password")), "secret123456");
      yield* play.expect(HtmlLocator.label(tr.t("Auth.email"))).toHaveValue("ada@peal.social");
    }).pipe(Effect.provide(Layer.merge(TestHost.layer(), TestAppCommands))),
  );
});
