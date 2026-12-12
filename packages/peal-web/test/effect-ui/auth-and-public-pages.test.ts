import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted, Schema } from "effect";
import { Query } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AccessUI } from "#api/domain-ui.ts";
import { ShowToastCommand, SignInSettingsQuery } from "#app-context.ts";
import {
  AuthAcceptInvitationCommand,
  AuthApproveDeviceCommand,
  AuthOAuthContinueCommand,
  AuthRequestPasswordResetCommand,
  AuthResetPasswordCommand,
  AuthSignInCommand,
  AuthSignInProviderCommand,
  AuthSignUpCommand,
  AuthVerifyTotpCommand,
  TakeSignedOutNoticeCommand,
} from "#auth/commands.ts";
import { AuthError } from "#auth/service.ts";
import { ReadRouterHashCommand } from "#browser/router-commands.ts";
import { RememberConnectLinkCommand } from "#browser/storage-commands.ts";
import { createTranslator } from "#i18n/translator.ts";
import {
  ForgotPasswordPage,
  InvitationPage,
  LoginPage,
  ResetPasswordPage,
  SignupPage,
} from "#pages/auth.ts";
import {
  ConnectLinkPage,
  DevicePage,
  OAuthWorkspacePage,
  renderContractPage,
  renderDataDeletionPage,
  renderSetupChannelsPage,
} from "#pages/public.ts";

const wsId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");
const noopToast = ShowToastCommand.toLayer(Effect.succeed(() => Effect.void));
const unexpected = () => Effect.die(new Error("unexpected command call in test"));

const openSignInSettings = SignInSettingsQuery.toLayer(
  Effect.succeed(() =>
    Effect.succeed({
      signInProviders: [],
      signUp: "open" as const,
      turnstileSiteKey: null,
    }),
  ),
);

const inviteOnlySettings = SignInSettingsQuery.toLayer(
  Effect.succeed(() =>
    Effect.succeed({
      signInProviders: [],
      signUp: "invitation" as const,
      turnstileSiteKey: null,
    }),
  ),
);

