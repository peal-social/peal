// The signed-out pages (DESIGN.md, Signed-out pages): every field keeps its
// visible label, a refusal about one field shows under it and takes focus
// there, any other refusal is the form's alert, a form that gives way to its
// status moves focus to the page's heading, and the language switch names
// the current language.
import { describe, expect, it } from "@effect/vitest";
import { Effect, Layer, Redacted } from "effect";
import { Query, Router } from "effect/ui";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { ShowToastCommand, SignInSettingsQuery } from "#app-context.ts";
import {
  AuthAcceptInvitationCommand,
  AuthApproveDeviceCommand,
  AuthConfirmEmailCommand,
  AuthRequestPasswordResetCommand,
  AuthResetPasswordCommand,
  AuthSignInCommand,
  AuthSignInProviderCommand,
  AuthSignUpCommand,
  AuthVerifyTotpCommand,
  TakeSignedOutNoticeCommand,
} from "#auth/commands.ts";
import { fieldOfError } from "#auth/field-errors.ts";
import { deviceRefusalOf, invitationRefusalOf } from "#auth/refusals.ts";
import { AuthError } from "#auth/service.ts";
import { createTranslator } from "#i18n/translator.ts";
import {
  ConfirmEmailPage,
  ForgotPasswordPage,
  InvitationPage,
  LoginPage,
  ResetPasswordPage,
  SignupPage,
} from "#pages/auth.ts";
import { DevicePage } from "#pages/public.ts";
import { AppRoute } from "#routes.ts";
import {
  DeviceWorkbenchCases,
  ForgotPasswordWorkbenchCases,
  InvitationWorkbenchCases,
  LoginWorkbenchCases,
  SignupWorkbenchCases,
} from "#workbench.cases.ts";

const unexpected = () => Effect.die(new Error("unexpected command call in test"));

const openSignInSettings = SignInSettingsQuery.toLayer(
  Effect.succeed(() =>
    Effect.succeed({ signInProviders: [], signUp: "open" as const, turnstileSiteKey: null }),
  ),
);

const refusal = (code: string, status = 400) =>
  AuthError.make({ code, message: "Refused", status });

const loginLayers = (
  signIn: () => Effect.Effect<{ readonly _tag: "TwoFactorRequired" }, AuthError>,
) =>
  Layer.mergeAll(
    TestHost.layer(),
    Query.layer(),
    openSignInSettings,
    ShowToastCommand.toLayer(Effect.succeed(() => Effect.void)),
    TakeSignedOutNoticeCommand.toLayer(Effect.succeed(() => Effect.succeed(null))),
    AuthSignInCommand.toLayer(Effect.succeed(signIn)),
    AuthSignInProviderCommand.toLayer(Effect.succeed(unexpected)),
    AuthVerifyTotpCommand.toLayer(Effect.succeed(unexpected)),
  );

const loginProps = { initialError: null, locale: "en" as const, next: null };

