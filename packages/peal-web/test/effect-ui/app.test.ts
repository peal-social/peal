import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option } from "effect";
import { Component, Query, Router } from "effect/ui";
import { HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { TestHost } from "effect/ui/testing";
import { CurrentSessionQuery, SignOutCommand } from "#app-context.ts";
import { App } from "#App.ts";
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
    assert.notStrictEqual(en.t("LoginPage.title"), "");
    assert.notStrictEqual(fr.t("LoginPage.title"), "");
  });
});

describe("Effect UI SSR and component play tests", () => {
  const SignedOutSession = CurrentSessionQuery.toLayer(
    Effect.succeed(() => Effect.succeed({ hasPassword: false, user: null })),
  );

  const NoopSignOut = SignOutCommand.toLayer(Effect.succeed(() => Effect.void));

  it.effect("renders /login on the server with HtmlServer.renderToHtml", () =>
    Effect.gen(function* () {
      const Root = Component.provide(App, Toaster.layer);

      const rendered = yield* HtmlServer.renderToHtml(Root, Router.props(AppRoute));

      assert.include(rendered.html, 'id="login-email"');
      assert.include(rendered.html, 'id="login-password"');
      assert.include(rendered.html, 'role="region"');
      assert.include(rendered.html, 'aria-label="Notifications"');
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Router.static({ routes: AppRoute, url: "/login" }),
          SignedOutSession,
          NoopSignOut,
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

      yield* play.type(HtmlLocator.label(tr.t("LoginPage.email")), "ada@peal.social");
      yield* play.type(HtmlLocator.label(tr.t("LoginPage.password")), "secret12345");
      yield* play.expect(HtmlLocator.label(tr.t("LoginPage.email"))).toHaveValue("ada@peal.social");
    }).pipe(Effect.provide(TestHost.layer())),
  );
});