describe("Auth & Public Effect UI pages (Signup, Password Reset, Invitation, Device, OAuth, Contract)", () => {
  it.effect(
    "SignupPage redacts password from MessageLog, handles verification-required response, and respects invite-only mode",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const submitted: Array<{ readonly email: string; readonly password: string }> = [];

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          openSignInSettings,
          AuthSignInProviderCommand.toLayer(Effect.succeed(unexpected)),
          AuthSignUpCommand.toLayer(
            Effect.succeed(({ email, password }) => {
              submitted.push({ email, password: Redacted.value(password) });

              return Effect.succeed({
                _tag: "NeedsConfirmation" as const,
              });
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(SignupPage, {
            initialEmail: null,
            locale: "en",
            next: null,
          });

          yield* play.type(HtmlLocator.label(tr.t("Auth.name")), "Alex Synthetic");
          yield* play.type(HtmlLocator.label(tr.t("Auth.email")), "alex@example.invalid");
          yield* play.type(HtmlLocator.label(tr.t("Auth.password")), "UltraSecretPass#2026");
          yield* play.click(HtmlLocator.role("button", { name: tr.t("SignUpPage.submit") }));

          expect(submitted).toEqual([
            { email: "alex@example.invalid", password: "UltraSecretPass#2026" },
          ]);
          yield* play.expect(Locator.text(tr.t("SignUpPage.checkInbox"))).toExist();

          // Secret redaction invariant: raw password must never appear in MessageLog.
          expect(JSON.stringify(play.root.log())).not.toContain("UltraSecretPass#2026");
        }).pipe(Effect.provide(layers));

        // Invite-only server hides the sign-up form when no invitation is present.
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(SignupPage, {
            initialEmail: null,
            locale: "en",
            next: null,
          });

          yield* play.expect(Locator.text(tr.t("SignUpPage.byInvitation"))).toExist();
          yield* play
            .expect(HtmlLocator.role("button", { name: tr.t("SignUpPage.submit") }))
            .toBeAbsent();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            inviteOnlySettings,
            AuthSignInProviderCommand.toLayer(Effect.succeed(unexpected)),
            AuthSignUpCommand.toLayer(Effect.succeed(unexpected)),
          ]),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("ForgotPasswordPage submits email and renders confirmation state", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const requestedEmails: string[] = [];

      const layers = Layer.mergeAll(
        TestHost.layer(),
        Query.layer(),
        openSignInSettings,
        AuthRequestPasswordResetCommand.toLayer(
          Effect.succeed(({ email }) => {
            requestedEmails.push(email);

            return Effect.void;
          }),
        ),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(ForgotPasswordPage, { locale: "en" });

        yield* play.type(HtmlLocator.label(tr.t("Auth.email")), "reset@example.invalid");
        yield* play.click(HtmlLocator.role("button", { name: tr.t("ForgotPasswordPage.submit") }));

        expect(requestedEmails).toEqual(["reset@example.invalid"]);
        yield* play
          .expect(Locator.text(tr.t("ForgotPasswordPage.sent", { email: "reset@example.invalid" })))
          .toExist();
      }).pipe(Effect.provide(layers));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "ResetPasswordPage guards missing tokens, submits redacted token & password, and never logs secrets",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const calls: Array<{ readonly newPassword: string; readonly token: string }> = [];

        // Missing token shows invalid-link alert without a form.
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(ResetPasswordPage, {
            locale: "en",
            token: null,
          });

          yield* play.expect(Locator.text(tr.t("ResetPasswordPage.invalidTitle"))).toExist();
          yield* play
            .expect(HtmlLocator.role("button", { name: tr.t("ResetPasswordPage.submit") }))
            .toBeAbsent();
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            noopToast,
            AuthResetPasswordCommand.toLayer(Effect.succeed(unexpected)),
          ]),
        );

        // Valid token submits redacted credentials and surfaces failure cleanly.
        const layers = Layer.mergeAll(
          TestHost.layer(),
          noopToast,
          AuthResetPasswordCommand.toLayer(
            Effect.succeed(({ newPassword, token }) => {
              calls.push({
                newPassword: Redacted.value(newPassword),
                token: Redacted.value(token),
              });

              return Effect.fail(
                AuthError.make({ code: "INVALID_TOKEN", message: "Invalid token", status: 400 }),
              );
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(ResetPasswordPage, {
            locale: "en",
            token: Redacted.make("reset-tok-secret-999"),
          });

          yield* play.type(HtmlLocator.label(tr.t("Auth.newPassword")), "BrandNewSecret#2026");
          yield* play.click(HtmlLocator.role("button", { name: tr.t("ResetPasswordPage.submit") }));

          expect(calls).toEqual([
            { newPassword: "BrandNewSecret#2026", token: "reset-tok-secret-999" },
          ]);
          // A token the server no longer takes turns the form into its status page.
          yield* play
            .expect(
              HtmlLocator.role("heading", {
                level: 1,
                name: tr.t("ResetPasswordPage.invalidTitle"),
              }),
            )
            .toExist();

          const serializedLog = JSON.stringify(play.root.log());
          expect(serializedLog).not.toContain("BrandNewSecret#2026");
          expect(serializedLog).not.toContain("reset-tok-secret-999");
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "InvitationPage preserves next-return links when signed out and executes acceptance when signed in",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const acceptedIds: string[] = [];

        // Signed-out visitor sees sign-in and sign-up links preserving the invitation return path.
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(InvitationPage, {
            id: "inv_123",
            locale: "en",
            signedIn: false,
          });

          yield* play
            .expect(HtmlLocator.role("link", { name: tr.t("InvitationPage.signIn") }))
            .toHaveAttribute("href", "/login?next=%2Finvitations%2Finv_123");
          yield* play
            .expect(HtmlLocator.role("link", { name: tr.t("InvitationPage.signUp") }))
            .toHaveAttribute("href", "/signup?next=%2Finvitations%2Finv_123");
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            AuthAcceptInvitationCommand.toLayer(Effect.succeed(unexpected)),
          ]),
        );

        // Signed-in user clicks Accept and surfaces refusal on failure.
        const layers = Layer.mergeAll(
          TestHost.layer(),
          AuthAcceptInvitationCommand.toLayer(
            Effect.succeed(({ id }) => {
              acceptedIds.push(id);

              return Effect.fail(
                AuthError.make({
                  code: "INVITATION_EXPIRED",
                  message: "Invitation expired",
                  status: 410,
                }),
              );
            }),
          ),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(InvitationPage, {
            id: "inv_123",
            locale: "en",
            signedIn: true,
          });

          yield* play.click(HtmlLocator.role("button", { name: tr.t("InvitationPage.accept") }));
          expect(acceptedIds).toEqual(["inv_123"]);
          yield* play.expect(HtmlLocator.role("alert")).toHaveText(tr.t("InvitationPage.failed"));
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect("DevicePage approves a redacted device code without leaking it into MessageLog", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const approvedCodes: string[] = [];

      const layers = Layer.mergeAll(
        TestHost.layer(),
        AuthApproveDeviceCommand.toLayer(
          Effect.succeed(({ userCode }) => {
            approvedCodes.push(Redacted.value(userCode));

            return Effect.void;
          }),
        ),
      );

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(DevicePage, {
          initialCode: null,
          locale: "en",
        });

        yield* play.type(HtmlLocator.label(tr.t("OAuth.device.code")), "WDJB-MJHT");
        yield* play.click(HtmlLocator.role("button", { name: tr.t("OAuth.device.approve") }));

        expect(approvedCodes).toEqual(["WDJB-MJHT"]);
        yield* play.expect(Locator.text(tr.t("OAuth.device.approved"))).toExist();
        expect(JSON.stringify(play.root.log())).not.toContain("WDJB-MJHT");
      }).pipe(Effect.provide(layers));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "OAuthWorkspacePage gates signed-out users and submits selected workspace when signed in",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");
        const chosen: string[] = [];

        const layers = Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          AccessUI.Workspaces.toLayer(
            Effect.succeed(() =>
              Effect.succeed({
                workspaces: [
                  {
                    name: "Maple Studio",
                    role: "owner" as const,
                    slug: Slug.make("maple-studio"),
                    twoStepRequired: false,
                    workspaceId: wsId,
                  },
                ],
              }),
            ),
          ),
          AuthOAuthContinueCommand.toLayer(
            Effect.succeed(({ workspaceId }) => {
              chosen.push(workspaceId);

              return Effect.succeed({ redirectUri: null });
            }),
          ),
        );

        // Signed-out state refuses workspace list and offers a sign-in link preserving the destination.
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(OAuthWorkspacePage, {
            locale: "en",
            signedIn: false,
          });

          yield* play.expect(Locator.text(tr.t("OAuth.signedOut"))).toExist();
          yield* play
            .expect(HtmlLocator.role("link", { name: tr.t("SignInPage.submit") }))
            .toHaveAttribute("href", `/login?next=${encodeURIComponent("/oauth/workspace")}`);
        }).pipe(Effect.provide(layers));

        // Signed-in state lists workspaces and continues OAuth on click.
        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(OAuthWorkspacePage, {
            locale: "en",
            signedIn: true,
          });

          yield* play.expect(Locator.text("Maple Studio")).toExist();
          yield* play.click(
            HtmlLocator.role("button", {
              name: tr.t("OAuth.workspace.continueWith", { workspace: "Maple Studio" }),
            }),
          );
          expect(chosen).toEqual([wsId]);
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "renderContractPage validates missing token on confirmation route without leaking form state",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");

        const ContractHost = Html.component({
          message: Schema.Never,
          model: Schema.Struct({}),
          name: "ContractHost",
        }).make({
          init: () => ({}),
          update: {},
          view: (h) => renderContractPage(h, { kind: "request", locale: "en", token: null }),
        });

        const play = yield* HtmlPlay.make(ContractHost, {});
        yield* play.expect(Locator.text(tr.t("Contract.confirmation.missing"))).toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "ConnectLinkPage keeps hash token redacted out of MessageLog and settles cleanly without crashing on headless SSR",
    () =>
      Effect.gen(function* () {
        const layers = Layer.mergeAll(
          TestHost.layer(),
          ReadRouterHashCommand.toLayer(
            Effect.succeed(() => Effect.succeed("#token=secret-connect-link-token-987")),
          ),
          RememberConnectLinkCommand.toLayer(Effect.succeed(() => Effect.void)),
        );

        yield* Effect.gen(function* () {
          const play = yield* HtmlPlay.make(ConnectLinkPage, {
            locale: "en",
            token: null,
          });

          yield* play.expect(HtmlLocator.role("alert")).toExist();
          expect(JSON.stringify(play.root.log())).not.toContain("secret-connect-link-token-987");
        }).pipe(Effect.provide(layers));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "renderDataDeletionPage renders the deletion code and renderSetupChannelsPage wires channel setup & sign-out",
    () =>
      Effect.gen(function* () {
        const tr = createTranslator("en");

        const DeletionHost = Html.component({
          message: Schema.Never,
          model: Schema.Struct({}),
          name: "DeletionHost",
        }).make({
          init: () => ({}),
          update: {},
          view: (h) =>
            renderDataDeletionPage(h, { code: "del_synthetic_confirm_01", locale: "en" }),
        });

        const deletionPlay = yield* HtmlPlay.make(DeletionHost, {});
        yield* deletionPlay.expect(Locator.text(tr.t("DataDeletionPage.title"))).toExist();
        yield* deletionPlay.expect(Locator.text("del_synthetic_confirm_01")).toExist();

        const SetupMsg = Schema.TaggedStruct("SignedOut", {});
        const SetupHost = Html.component({
          message: SetupMsg,
          model: Schema.Struct({ signedOut: Schema.Boolean }),
          name: "SetupHost",
        }).make({
          init: () => ({ signedOut: false }),
          update: {
            SignedOut: ($) => $.evolve({ signedOut: true }),
          },
          view: (h, model) =>
            h.div.children(
              model.signedOut && h.span("signed-out-flag"),
              renderSetupChannelsPage(h, {
                locale: "en",
                onSignOut: SetupMsg.make({}),
                user: {
                  activeWorkspaceId: wsId,
                  email: "owner@example.invalid",
                  emailVerified: true,
                  id: "user_owner_synthetic",
                  impersonatedBy: null,
                  language: "en",
                  name: "Synthetic Owner",
                  role: "user",
                  twoFactorEnabled: false,
                },
                workspaceId: wsId,
              }),
            ),
        });

        const setupPlay = yield* HtmlPlay.make(SetupHost, {});
        yield* setupPlay
          .expect(HtmlLocator.role("heading", { level: 1, name: tr.t("SetupCard.title") }))
          .toExist();
        yield* setupPlay.expect(Locator.text(tr.t("SetupCard.description"))).toExist();
        yield* setupPlay.expect(Locator.text("Tick the platforms")).toBeAbsent();
        yield* setupPlay
          .expect(HtmlLocator.role("group", { name: tr.t("SetupCard.listLabel") }))
          .toExist();
        yield* setupPlay
          .expect(Locator.attr("data-setup-skip", "true"))
          .toHaveAttribute("href", `/${wsId}`);
        yield* setupPlay
          .expect(HtmlLocator.role("link", { name: tr.t("SetupCard.notNow") }))
          .toHaveAttribute("href", `/${wsId}`);
        yield* setupPlay
          .expect(HtmlLocator.role("link", { name: tr.t("WorkspaceShell.pages.newChannel") }))
          .toHaveCount(1);
        yield* setupPlay
          .expect(HtmlLocator.role("link", { name: tr.t("WorkspaceShell.pages.newChannel") }))
          .toHaveAttribute("href", `/${wsId}/channels/new`);
        yield* setupPlay
          .expect(HtmlLocator.role("button", { name: tr.t("SetupCard.connect", { count: 0 }) }))
          .toBeAbsent();
        yield* setupPlay.click(HtmlLocator.role("button", { name: "Sign out" }));
        yield* setupPlay.expect(Locator.text("signed-out-flag")).toExist();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );

  it.effect(
    "the signed-out language switch preserves the current page path instead of linking to /login",
    () =>
      Effect.gen(function* () {
        const forgotPlay = yield* HtmlPlay.make(ForgotPasswordPage, { locale: "en" }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            openSignInSettings,
            AuthRequestPasswordResetCommand.toLayer(Effect.succeed(unexpected)),
          ]),
        );

        yield* forgotPlay
          .expect(HtmlLocator.role("link", { name: "English" }))
          .toHaveAttribute("href", "/forgot-password");
        yield* forgotPlay
          .expect(HtmlLocator.role("link", { name: "Français" }))
          .toHaveAttribute("href", "/fr/forgot-password");

        const devicePlay = yield* HtmlPlay.make(DevicePage, {
          initialCode: null,
          locale: "fr",
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            AuthApproveDeviceCommand.toLayer(Effect.succeed(unexpected)),
          ]),
        );

        yield* devicePlay
          .expect(HtmlLocator.role("link", { name: "English" }))
          .toHaveAttribute("href", "/device");
        yield* devicePlay
          .expect(HtmlLocator.role("link", { name: "Français" }))
          .toHaveAttribute("href", "/fr/device");

        const CancelHost = Html.component({
          message: Schema.Never,
          model: Schema.Null,
          name: "CancelLocaleHost",
        }).make({
          init: () => null,
          update: {},
          view: (h) => renderContractPage(h, { kind: "cancel", locale: "en", token: null }),
        });

        const cancelPlay = yield* HtmlPlay.make(CancelHost, {}).pipe(
          Effect.provide(TestHost.layer()),
        );

        yield* cancelPlay
          .expect(HtmlLocator.role("link", { name: "English" }))
          .toHaveAttribute("href", "/cancel");
        yield* cancelPlay
          .expect(HtmlLocator.role("link", { name: "Français" }))
          .toHaveAttribute("href", "/fr/cancel");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "LoginPage and SignupPage show a clear password-and-code guidance notice and hide OAuth buttons on two_step_password refusal",
    () =>
      Effect.gen(function* () {
        const googleSettings = SignInSettingsQuery.toLayer(
          Effect.succeed(() =>
            Effect.succeed({
              signInProviders: [{ id: "google" as const, name: "Google" }],
              signUp: "open" as const,
              turnstileSiteKey: null,
            }),
          ),
        );

        const trFr = createTranslator("fr");
        const loginPlay = yield* HtmlPlay.make(LoginPage, {
          from: "provider",
          initialError: "two_step_password",
          locale: "fr",
          next: null,
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            googleSettings,
            noopToast,
            TakeSignedOutNoticeCommand.toLayer(Effect.succeed(() => Effect.succeed(null))),
            AuthSignInCommand.toLayer(Effect.succeed(unexpected)),
            AuthSignInProviderCommand.toLayer(Effect.succeed(unexpected)),
            AuthVerifyTotpCommand.toLayer(Effect.succeed(unexpected)),
          ]),
        );

        yield* loginPlay
          .expect(Locator.text(trFr.t("Auth.errors.PROVIDER_TWO_STEP_PASSWORD_TITLE")))
          .toExist();
        yield* loginPlay
          .expect(Locator.text(trFr.t("Auth.errors.PROVIDER_TWO_STEP_PASSWORD")))
          .toExist();
        yield* loginPlay
          .expect(
            HtmlLocator.role("button", {
              name: trFr.t("Auth.providers.continueWith", { name: "Google" }),
            }),
          )
          .toBeAbsent();
        yield* loginPlay.expect(HtmlLocator.label(trFr.t("Auth.email"))).toExist();
        yield* loginPlay.expect(HtmlLocator.label(trFr.t("Auth.password"))).toExist();

        const trEn = createTranslator("en");
        const signupPlay = yield* HtmlPlay.make(SignupPage, {
          from: "provider",
          initialEmail: null,
          initialError: "two_step_password",
          locale: "en",
          next: null,
        }).pipe(
          Effect.provide([
            TestHost.layer(),
            Query.layer(),
            googleSettings,
            AuthSignInProviderCommand.toLayer(Effect.succeed(unexpected)),
            AuthSignUpCommand.toLayer(Effect.succeed(unexpected)),
          ]),
        );

        yield* signupPlay
          .expect(Locator.text(trEn.t("Auth.errors.PROVIDER_TWO_STEP_PASSWORD_TITLE")))
          .toExist();
        yield* signupPlay
          .expect(HtmlLocator.role("link", { name: trEn.t("SignInPage.submit") }))
          .toHaveAttribute("href", "/login?error=two_step_password&from=provider");
        yield* signupPlay
          .expect(HtmlLocator.role("button", { name: trEn.t("SignUpPage.submit") }))
          .toBeAbsent();
      }).pipe(Effect.scoped),
  );
});