describe("signed-out pages", () => {
  it("puts a refusal under the one field it is about, and only in a form that has it", () => {
    expect(fieldOfError("INVALID_EMAIL", ["email", "password"])).toBe("email");
    expect(fieldOfError("PASSWORD_TOO_SHORT", ["name", "email", "password"])).toBe("password");
    expect(fieldOfError("INVALID_CODE", ["code"])).toBe("code");
    // "Wrong email or password" names both fields: it stays the form's.
    expect(fieldOfError("INVALID_EMAIL_OR_PASSWORD", ["email", "password"])).toBeNull();
    expect(fieldOfError("TOO_MANY_REQUESTS", ["email", "password"])).toBeNull();
    // The second step has no email field.
    expect(fieldOfError("INVALID_EMAIL", ["code"])).toBeNull();
    expect(fieldOfError("constructor", ["email"])).toBeNull();
    expect(fieldOfError(null, ["email"])).toBeNull();
  });

  it.effect("labels the sign-in fields for password managers and names one heading", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const play = yield* HtmlPlay.make(LoginPage, loginProps);

      yield* play.expect(HtmlLocator.role("heading", { level: 1 })).toHaveCount(1);
      yield* play
        .expect(HtmlLocator.role("heading", { level: 1, name: tr.t("SignInPage.title") }))
        .toExist();
      yield* play
        .expect(HtmlLocator.label(tr.t("Auth.email")))
        .toHaveAttribute("autocomplete", "username");
      yield* play
        .expect(HtmlLocator.label(tr.t("Auth.password")))
        .toHaveAttribute("autocomplete", "current-password");
      yield* play
        .expect(HtmlLocator.role("link", { name: tr.t("SignInPage.forgotPassword") }))
        .toHaveAttribute("href", "/forgot-password");
      yield* play
        .expect(HtmlLocator.role("link", { name: tr.t("SignInPage.signUp") }))
        .toHaveAttribute("href", "/signup");
    }).pipe(Effect.provide(loginLayers(unexpected))),
  );

  it.effect("shows a refused email under its field, points the field at it and focuses it", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const play = yield* HtmlPlay.make(LoginPage, loginProps);
      const email = HtmlLocator.label(tr.t("Auth.email"));

      yield* play.type(email, "robin@example.invalid");
      yield* play.type(HtmlLocator.label(tr.t("Auth.password")), "SyntheticPass#2026");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("SignInPage.submit") }));

      // Focus reads the error through aria-describedby: it is no alert, so
      // it is read once, and no form alert repeats it.
      yield* play.expect(Locator.text(tr.t("Auth.errors.INVALID_EMAIL"))).toExist();
      yield* play.expect(HtmlLocator.role("alert")).toBeAbsent();
      yield* play.expect(email).toHaveAttribute("aria-invalid", "true");
      yield* play.expect(email).toHaveAttribute("aria-describedby", /\S/u);
      yield* play.expect(email).toBeFocused();
    }).pipe(Effect.provide(loginLayers(() => Effect.fail(refusal("INVALID_EMAIL"))))),
  );

  it.effect("keeps a wrong email or password, and a rate limit, in the form's alert", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      let calls = 0;

      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(LoginPage, loginProps);
        const email = HtmlLocator.label(tr.t("Auth.email"));

        yield* play.type(email, "robin@example.invalid");
        yield* play.type(HtmlLocator.label(tr.t("Auth.password")), "WrongPass#2026");
        yield* play.click(HtmlLocator.role("button", { name: tr.t("SignInPage.submit") }));

        yield* play
          .expect(HtmlLocator.role("alert"))
          .toHaveText(tr.t("Auth.errors.INVALID_EMAIL_OR_PASSWORD"));
        yield* play.expect(email).toHaveAttribute("aria-invalid", false);

        yield* play.click(HtmlLocator.role("button", { name: tr.t("SignInPage.submit") }));
        yield* play
          .expect(HtmlLocator.role("alert"))
          .toHaveText(tr.t("Auth.errors.TOO_MANY_REQUESTS"));
        expect(calls).toBe(2);
        expect(JSON.stringify(play.root.log())).not.toContain("WrongPass#2026");
      }).pipe(
        Effect.provide(
          loginLayers(() => {
            calls += 1;

            return Effect.fail(
              calls === 1 ? refusal("INVALID_EMAIL_OR_PASSWORD", 401) : refusal("", 429),
            );
          }),
        ),
      );
    }),
  );

  it.effect("shows a refused new password under its field with its hint", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const play = yield* HtmlPlay.make(SignupPage, {
        initialEmail: null,
        locale: "en",
        next: null,
      });
      const password = HtmlLocator.label(tr.t("Auth.password"));

      yield* play
        .expect(HtmlLocator.label(tr.t("Auth.name")))
        .toHaveAttribute("autocomplete", "name");
      yield* play
        .expect(HtmlLocator.label(tr.t("Auth.email")))
        .toHaveAttributes({ autocomplete: "username", type: "email" });
      yield* play.expect(password).toHaveAttribute("autocomplete", "new-password");
      yield* play.expect(Locator.text(tr.t("Auth.passwordHint"))).toExist();

      yield* play.type(HtmlLocator.label(tr.t("Auth.name")), "Robin Example");
      yield* play.type(HtmlLocator.label(tr.t("Auth.email")), "robin@example.invalid");
      yield* play.type(password, "short");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("SignUpPage.submit") }));

      yield* play.expect(Locator.text(tr.t("Auth.errors.PASSWORD_TOO_SHORT"))).toExist();
      yield* play.expect(HtmlLocator.role("alert")).toBeAbsent();
      yield* play.expect(password).toHaveAttribute("aria-invalid", "true");
      yield* play.expect(password).toBeFocused();
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          openSignInSettings,
          AuthSignInProviderCommand.toLayer(Effect.succeed(unexpected)),
          AuthSignUpCommand.toLayer(
            Effect.succeed(() => Effect.fail(refusal("PASSWORD_TOO_SHORT"))),
          ),
        ),
      ),
    ),
  );

  it.effect("moves focus to the heading when the form gives way to its status", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const play = yield* HtmlPlay.make(ForgotPasswordPage, { locale: "en" });

      yield* play.type(HtmlLocator.label(tr.t("Auth.email")), "robin@example.invalid");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("ForgotPasswordPage.submit") }));

      const heading = HtmlLocator.role("heading", {
        level: 1,
        name: tr.t("SignUpPage.checkInbox"),
      });

      yield* play.expect(heading).toBeFocused();
      yield* play
        .expect(HtmlLocator.role("link", { name: tr.t("ForgotPasswordPage.back") }))
        .toHaveAttribute("href", "/login");
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          TestHost.layer(),
          Query.layer(),
          openSignInSettings,
          AuthRequestPasswordResetCommand.toLayer(Effect.succeed(() => Effect.void)),
        ),
      ),
    ),
  );

  it.effect("offers a new link when a reset link no longer works", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const play = yield* HtmlPlay.make(ResetPasswordPage, { locale: "en", token: null });

      yield* play
        .expect(
          HtmlLocator.role("heading", { level: 1, name: tr.t("ResetPasswordPage.invalidTitle") }),
        )
        .toExist();
      yield* play
        .expect(HtmlLocator.role("link", { name: tr.t("ResetPasswordPage.requestAgain") }))
        .toHaveAttribute("href", "/forgot-password");
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          TestHost.layer(),
          ShowToastCommand.toLayer(Effect.succeed(() => Effect.void)),
          AuthResetPasswordCommand.toLayer(Effect.succeed(unexpected)),
        ),
      ),
    ),
  );

  it("reads a refused device approval and a refused invitation from their status and code", () => {
    expect(deviceRefusalOf({ code: "INVALID_USER_CODE", status: 400 })).toBe("code");
    // An answer that named no code is no verdict on the code.
    expect(deviceRefusalOf({ code: "DEVICE_FAILED", status: 400 })).toBe("unknown");
    expect(deviceRefusalOf({ code: "UNAUTHORIZED", status: 401 })).toBe("signedOut");
    expect(deviceRefusalOf({ code: "IMPERSONATION_REFUSED", status: 403 })).toBe("impersonating");
    expect(deviceRefusalOf({ code: "", status: 429 })).toBe("rateLimited");
    expect(deviceRefusalOf({ code: "INTERNAL", status: 500 })).toBe("unknown");
    // No answer at all: the network failed.
    expect(deviceRefusalOf({ code: "DEVICE_FAILED" })).toBe("unknown");

    expect(invitationRefusalOf({ code: "UNAUTHORIZED", status: 401 })).toBe("signedOut");
    expect(invitationRefusalOf({ code: "MEMBER_LIMIT_REACHED", status: 403 })).toBe(
      "Auth.errors.MEMBER_LIMIT_REACHED",
    );
    expect(invitationRefusalOf({ code: "", status: 429 })).toBe("Auth.errors.TOO_MANY_REQUESTS");
    expect(invitationRefusalOf({ code: "INVITATION_NOT_FOUND", status: 404 })).toBe(
      "InvitationPage.failed",
    );
    expect(invitationRefusalOf({ code: "ACCEPT_FAILED", status: 500 })).toBe("Auth.errors.UNKNOWN");
    expect(invitationRefusalOf({ code: "ACCEPT_FAILED" })).toBe("Auth.errors.UNKNOWN");
  });

  it.effect("keeps the device code field for the terminal's code, not the browser's", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const play = yield* HtmlPlay.make(DevicePage, { initialCode: "WDJB-MJHT", locale: "en" });

      yield* play.expect(HtmlLocator.label(tr.t("OAuth.device.code"))).toHaveAttributes({
        autocapitalize: "characters",
        autocomplete: "off",
        spellcheck: "false",
      });
      // The language switch keeps the code the terminal opened the page with.
      yield* play
        .expect(HtmlLocator.role("link", { name: "Français" }))
        .toHaveAttribute("href", "/fr/device?user_code=WDJB-MJHT");
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          TestHost.layer(),
          AuthApproveDeviceCommand.toLayer(Effect.succeed(unexpected)),
        ),
      ),
    ),
  );

  const approvalRefused = (failure: AuthError) =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const play = yield* HtmlPlay.make(DevicePage, { initialCode: null, locale: "en" });
      const code = HtmlLocator.label(tr.t("OAuth.device.code"));

      yield* play.type(code, "WDJB-MJHT");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("OAuth.device.approve") }));
      expect(JSON.stringify(play.root.log())).not.toContain("WDJB-MJHT");

      return { code, play, tr };
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          TestHost.layer(),
          AuthApproveDeviceCommand.toLayer(
            Effect.succeed(({ userCode }) => {
              expect(Redacted.value(userCode)).toBe("WDJB-MJHT");

              return Effect.fail(failure);
            }),
          ),
        ),
      ),
    );

  it.effect("shows a refused device code (400 with its code) under its field and focuses it", () =>
    Effect.gen(function* () {
      const { code, play, tr } = yield* approvalRefused(refusal("INVALID_USER_CODE"));

      yield* play.expect(Locator.text(tr.t("OAuth.device.invalid"))).toExist();
      yield* play.expect(code).toHaveAttribute("aria-invalid", "true");
      yield* play.expect(code).toBeFocused();
      yield* play.expect(HtmlLocator.role("alert")).toBeAbsent();
    }),
  );

  it.effect("asks to sign in when the session ended (401), coming back with the code", () =>
    Effect.gen(function* () {
      const { code, play, tr } = yield* approvalRefused(refusal("UNAUTHORIZED", 401));

      yield* play.expect(HtmlLocator.role("alert")).toHaveText(tr.t("OAuth.device.signedOut"));
      yield* play.expect(code).toHaveAttribute("aria-invalid", false);
      yield* play
        .expect(HtmlLocator.role("link", { name: tr.t("SignInPage.submit") }))
        .toHaveAttribute(
          "href",
          `/login?next=${encodeURIComponent("/device?user_code=WDJB-MJHT")}`,
        );
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("OAuth.device.approve") }))
        .toBeAbsent();
    }),
  );

  it.effect("says staff acting as someone may not approve (403) in the form's alert", () =>
    Effect.gen(function* () {
      const { code, play, tr } = yield* approvalRefused(refusal("IMPERSONATION_REFUSED", 403));

      yield* play
        .expect(HtmlLocator.role("alert"))
        .toHaveText(tr.t("Settings.errors.impersonating"));
      yield* play.expect(code).toHaveAttribute("aria-invalid", false);
    }),
  );

  it.effect("says a failure to try again (500) and a rate limit (429) in the form's alert", () =>
    Effect.gen(function* () {
      const failed = yield* approvalRefused(refusal("INTERNAL", 500));

      yield* failed.play
        .expect(HtmlLocator.role("alert"))
        .toHaveText(failed.tr.t("Auth.errors.UNKNOWN"));
      yield* failed.play.expect(failed.code).toHaveAttribute("aria-invalid", false);

      const limited = yield* approvalRefused(refusal("", 429));

      yield* limited.play
        .expect(HtmlLocator.role("alert"))
        .toHaveText(limited.tr.t("Auth.errors.TOO_MANY_REQUESTS"));
    }),
  );

  const acceptRefused = (failure: AuthError) =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const play = yield* HtmlPlay.make(InvitationPage, {
        id: "inv_123",
        locale: "en",
        signedIn: true,
      });

      yield* play.click(HtmlLocator.role("button", { name: tr.t("InvitationPage.accept") }));

      return { play, tr };
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          TestHost.layer(),
          AuthAcceptInvitationCommand.toLayer(Effect.succeed(() => Effect.fail(failure))),
        ),
      ),
    );

  it.effect("says why an invitation was refused: the plan's room, or a failure", () =>
    Effect.gen(function* () {
      const full = yield* acceptRefused(refusal("MEMBER_LIMIT_REACHED", 403));

      yield* full.play
        .expect(HtmlLocator.role("alert"))
        .toHaveText(full.tr.t("Auth.errors.MEMBER_LIMIT_REACHED"));

      const failed = yield* acceptRefused(refusal("ACCEPT_FAILED", 500));

      yield* failed.play
        .expect(HtmlLocator.role("alert"))
        .toHaveText(failed.tr.t("Auth.errors.UNKNOWN"));
    }),
  );

  it.effect("asks to sign in again when the session ended before the invitation (401)", () =>
    Effect.gen(function* () {
      const { play, tr } = yield* acceptRefused(refusal("UNAUTHORIZED", 401));

      yield* play.expect(HtmlLocator.role("alert")).toHaveText(tr.t("InvitationPage.signedOut"));
      yield* play
        .expect(HtmlLocator.role("link", { name: tr.t("InvitationPage.signIn") }))
        .toHaveAttribute("href", "/login?next=%2Finvitations%2Finv_123");
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("InvitationPage.accept") }))
        .toBeAbsent();
    }),
  );

  it.effect("moves focus to the code field when the password gives way to the second step", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const play = yield* HtmlPlay.make(LoginPage, loginProps);

      yield* play.type(HtmlLocator.label(tr.t("Auth.email")), "robin@example.invalid");
      yield* play.type(HtmlLocator.label(tr.t("Auth.password")), "SyntheticPass#2026");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("SignInPage.submit") }));

      yield* play.expect(HtmlLocator.label(tr.t("TwoStep.code"))).toBeFocused();
      yield* play
        .expect(HtmlLocator.label(tr.t("TwoStep.code")))
        .toHaveAttribute("autocomplete", "one-time-code");
    }).pipe(
      Effect.provide(loginLayers(() => Effect.succeed({ _tag: "TwoFactorRequired" as const }))),
    ),
  );

  it.effect("turns a reset link the server no longer takes into its status page", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const play = yield* HtmlPlay.make(ResetPasswordPage, {
        locale: "en",
        token: Redacted.make("synthetic-reset-token"),
      });

      yield* play.type(HtmlLocator.label(tr.t("Auth.newPassword")), "BrandNewSecret#2026");
      yield* play.click(HtmlLocator.role("button", { name: tr.t("ResetPasswordPage.submit") }));

      yield* play
        .expect(
          HtmlLocator.role("heading", { level: 1, name: tr.t("ResetPasswordPage.invalidTitle") }),
        )
        .toBeFocused();
      yield* play
        .expect(HtmlLocator.role("link", { name: tr.t("ResetPasswordPage.requestAgain") }))
        .toHaveAttribute("href", "/forgot-password");
      yield* play.expect(HtmlLocator.label(tr.t("Auth.newPassword"))).toBeAbsent();
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          TestHost.layer(),
          ShowToastCommand.toLayer(Effect.succeed(() => Effect.void)),
          AuthResetPasswordCommand.toLayer(
            Effect.succeed(() => Effect.fail(refusal("INVALID_TOKEN"))),
          ),
        ),
      ),
    ),
  );

  const confirmation = (result: "expired" | "failed" | "invalid") =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const play = yield* HtmlPlay.make(ConfirmEmailPage, {
        email: null,
        locale: "en",
        next: null,
        routeTag: "ConfirmEmail",
        token: Redacted.make("synthetic-confirmation-token"),
      });

      yield* play.click(HtmlLocator.role("button", { name: tr.t("VerifyEmailPage.confirm") }));

      return { play, tr };
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          TestHost.layer(),
          Router.memory({ routes: AppRoute, url: "/confirm-email" }),
          AuthConfirmEmailCommand.toLayer(Effect.succeed(() => Effect.succeed(result))),
        ),
      ),
    );

  it.effect("says a confirmation link no longer works, with no button to press again", () =>
    Effect.gen(function* () {
      const { play, tr } = yield* confirmation("expired");

      yield* play
        .expect(
          HtmlLocator.role("heading", { level: 1, name: tr.t("VerifyEmailPage.invalidTitle") }),
        )
        .toBeFocused();
      yield* play.expect(Locator.text(tr.t("VerifyEmailPage.expiredDescription"))).toExist();
      yield* play
        .expect(HtmlLocator.role("button", { name: tr.t("VerifyEmailPage.confirm") }))
        .toBeAbsent();

      const failed = yield* confirmation("failed");

      yield* failed.play
        .expect(HtmlLocator.role("alert"))
        .toHaveText(failed.tr.t("VerifyEmailPage.failedDescription"));
      yield* failed.play
        .expect(HtmlLocator.role("button", { name: failed.tr.t("VerifyEmailPage.confirm") }))
        .toExist();
    }),
  );

  it.effect("names the current language in the switch, in French too", () =>
    Effect.gen(function* () {
      const trFr = createTranslator("fr");
      const play = yield* HtmlPlay.make(LoginPage, { ...loginProps, locale: "fr" });

      yield* play
        .expect(HtmlLocator.role("heading", { level: 1, name: trFr.t("SignInPage.title") }))
        .toExist();
      yield* play.expect(HtmlLocator.label(trFr.t("Auth.email"))).toExist();
      yield* play
        .expect(HtmlLocator.role("link", { name: "Français" }))
        .toHaveAttribute("aria-current", "true");
      yield* play
        .expect(HtmlLocator.role("link", { name: "English" }))
        .toHaveAttribute("href", "/login");
      yield* play
        .expect(HtmlLocator.role("link", { name: "English" }))
        .toHaveAttribute("lang", "en");
      yield* play
        .expect(HtmlLocator.role("link", { name: "Français" }))
        .toHaveAttribute("href", "/fr/login");
    }).pipe(Effect.provide(loginLayers(unexpected))),
  );

  it.effect("keeps where the sign-in leads across the language switch", () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(LoginPage, { ...loginProps, next: "/invitations/inv_1" });

      yield* play
        .expect(HtmlLocator.role("link", { name: "Français" }))
        .toHaveAttribute("href", "/fr/login?next=%2Finvitations%2Finv_1");
    }).pipe(Effect.provide(loginLayers(unexpected))),
  );

  it.effect("mounts every signed-out workbench case with one heading and its state", () =>
    Effect.gen(function* () {
      const tr = createTranslator("en");
      const trFr = createTranslator("fr");

      const plays = [
        ...(yield* Effect.forEach(Object.values(LoginWorkbenchCases), HtmlPlay.fromCase)),
        ...(yield* Effect.forEach(Object.values(SignupWorkbenchCases), HtmlPlay.fromCase)),
        ...(yield* Effect.forEach(Object.values(ForgotPasswordWorkbenchCases), HtmlPlay.fromCase)),
        ...(yield* Effect.forEach(Object.values(InvitationWorkbenchCases), HtmlPlay.fromCase)),
        ...(yield* Effect.forEach(Object.values(DeviceWorkbenchCases), HtmlPlay.fromCase)),
      ];

      for (const play of plays) {
        yield* play.expect(HtmlLocator.role("heading", { level: 1 })).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("main")).toExist();
      }

      const error = yield* HtmlPlay.fromCase(LoginWorkbenchCases.error);
      yield* error
        .expect(HtmlLocator.role("alert"))
        .toHaveText(tr.t("Auth.errors.INVALID_EMAIL_OR_PASSWORD"));

      const fieldError = yield* HtmlPlay.fromCase(LoginWorkbenchCases.fieldError);
      yield* fieldError
        .expect(HtmlLocator.label(tr.t("Auth.email")))
        .toHaveAttribute("aria-invalid", "true");

      const loading = yield* HtmlPlay.fromCase(LoginWorkbenchCases.loading);
      yield* loading
        .expect(HtmlLocator.role("button", { name: tr.t("SignInPage.submitting") }))
        .toHaveAttribute("disabled");

      const french = yield* HtmlPlay.fromCase(SignupWorkbenchCases.french);
      yield* french
        .expect(HtmlLocator.role("heading", { level: 1, name: trFr.t("SignUpPage.title") }))
        .toExist();

      const sent = yield* HtmlPlay.fromCase(ForgotPasswordWorkbenchCases.sent);
      yield* sent
        .expect(HtmlLocator.role("heading", { level: 1, name: tr.t("SignUpPage.checkInbox") }))
        .toExist();
      yield* sent.expect(HtmlLocator.role("textbox")).toBeAbsent();
    }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );
});
