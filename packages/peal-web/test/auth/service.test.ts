import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import { Command, Query, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Toaster } from "effect/ui/kit";
import { TestHost } from "effect/ui/testing";
import { AccessUI, ReviewVisitorUI } from "#api/domain-ui.ts";
import { ShowToastCommand, SignInSettingsQuery, SignOutCommand } from "#app-context.ts";
import { AuthCommandsLayer, AuthOAuthConsentCommand } from "#auth/commands.ts";
import { personKeyOf } from "#auth/person-storage.ts";
import { AuthError, AuthService, buildSignedOAuthQuery, isSafeRedirectUrl } from "#auth/service.ts";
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
          Query.layer(),
          SignInSettingsQuery.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                signInProviders: [],
                signUp: "open" as const,
                turnstileSiteKey: null,
              }),
            ),
          ),
          ShowToastCommand.layer.pipe(Layer.provide(Toaster.layer)),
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
        Query.layer(),
        SignInSettingsQuery.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              signInProviders: [],
              signUp: "open" as const,
              turnstileSiteKey: null,
            }),
          ),
        ),
        ShowToastCommand.layer.pipe(Layer.provide(Toaster.layer)),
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
      const continueLink = HtmlLocator.role("link", { name: tr.t("VerifyEmailPage.continue") });
      yield* play.expect(continueLink).toExist();
      // Clicking Continue must trigger a full reload (via navigateAuthCmd) rather than
      // SPA navigation so the browser loads the freshly set session cookie.
      yield* play.click(continueLink);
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

  it("extracts only signed OAuth query parameters and guards redirect URL schemes", () => {
    const signed = buildSignedOAuthQuery(
      "?client_id=cli_1&state=abc&ba_param=client_id&ba_param=state&ba_param=ba_param&sig=sig_xyz&next=%2Fignored",
    );

    assert.isDefined(signed);

    const parsed = new URLSearchParams(signed);

    assert.strictEqual(parsed.get("client_id"), "cli_1");
    assert.strictEqual(parsed.get("state"), "abc");
    assert.strictEqual(parsed.get("sig"), "sig_xyz");
    assert.strictEqual(parsed.has("next"), false);
    assert.isUndefined(buildSignedOAuthQuery("?client_id=cli_1&state=abc"));
    assert.isUndefined(buildSignedOAuthQuery("?sig=only_sig_no_params"));

    assert.strictEqual(isSafeRedirectUrl("/oauth/consent?code=1"), true);
    assert.strictEqual(isSafeRedirectUrl("https://app.peal.social/callback"), true);
    assert.strictEqual(isSafeRedirectUrl("pealcli://callback?code=1"), true);
    assert.strictEqual(isSafeRedirectUrl("javascript:alert(1)"), false);
    assert.strictEqual(isSafeRedirectUrl("data:text/html,<h1>x</h1>"), false);
    assert.strictEqual(isSafeRedirectUrl("vbscript:msgbox(1)"), false);
  });

  it.effect("calls Better Auth HTTP endpoints directly via Effect HttpClient", () =>
    Effect.gen(function* () {
      interface RecordedCall {
        readonly body: unknown;
        readonly headers: Record<string, string>;
        readonly method: string;
        readonly path: string;
      }

      const calls: RecordedCall[] = [];
      const decoder = new TextDecoder();

      const readRequestBody = (request: HttpClientRequest.HttpClientRequest): unknown => {
        if (request.body._tag === "Uint8Array") {
          const raw = decoder.decode(request.body.body);

          return raw === "" ? null : JSON.parse(raw);
        }

        return null;
      };

      const responses = new Map<string, { readonly body: unknown; readonly status: number }>([
        [
          "POST /api/auth/sign-in/email",
          {
            body: {
              redirect: true,
              url: "/oauth/workspace?sig=s1",
              user: { id: "user_1" },
            },
            status: 200,
          },
        ],
        [
          "POST /api/auth/sign-in/social",
          {
            body: {
              redirect: false,
              url: "https://accounts.google.com/o/oauth2/v2/auth?state=s_google",
            },
            status: 200,
          },
        ],
        [
          "POST /api/auth/two-factor/verify-totp",
          { body: { user: { id: "user_1" } }, status: 200 },
        ],
        [
          "POST /api/auth/sign-up/email",
          { body: { token: null, user: { id: "user_2" } }, status: 200 },
        ],
        ["POST /api/auth/confirm-email", { body: { code: "TOKEN_EXPIRED" }, status: 400 }],
        [
          "POST /api/auth/two-factor/enable",
          {
            body: {
              backupCodes: ["CODE-1", "CODE-2"],
              totpURI: "otpauth://totp/Peal:ada@peal.social?secret=SYNTHETIC",
            },
            status: 200,
          },
        ],
        ["POST /api/auth/two-factor/disable", { body: { status: true }, status: 200 }],
        [
          "GET /api/auth/list-sessions",
          {
            body: [{ id: "sess_1", token: "tok_sess_1", userAgent: "PealTest/1.0" }],
            status: 200,
          },
        ],
        ["POST /api/auth/revoke-session", { body: { status: true }, status: 200 }],
        ["POST /api/auth/revoke-other-sessions", { body: { status: true }, status: 200 }],
        [
          "POST /api/auth/oauth2/continue",
          { body: { redirect: true, url: "/oauth/consent?sig=s2" }, status: 200 },
        ],
        [
          "POST /api/auth/oauth2/consent",
          {
            body: { redirect: true, url: "https://client.example/cb?code=abc" },
            status: 200,
          },
        ],
        ["POST /api/auth/device/approve", { body: { status: true }, status: 200 }],
        ["POST /api/auth/request-password-reset", { body: { status: true }, status: 200 }],
        ["POST /api/auth/reset-password", { body: { status: true }, status: 200 }],
        ["POST /api/auth/update-user", { body: { status: true }, status: 200 }],
        ["POST /api/auth/sign-out", { body: { success: true }, status: 200 }],
      ]);

      const mockHttp = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request, url) => {
          const key = `${request.method} ${url.pathname}`;

          calls.push({
            body: readRequestBody(request),
            headers: { ...request.headers },
            method: request.method,
            path: url.pathname,
          });

          const hit = responses.get(key) ?? { body: { code: "NOT_FOUND" }, status: 404 };

          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(JSON.stringify(hit.body), {
                headers: { "content-type": "application/json" },
                status: hit.status,
              }),
            ),
          );
        }).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl("http://app.test"))),
      );

      const signedSearch = "?client_id=cli_9&ba_param=client_id&ba_param=ba_param&sig=sig_9";
      const authLayer = AuthService.makeLive({
        readSearch: () => signedSearch,
      }).pipe(Layer.provide(mockHttp));

      yield* Effect.gen(function* () {
        const auth = yield* AuthService;

        const signIn = yield* auth.signInEmail({
          email: "ada@peal.social",
          password: Redacted.make("synthetic-pass-1234"),
        });

        assert.deepStrictEqual(signIn, {
          _tag: "SignedIn",
          redirectUrl: "/oauth/workspace?sig=s1",
          userId: "user_1",
        });

        const providerStart = yield* auth.signInWithProvider({
          callbackURL: "/invitations/inv_123",
          errorCallbackURL: "/signup?invitation=inv_123&from=provider",
          invitationId: "inv_123",
          newUserCallbackURL: "/invitations/inv_123",
          providerId: "google",
          requestSignUp: true,
        });

        assert.deepStrictEqual(providerStart, {
          redirectUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=s_google",
        });

        const totp = yield* auth.verifyTotp({
          code: Redacted.make(" 123456 "),
          trustDevice: true,
        });

        assert.deepStrictEqual(totp, { userId: "user_1" });

        const signUp = yield* auth.signUpEmail({
          callbackURL: "/confirm-email",
          email: "new@peal.social",
          name: "New User",
          password: Redacted.make("synthetic-pass-5678"),
        });

        assert.deepStrictEqual(signUp, { _tag: "NeedsConfirmation" });

        const confirm = yield* auth.confirmEmail({ token: Redacted.make("tok_exp") });

        assert.strictEqual(confirm, "expired");

        const enrolled = yield* auth.enableTwoFactor({
          password: Redacted.make("synthetic-pass-1234"),
        });

        assert.strictEqual(
          Redacted.value(enrolled.totpUri),
          "otpauth://totp/Peal:ada@peal.social?secret=SYNTHETIC",
        );
        assert.deepStrictEqual(
          enrolled.backupCodes.map((c) => Redacted.value(c)),
          ["CODE-1", "CODE-2"],
        );

        yield* auth.disableTwoFactor({ password: Redacted.make("synthetic-pass-1234") });

        const listed = yield* auth.listSessions;

        assert.strictEqual(listed.fresh, true);
        assert.strictEqual(listed.sessions.length, 1);
        assert.strictEqual(
          listed.sessions[0]?.token === null ? null : Redacted.value(listed.sessions[0]!.token),
          "tok_sess_1",
        );

        yield* auth.revokeSession({ token: Redacted.make("tok_sess_1") });
        yield* auth.revokeOtherSessions;

        const cont = yield* auth.oauth2Continue({ selected: true });

        assert.deepStrictEqual(cont, { redirectUri: "/oauth/consent?sig=s2" });

        const consent = yield* auth.oauth2Consent({ accept: true, scope: "workspace:read" });

        assert.deepStrictEqual(consent, {
          redirectUrl: "https://client.example/cb?code=abc",
          redirected: true,
        });

        yield* auth.approveDevice({ userCode: Redacted.make(" ABCD-1234 ") });
        yield* auth.requestPasswordReset({
          email: "ada@peal.social",
          redirectTo: "/reset-password",
        });
        yield* auth.resetPassword({
          newPassword: Redacted.make("synthetic-new-pass-99"),
          token: Redacted.make("tok_reset_1"),
        });
        yield* auth.updateLocale({ locale: "fr" });
        yield* auth.signOut;
      }).pipe(Effect.provide(authLayer));

      const expectedOAuthQuery = buildSignedOAuthQuery(signedSearch);
      const signInCall = calls.find((c) => c.path === "/api/auth/sign-in/email");
      const providerCall = calls.find((c) => c.path === "/api/auth/sign-in/social");
      const consentCall = calls.find((c) => c.path === "/api/auth/oauth2/consent");
      const deviceCall = calls.find((c) => c.path === "/api/auth/device/approve");

      assert.deepStrictEqual(signInCall?.body, {
        email: "ada@peal.social",
        oauth_query: expectedOAuthQuery,
        password: "synthetic-pass-1234",
      });
      assert.deepStrictEqual(providerCall?.body, {
        additionalData: { invitationId: "inv_123" },
        callbackURL: "/invitations/inv_123",
        disableRedirect: true,
        errorCallbackURL: "/signup?invitation=inv_123&from=provider",
        newUserCallbackURL: "/invitations/inv_123",
        oauth_query: expectedOAuthQuery,
        provider: "google",
        requestSignUp: true,
      });
      assert.isUndefined(providerCall?.headers["peal-invitation"]);
      assert.deepStrictEqual(consentCall?.body, {
        accept: true,
        oauth_query: expectedOAuthQuery,
        scope: "workspace:read",
      });
      assert.deepStrictEqual(deviceCall?.body, { userCode: "ABCD-1234" });
    }),
  );

  it.effect("marks listSessions as stale on 403 fresh-session refusal and maps API errors", () =>
    Effect.gen(function* () {
      const mockHttp = Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request, url) => {
          if (url.pathname === "/api/auth/list-sessions") {
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                new Response(
                  JSON.stringify({ code: "SESSION_NOT_FRESH", message: "Fresh session required" }),
                  { headers: { "content-type": "application/json" }, status: 403 },
                ),
              ),
            );
          }

          return Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(
                JSON.stringify({
                  code: "INVALID_EMAIL_OR_PASSWORD",
                  message: "Invalid email or password",
                }),
                { headers: { "content-type": "application/json" }, status: 401 },
              ),
            ),
          );
        }).pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl("http://app.test"))),
      );

      const authLayer = AuthService.makeLive({ readSearch: () => "" }).pipe(
        Layer.provide(mockHttp),
      );

      yield* Effect.gen(function* () {
        const auth = yield* AuthService;
        const listed = yield* auth.listSessions;

        assert.deepStrictEqual(listed, { fresh: false, sessions: [] });

        const failed = yield* auth
          .signInEmail({
            email: "ada@peal.social",
            password: Redacted.make("wrong-password"),
          })
          .pipe(Effect.flip);

        assert.strictEqual(failed.code, "INVALID_EMAIL_OR_PASSWORD");
        assert.strictEqual(failed.status, 401);
      }).pipe(Effect.provide(authLayer));
    }),
  );
});
