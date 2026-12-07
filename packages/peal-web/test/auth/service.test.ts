import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { Command, Query, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { TestHost } from "effect/ui/testing";
import { AccessUI, ReviewVisitorUI } from "#api/domain-ui.ts";
import { SignOutCommand } from "#app-context.ts";
import { AuthCommandsLayer, AuthOAuthConsentCommand } from "#auth/commands.ts";
import { personKeyOf } from "#auth/person-storage.ts";
import { AuthError, AuthService } from "#auth/service.ts";
import { takeSignedOutNoticeEffect } from "#auth/signed-out-notice.ts";
import { resetTabPerson, showPerson } from "#auth/tab-person.ts";
import { ReadRouterHashCommand } from "#browser/router-commands.ts";
import { makeMemoryBrowserStorage } from "#browser/storage.ts";
import { createTranslator } from "#i18n/translator.ts";
import { ConfirmEmailPage, LoginPage } from "#pages/auth.ts";
import { OAuthConsentPage, ReviewPage } from "#pages/public.ts";
import { AppRoute } from "#routes.ts";

describe("AuthService & Effect UI auth/router commands", () => {
  it.effect(
    "drives LoginPage password -> 2FA flow through AuthService without leaking secrets",
    () =>
      Effect.gen(function* () {
        const mem = makeMemoryBrowserStorage();
        const receivedPasswords: string[] = [];
        const receivedCodes: string[] = [];

        const mockAuth = AuthService.testLayer({
          signInEmail: ({ email, password }) => {
            assert.strictEqual(email, "ada@peal.social");
            receivedPasswords.push(Redacted.value(password));

            return Effect.succeed({ _tag: "TwoFactorRequired" as const });
          },
          verifyTotp: ({ code, trustDevice }) => {
            receivedCodes.push(Redacted.value(code));
            assert.strictEqual(trustDevice, false);

            return Effect.succeed({ userId: "user_ada" });
          },
        });

        const layer = Layer.mergeAll(
          TestHost.layer(),
          AuthCommandsLayer.pipe(
            Layer.provide(Layer.mergeAll(mockAuth, mem.layer, FetchHttpClient.layer)),
          ),
        );

        const tr = createTranslator("en");
        const play = yield* HtmlPlay.make(LoginPage, {
          initialError: null,
          locale: "en",
          next: "/ws_1",
        }).pipe(Effect.provide(layer));

        yield* play.type(HtmlLocator.label(tr.t("Auth.email")), "ada@peal.social");
        yield* play.type(HtmlLocator.label(tr.t("Auth.password")), "synthetic-secret-pass");
        yield* play.click(HtmlLocator.role("button", { name: tr.t("SignInPage.submit") }));

        // Transitions to 2FA prompt
        yield* play.expect(HtmlLocator.label(tr.t("TwoStep.code"))).toExist();
        assert.deepStrictEqual(receivedPasswords, ["synthetic-secret-pass"]);

        yield* play.type(HtmlLocator.label(tr.t("TwoStep.code")), "654321");
        yield* play.click(HtmlLocator.role("button", { name: tr.t("TwoStep.verify") }));
        assert.deepStrictEqual(receivedCodes, ["654321"]);
      }),
  );

  it.effect("surfaces typed AuthError codes on LoginPage failure", () =>
    Effect.gen(function* () {
      const mem = makeMemoryBrowserStorage();
      const mockAuth = AuthService.testLayer({
        signInEmail: () =>
          Effect.fail(
            AuthError.make({
              code: "INVALID_EMAIL_OR_PASSWORD",
              message: "Invalid credentials",
            }),
          ),
      });

      const layer = Layer.mergeAll(
        TestHost.layer(),
        AuthCommandsLayer.pipe(
          Layer.provide(Layer.mergeAll(mockAuth, mem.layer, FetchHttpClient.layer)),
        ),
      );

      const tr = createTranslator("en");
      const play = yield* HtmlPlay.make(LoginPage, {
        initialError: null,
        locale: "en",
        next: null,
      }).pipe(Effect.provide(layer));

      yield* play.type(HtmlLocator.label(tr.t("Auth.email")), "ada@peal.social");
      yield* play.type(HtmlLocator.label(tr.t("Auth.password")), "wrong-password-123");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("SignInPage.submit") }));

      yield* play.expect(HtmlLocator.role("alert")).toExist();
    }),
  );

  it.effect("strips ConfirmEmail query token via Router.replace and confirms via AuthService", () =>
    Effect.gen(function* () {
      const seenTokens: string[] = [];
      const mockAuth = AuthService.testLayer({
        confirmEmail: ({ token }) => {
          seenTokens.push(Redacted.value(token));

          return Effect.succeed("signedIn" as const);
        },
      });

      const mem = makeMemoryBrowserStorage();
      const routerLayer = Router.static({
        routes: AppRoute,
        url: "/confirm-email?token=tok_confirm_123&next=%2Fws_1",
      });

      const layer = Layer.mergeAll(
        TestHost.layer(),
        routerLayer,
        AuthCommandsLayer.pipe(
          Layer.provide(Layer.mergeAll(mockAuth, mem.layer, FetchHttpClient.layer)),
        ),
      );

      const tr = createTranslator("en");
      const play = yield* HtmlPlay.make(ConfirmEmailPage, {
        email: null,
        locale: "en",
        next: "/ws_1",
        routeTag: "ConfirmEmail",
        token: Redacted.make("tok_confirm_123"),
      }).pipe(Effect.provide(layer));

      yield* play.click(HtmlLocator.role("button", { name: tr.t("VerifyEmailPage.confirm") }));
      assert.deepStrictEqual(seenTokens, ["tok_confirm_123"]);
      yield* play
        .expect(HtmlLocator.role("link", { name: tr.t("VerifyEmailPage.continue") }))
        .toExist();
    }),
  );

  it.effect(
    "runs OAuthConsentPage search params from props and AuthOAuthConsentCommand purely in Effect",
    () =>
      Effect.gen(function* () {
        const activeCalls: string[] = [];
        const consentPayloads: unknown[] = [];

        const mockHttp = Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request, url) => {
            activeCalls.push(url.pathname);

            return Effect.succeed(
              HttpClientResponse.fromWeb(request, new Response("{}", { status: 200 })),
            );
          }).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl("http://app.test"))),
        );

        const mockAuth = AuthService.testLayer({
          oauth2Consent: (payload) => {
            consentPayloads.push(payload);

            return Effect.succeed({ redirected: true });
          },
        });

        const workspacesLayer = AccessUI.Workspaces.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              workspaces: [
                {
                  name: "Studio Alpha",
                  role: "owner" as const,
                  slug: "studio-alpha" as never,
                  workspaceId: "ws_alpha" as never,
                },
              ],
            } as never),
          ),
        );

        const layer = Layer.mergeAll(
          TestHost.layer(),
          workspacesLayer,
          AuthOAuthConsentCommand.layer.pipe(Layer.provide(Layer.merge(mockAuth, mockHttp))),
        ).pipe(Layer.provideMerge(Query.layer()));

        const play = yield* HtmlPlay.make(OAuthConsentPage, {
          activeWorkspaceId: "ws_alpha",
          clientId: "cli_123",
          locale: "en",
          rawScope: "posts:read posts:write",
          signedIn: true,
        }).pipe(Effect.provide(layer));

        const tr = createTranslator("en");

        yield* play.click(HtmlLocator.role("button", { name: tr.t("OAuth.device.approve") }));
        assert.deepStrictEqual(activeCalls, ["/api/oauth/workspace"]);
        assert.strictEqual(consentPayloads.length, 1);
      }),
  );

  it.effect("reads ReviewPage hash fragment through ReadRouterHashCommand and Router.static", () =>
    Effect.gen(function* () {
      const routerLayer = Router.static({
        routes: AppRoute,
        url: "/review#synthetic-review-token-abc",
      });

      const unexpected = () => Effect.die(new Error("unexpected visitor command"));

      const reviewVisitorLayer = Layer.mergeAll(
        ReviewVisitorUI.Visit.toLayer(
          Effect.succeed(() => Effect.fail({ _tag: "Unknown" as const })),
        ),
        ReviewVisitorUI.AddVisitorComment.toLayer(Effect.succeed(unexpected)),
        ReviewVisitorUI.DecideThroughLink.toLayer(Effect.succeed(unexpected)),
      );

      const layer = Layer.mergeAll(
        TestHost.layer(),
        reviewVisitorLayer,
        ReadRouterHashCommand.layer.pipe(Layer.provide(routerLayer)),
      ).pipe(Layer.provideMerge(Query.layer()));

      const play = yield* HtmlPlay.make(ReviewPage, {
        initialLinkId: null,
        locale: "en",
      }).pipe(Effect.provide(layer));

      // Hash was resolved cleanly without reading window.location.hash
      const model = play.root.model();

      assert.isDefined(model);
      assert.notStrictEqual(model?.linkId, null);
      assert.strictEqual(model?.ready, true);
    }),
  );

  it.effect("executes SignOutCommand through AuthService and BrowserStorage", () =>
    Effect.gen(function* () {
      const mem = makeMemoryBrowserStorage();
      let signedOutCalls = 0;

      const mockAuth = AuthService.testLayer({
        signOut: Effect.sync(() => {
          signedOutCalls += 1;
        }),
      });

      resetTabPerson();
      showPerson("user_signout");

      const adaDraftKey = personKeyOf("studio-draft", {
        userId: "user_signout",
        workspaceId: "ws_1",
      });
      const bobDraftKey = personKeyOf("studio-draft", {
        userId: "user_other",
        workspaceId: "ws_1",
      });

      yield* mem.local.set(adaDraftKey, "secret-draft");
      yield* mem.local.set(bobDraftKey, "other-draft");

      const Msg = UiSchema.TaggedEnum({ Clicked: {}, Done: {} });
      const SignOutButton = Html.component({
        message: Msg,
        model: Schema.Boolean,
        name: "TestSignOutButton",
      }).make({
        init: () => false,
        update: {
          Clicked: ($) =>
            $.run(
              SignOutCommand.make({ notice: "accountDeleted", redirectTo: "/login" }).pipe(
                Command.map(() => Msg.Done()),
              ),
            ),
          Done: () => true,
        },
        view: (h, done) => h.button.on("click", () => Msg.Clicked()).children(done ? "Out" : "Go"),
      });

      const signOutLayer = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        SignOutCommand.layer.pipe(Layer.provide(Layer.merge(mockAuth, mem.layer))),
      );

      const play = yield* HtmlPlay.make(SignOutButton, {}).pipe(Effect.provide(signOutLayer));

      yield* play.click(HtmlLocator.role("button", { name: "Go" }));
      yield* play.expect(HtmlLocator.role("button", { name: "Out" })).toExist();

      assert.strictEqual(signedOutCalls, 1);
      assert.strictEqual(mem.localMap.has(adaDraftKey), false);
      assert.strictEqual(mem.localMap.get(bobDraftKey), "other-draft");
      assert.deepStrictEqual(
        yield* takeSignedOutNoticeEffect.pipe(Effect.provide(mem.layer)),
        Option.some("accountDeleted"),
      );

      resetTabPerson();
    }),
  );
});
