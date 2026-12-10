import { Effect, Option, Redacted, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import {
  labelClasses,
  uiAlert,
  uiButton,
  uiCheckbox,
  uiInput,
  uiLinkButton,
} from "peal-ui/effect/primitives";
import { loadAnew, ShowToastCommand, SignInSettingsQuery } from "#app-context.ts";
import {
  AuthAcceptInvitationCommand,
  AuthConfirmEmailCommand,
  AuthRequestPasswordResetCommand,
  AuthResetPasswordCommand,
  AuthSignInCommand,
  AuthSignInProviderCommand,
  AuthSignUpCommand,
  AuthVerifyTotpCommand,
  TakeSignedOutNoticeCommand,
} from "#auth/commands.ts";
import { authErrorKey, providerErrorKey } from "#auth/errors.ts";
import { nextPathOf } from "#auth/next-path.ts";
import {
  cameFromProvider,
  signInReturn,
  signUpLanding,
  signUpReturn,
} from "#auth/provider-return.ts";
import { invitationOf, offersSignUp, signUpFormShown } from "#auth/sign-up-mode.ts";
import { createTranslator } from "#i18n/translator.ts";
import { plainFrame } from "#pages/shell.ts";
import { AppRoute, localizedRouteOf, localizePath } from "#routes.ts";
import type { Locale } from "#routes.ts";
import { PealTurnstile } from "#ui/widgets.ts";

const navigateAuthCmd = Command.make(
  "Auth/LoadAnew",
  { args: Schema.Struct({ href: Schema.String }) },
  ({ href }) =>
    Effect.sync(() => {
      loadAnew(href);
    }),
);

const authErrorAlert = <Msg>(
  h: Html.H<Msg>,
  tr: ReturnType<typeof createTranslator>,
  activeError: string,
  errorText: string,
) =>
  activeError === "PROVIDER_TWO_STEP_PASSWORD"
    ? uiAlert(h, {
        description: errorText,
        title: tr.t("Auth.errors.PROVIDER_TWO_STEP_PASSWORD_TITLE"),
        variant: "warning",
      })
    : uiAlert(h, {
        description: errorText,
        variant: "destructive",
      });

// ---------------------------------------------------------------------------
// Login Page
// ---------------------------------------------------------------------------

const LoginMsg = UiSchema.TaggedEnum({
  ChangedCaptcha: { token: Schema.String },
  ChangedCode: { value: Schema.Redacted(Schema.String) },
  ChangedEmail: { value: Schema.String },
  ChangedPassword: { value: Schema.Redacted(Schema.String) },
  ClickedProvider: {
    providerId: Schema.Literals(["google", "oidc"]),
    signUpOffered: Schema.Boolean,
  },
  Failed: { message: Schema.String },
  NeedsTwoFactor: {},
  LoadedNotice: { notice: Schema.NullOr(Schema.Literals(["accountDeleted"])) },
  SignedIn: { redirectUrl: Schema.optionalKey(Schema.String) },
  Submitted: {},
  SubmittedTwoFactor: {},
  ToggledTrustDevice: { checked: Schema.Boolean },
});

export const LoginPage = Html.component({
  message: LoginMsg,
  model: Schema.Struct({
    captchaToken: Schema.String,
    code: Schema.Redacted(Schema.String),
    email: Schema.String,
    error: Schema.NullOr(Schema.String),
    password: Schema.Redacted(Schema.String),
    step: Schema.Literals(["credentials", "twoFactor"]),
    submitting: Schema.Boolean,
    submittingProvider: Schema.NullOr(Schema.Literals(["google", "oidc"])),
    trustDevice: Schema.Boolean,
  }),
  name: "LoginPage",
  props: Schema.Struct({
    from: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialError: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    next: Schema.NullOr(Schema.String),
  }),
  queries: {
    settings: {
      args: () => ({}),
      query: SignInSettingsQuery,
    },
  },
}).make({
  init: ($) =>
    $.set({
      captchaToken: "",
      code: Redacted.make(""),
      email: "",
      error: null,
      password: Redacted.make(""),
      step: "credentials" as const,
      submitting: false,
      submittingProvider: null,
      trustDevice: false,
    }).run(
      TakeSignedOutNoticeCommand.make({}).pipe(
        Command.map((notice) => LoginMsg.LoadedNotice({ notice })),
      ),
    ),
  update: {
    ChangedCaptcha: ($, { token }) => $.evolve({ captchaToken: token, error: null }),
    ChangedCode: ($, { value }) => $.evolve({ code: value, error: null }),
    ChangedEmail: ($, { value }) => $.evolve({ email: value, error: null }),
    ChangedPassword: ($, { value }) => $.evolve({ error: null, password: value }),
    ClickedProvider: ($, { providerId, signUpOffered }) => {
      if ($.model.submitting) {
        return $.model;
      }

      const safeNext = Option.getOrElse(nextPathOf($.props.next ?? undefined), () => "/");
      const ret = signInReturn(
        safeNext,
        (href) => localizePath(href, $.props.locale),
        signUpOffered,
      );

      return $.evolve({ error: null, submitting: true, submittingProvider: providerId }).run(
        AuthSignInProviderCommand.make({
          callbackURL: ret.next,
          errorCallbackURL: ret.errorPath,
          ...(ret.signUp === undefined
            ? {}
            : { newUserCallbackURL: ret.signUp.newUserPath, requestSignUp: true }),
          providerId,
        }).pipe(
          Command.match({
            onFailure: (error) =>
              LoginMsg.Failed({
                message: authErrorKey({ code: error.code, status: error.status ?? 400 }),
              }),
            onSuccess: ({ redirectUrl }) => LoginMsg.SignedIn({ redirectUrl }),
          }),
        ),
      );
    },
    Failed: ($, { message }) =>
      $.evolve({
        error: message === "" ? null : message,
        submitting: false,
        submittingProvider: null,
      }),
    LoadedNotice: ($, { notice }) =>
      notice === "accountDeleted"
        ? $.run(
            ShowToastCommand.make({
              id: "account-deleted",
              title: createTranslator($.props.locale).t("AccountSettings.delete.deleted"),
            }).pipe(Command.asNoop),
          )
        : $.model,
    NeedsTwoFactor: ($) =>
      $.evolve({
        error: null,
        step: "twoFactor" as const,
        submitting: false,
        submittingProvider: null,
      }),
    SignedIn: ($, { redirectUrl }) => {
      const safeNext = Option.getOrElse(nextPathOf($.props.next ?? undefined), () => "/");
      const href = redirectUrl ?? localizePath(safeNext, $.props.locale);

      return $.evolve({ error: null, submitting: false, submittingProvider: null }).run(
        navigateAuthCmd.make({ href }).pipe(Command.asNoop),
      );
    },
    Submitted: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            AuthSignInCommand.make({
              ...($.model.captchaToken === "" ? {} : { captchaToken: $.model.captchaToken }),
              email: $.model.email.trim(),
              password: $.model.password,
            }).pipe(
              Command.match({
                onFailure: (error) =>
                  LoginMsg.Failed({
                    message: authErrorKey({ code: error.code, status: error.status ?? 400 }),
                  }),
                onSuccess: (outcome) =>
                  outcome._tag === "TwoFactorRequired"
                    ? LoginMsg.NeedsTwoFactor()
                    : LoginMsg.SignedIn(
                        outcome.redirectUrl === undefined
                          ? {}
                          : { redirectUrl: outcome.redirectUrl },
                      ),
              }),
            ),
          ),
    SubmittedTwoFactor: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            AuthVerifyTotpCommand.make({
              code: $.model.code,
              notifyTabs: true,
              trustDevice: $.model.trustDevice,
            }).pipe(
              Command.match({
                onFailure: (error) =>
                  LoginMsg.Failed({
                    message: authErrorKey({ code: error.code, status: error.status ?? 400 }),
                  }),
                onSuccess: ({ redirectUrl }) =>
                  LoginMsg.SignedIn(redirectUrl === undefined ? {} : { redirectUrl }),
              }),
            ),
          ),
    ToggledTrustDevice: ($, { checked }) => $.evolve({ trustDevice: checked }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const settingsValue = AsyncResult.value(h.queries.settings);
    const settings = Option.getOrElse(settingsValue, () => ({
      signInProviders: [] as readonly { readonly id: "google" | "oidc"; readonly name: string }[],
      signUp: "open" as const,
      turnstileSiteKey: null as string | null,
    }));
    const signUpOffered = offersSignUp(settings.signUp);
    const initialErrorKey = Option.isSome(settingsValue)
      ? Option.getOrNull(
          providerErrorKey(h.props.initialError ?? undefined, {
            fromProvider: cameFromProvider(h.props.from ?? undefined),
            providersOffered: settings.signInProviders.length > 0,
            signUpOffered,
          }),
        )
      : null;
    const activeError = model.error ?? initialErrorKey;
    const isTwoStepPasswordNotice = activeError === "PROVIDER_TWO_STEP_PASSWORD";
    const errorText =
      activeError === null
        ? null
        : tr.has(`Auth.errors.${activeError}`)
          ? tr.t(`Auth.errors.${activeError}`)
          : activeError;

    return plainFrame(
      h,
      {
        locale: h.props.locale,
        path: "/login",
        ...(model.step === "twoFactor" ? { subtitle: tr.t("TwoStep.challengeAbout") } : {}),
        title:
          model.step === "twoFactor" ? tr.t("TwoStep.challengeTitle") : tr.t("SignInPage.title"),
      },
      model.step === "twoFactor"
        ? h.form
            .on("submit", () => LoginMsg.SubmittedTwoFactor(), { preventDefault: true })
            .class("flex flex-col gap-4")
            .children(
              errorText !== null &&
                uiAlert(h, {
                  description: errorText,
                  variant: "destructive",
                }),
              h.div.class("flex flex-col gap-1.5").children(
                h.label.attr("for", "totp-code").class(labelClasses).children(tr.t("TwoStep.code")),
                uiInput(h, {
                  autocomplete: "one-time-code",
                  id: "totp-code",
                  inputMode: "numeric",
                  name: "code",
                  onUpdate: (value) => LoginMsg.ChangedCode({ value: Redacted.make(value) }),
                  placeholder: tr.t("TwoStep.enterCode"),
                  required: true,
                  type: "text",
                  value: Redacted.value(model.code),
                }),
              ),
              h.label
                .attr("for", "trust-device")
                .class("flex cursor-pointer items-center gap-2 text-xs text-muted-foreground")
                .children(
                  uiCheckbox(h, {
                    checked: model.trustDevice,
                    id: "trust-device",
                    onToggle: (checked) => LoginMsg.ToggledTrustDevice({ checked }),
                  }),
                  h.span(tr.t("TwoStep.trust")),
                ),
              uiButton(h, {
                className: "w-full",
                disabled: model.submitting,
                type: "submit",
              }).children(tr.t("TwoStep.verify")),
            )
        : h.form
            .on("submit", () => LoginMsg.Submitted(), { preventDefault: true })
            .class("flex flex-col gap-4")
            .children(
              activeError !== null &&
                errorText !== null &&
                authErrorAlert(h, tr, activeError, errorText),
              settings.signInProviders.length > 0 &&
                !isTwoStepPasswordNotice &&
                h.div.class("flex flex-col gap-2").children(
                  ...settings.signInProviders.map((provider) =>
                    uiButton(h, {
                      className: "w-full",
                      disabled: model.submitting,
                      onPress: LoginMsg.ClickedProvider({
                        providerId: provider.id,
                        signUpOffered,
                      }),
                      variant: "outline",
                    })
                      .key(provider.id)
                      .children(tr.t("Auth.providers.continueWith", { name: provider.name })),
                  ),
                ),
              h.div.class("flex flex-col gap-1.5").children(
                h.label.attr("for", "login-email").class(labelClasses).children(tr.t("Auth.email")),
                uiInput(h, {
                  autocomplete: "email",
                  id: "login-email",
                  name: "email",
                  onUpdate: (value) => LoginMsg.ChangedEmail({ value }),
                  required: true,
                  type: "email",
                  value: model.email,
                }),
              ),
              h.div.class("flex flex-col gap-1.5").children(
                h.div
                  .class("flex items-center justify-between")
                  .children(
                    h.label
                      .attr("for", "login-password")
                      .class(labelClasses)
                      .children(tr.t("Auth.password")),
                    h.a
                      .attr("href", localizePath("/forgot-password", h.props.locale))
                      .class("text-xs text-muted-foreground hover:text-foreground")
                      .children(tr.t("SignInPage.forgotPassword")),
                  ),
                uiInput(h, {
                  autocomplete: "current-password",
                  id: "login-password",
                  name: "password",
                  onUpdate: (value) => LoginMsg.ChangedPassword({ value: Redacted.make(value) }),
                  required: true,
                  type: "password",
                  value: Redacted.value(model.password),
                }),
              ),
              settings.turnstileSiteKey !== null &&
                PealTurnstile(h)
                  .siteKey(settings.turnstileSiteKey)
                  .on("turnstile-token", ({ token }) => LoginMsg.ChangedCaptcha({ token })),
              uiButton(h, {
                className: "w-full",
                disabled: model.submitting,
                type: "submit",
              }).children(
                model.submitting && model.submittingProvider === null
                  ? tr.t("SignInPage.submitting")
                  : tr.t("SignInPage.submit"),
              ),
              signUpOffered &&
                h.p
                  .class("text-center text-xs text-muted-foreground")
                  .children(
                    tr.t("SignInPage.noAccount"),
                    " ",
                    h.a
                      .attr("href", localizePath("/signup", h.props.locale))
                      .class("font-medium text-foreground underline underline-offset-4")
                      .children(tr.t("SignInPage.signUp")),
                  ),
            ),
    );
  },
});

// ---------------------------------------------------------------------------
// Signup Page
// ---------------------------------------------------------------------------

const SignupMsg = UiSchema.TaggedEnum({
  ChangedCaptcha: { token: Schema.String },
  ChangedEmail: { value: Schema.String },
  ChangedName: { value: Schema.String },
  ChangedPassword: { value: Schema.Redacted(Schema.String) },
  ClickedProvider: {
    invitationId: Schema.NullOr(Schema.String),
    providerId: Schema.Literals(["google", "oidc"]),
  },
  Failed: { message: Schema.String },
  NeedsConfirmation: {},
  SignedIn: { redirectUrl: Schema.optionalKey(Schema.String) },
  Submitted: {},
});

export const SignupPage = Html.component({
  message: SignupMsg,
  model: Schema.Struct({
    captchaToken: Schema.String,
    confirmedPrompt: Schema.Boolean,
    email: Schema.String,
    error: Schema.NullOr(Schema.String),
    name: Schema.String,
    password: Schema.Redacted(Schema.String),
    submitting: Schema.Boolean,
    submittingProvider: Schema.NullOr(Schema.Literals(["google", "oidc"])),
  }),
  name: "SignupPage",
  props: Schema.Struct({
    from: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    initialEmail: Schema.NullOr(Schema.String),
    initialError: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    invitation: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
    locale: Schema.Literals(["en", "fr"]),
    next: Schema.NullOr(Schema.String),
  }),
  queries: {
    settings: {
      args: () => ({}),
      query: SignInSettingsQuery,
    },
  },
}).make({
  init: ($) => ({
    captchaToken: "",
    confirmedPrompt: false,
    email: $.props.initialEmail ?? "",
    error: null,
    name: "",
    password: Redacted.make(""),
    submitting: false,
    submittingProvider: null,
  }),
  update: {
    ChangedCaptcha: ($, { token }) => $.evolve({ captchaToken: token, error: null }),
    ChangedEmail: ($, { value }) => $.evolve({ email: value, error: null }),
    ChangedName: ($, { value }) => $.evolve({ error: null, name: value }),
    ChangedPassword: ($, { value }) => $.evolve({ error: null, password: value }),
    ClickedProvider: ($, { invitationId, providerId }) => {
      if ($.model.submitting) {
        return $.model;
      }

      const ret = signUpReturn(invitationId, (href) => localizePath(href, $.props.locale));

      return $.evolve({ error: null, submitting: true, submittingProvider: providerId }).run(
        AuthSignInProviderCommand.make({
          callbackURL: ret.next,
          errorCallbackURL: ret.errorPath,
          invitationId,
          ...(ret.signUp === undefined
            ? {}
            : { newUserCallbackURL: ret.signUp.newUserPath, requestSignUp: true }),
          providerId,
        }).pipe(
          Command.match({
            onFailure: (error) =>
              SignupMsg.Failed({
                message: authErrorKey({ code: error.code, status: error.status ?? 400 }),
              }),
            onSuccess: ({ redirectUrl }) => SignupMsg.SignedIn({ redirectUrl }),
          }),
        ),
      );
    },
    Failed: ($, { message }) =>
      $.evolve({
        error: message === "" ? null : message,
        submitting: false,
        submittingProvider: null,
      }),
    NeedsConfirmation: ($) =>
      $.evolve({
        confirmedPrompt: true,
        error: null,
        submitting: false,
        submittingProvider: null,
      }),
    SignedIn: ($, { redirectUrl }) => {
      const inviteId = invitationOf($.props.invitation ?? undefined);
      const fallback = signUpLanding(inviteId);
      const safeNext = Option.getOrElse(nextPathOf($.props.next ?? undefined), () => fallback);
      const href = redirectUrl ?? localizePath(safeNext, $.props.locale);

      return $.evolve({ error: null, submitting: false, submittingProvider: null }).run(
        navigateAuthCmd.make({ href }).pipe(Command.asNoop),
      );
    },
    Submitted: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const inviteId = invitationOf($.props.invitation ?? undefined);

      return $.evolve({ error: null, submitting: true }).run(
        AuthSignUpCommand.make({
          callbackURL: localizePath("/confirm-email", $.props.locale),
          ...($.model.captchaToken === "" ? {} : { captchaToken: $.model.captchaToken }),
          email: $.model.email.trim(),
          ...(inviteId === null ? {} : { invitationId: inviteId }),
          name: $.model.name.trim(),
          password: $.model.password,
        }).pipe(
          Command.match({
            onFailure: (error) =>
              SignupMsg.Failed({
                message: authErrorKey({ code: error.code, status: error.status ?? 400 }),
              }),
            onSuccess: (outcome) =>
              outcome._tag === "NeedsConfirmation"
                ? SignupMsg.NeedsConfirmation()
                : SignupMsg.SignedIn(
                    outcome.redirectUrl === undefined ? {} : { redirectUrl: outcome.redirectUrl },
                  ),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const settingsValue = AsyncResult.value(h.queries.settings);
    const settings = Option.getOrElse(settingsValue, () => ({
      signInProviders: [] as readonly { readonly id: "google" | "oidc"; readonly name: string }[],
      signUp: "open" as const,
      turnstileSiteKey: null as string | null,
    }));
    const inviteId = invitationOf(h.props.invitation ?? undefined);
    const formShown = signUpFormShown(settings.signUp, h.props.invitation ?? undefined);
    const initialErrorKey = Option.isSome(settingsValue)
      ? Option.getOrNull(
          providerErrorKey(h.props.initialError ?? undefined, {
            fromProvider: cameFromProvider(h.props.from ?? undefined),
            providersOffered: settings.signInProviders.length > 0,
            signUpOffered: formShown,
          }),
        )
      : null;
    const activeError = model.error ?? initialErrorKey;
    const isTwoStepPasswordNotice = activeError === "PROVIDER_TWO_STEP_PASSWORD";
    const errorText =
      activeError === null
        ? null
        : tr.has(`Auth.errors.${activeError}`)
          ? tr.t(`Auth.errors.${activeError}`)
          : activeError;
    const loginParams = new URLSearchParams({
      error: "two_step_password",
      from: "provider",
    });
    const loginNext = h.props.next ?? (inviteId !== null ? signUpLanding(inviteId) : null);

    if (loginNext !== null) {
      loginParams.set("next", loginNext);
    }

    const twoStepLoginHref = localizePath(`/login?${loginParams.toString()}`, h.props.locale);

    return plainFrame(
      h,
      {
        locale: h.props.locale,
        path: "/signup",
        title: tr.t("SignUpPage.title"),
      },
      model.confirmedPrompt
        ? uiAlert(h, {
            description: tr.t("SignUpPage.sent", {
              email: model.email,
            }),
            title: tr.t("SignUpPage.checkInbox"),
          })
        : isTwoStepPasswordNotice && errorText !== null
          ? h.div.class("flex flex-col gap-4").children(
              authErrorAlert(h, tr, activeError, errorText),
              uiLinkButton(h, {
                className: "w-full",
                href: twoStepLoginHref,
              }).children(tr.t("SignInPage.submit")),
            )
          : !formShown
            ? h.div.class("flex flex-col gap-4").children(
                uiAlert(h, {
                  description: tr.t("SignUpPage.byInvitationDescription"),
                  title: tr.t("SignUpPage.byInvitation"),
                }),
                h.p
                  .class("text-center text-xs text-muted-foreground")
                  .children(
                    tr.t("SignUpPage.haveAccount"),
                    " ",
                    h.a
                      .attr("href", localizePath("/login", h.props.locale))
                      .class("font-medium text-foreground underline underline-offset-4")
                      .children(tr.t("SignUpPage.signIn")),
                  ),
              )
            : h.form
                .on("submit", () => SignupMsg.Submitted(), { preventDefault: true })
                .class("flex flex-col gap-4")
                .children(
                  activeError !== null &&
                    errorText !== null &&
                    authErrorAlert(h, tr, activeError, errorText),
                  settings.signInProviders.length > 0 &&
                    h.div.class("flex flex-col gap-2").children(
                      ...settings.signInProviders.map((provider) =>
                        uiButton(h, {
                          className: "w-full",
                          disabled: model.submitting,
                          onPress: SignupMsg.ClickedProvider({
                            invitationId: inviteId,
                            providerId: provider.id,
                          }),
                          variant: "outline",
                        })
                          .key(provider.id)
                          .children(tr.t("Auth.providers.continueWith", { name: provider.name })),
                      ),
                    ),
                  h.div.class("flex flex-col gap-1.5").children(
                    h.label
                      .attr("for", "signup-name")
                      .class(labelClasses)
                      .children(tr.t("Auth.name")),
                    uiInput(h, {
                      autocomplete: "name",
                      id: "signup-name",
                      name: "name",
                      onUpdate: (value) => SignupMsg.ChangedName({ value }),
                      required: true,
                      type: "text",
                      value: model.name,
                    }),
                  ),
                  h.div.class("flex flex-col gap-1.5").children(
                    h.label
                      .attr("for", "signup-email")
                      .class(labelClasses)
                      .children(tr.t("Auth.email")),
                    uiInput(h, {
                      autocomplete: "email",
                      id: "signup-email",
                      name: "email",
                      onUpdate: (value) => SignupMsg.ChangedEmail({ value }),
                      required: true,
                      type: "email",
                      value: model.email,
                    }),
                  ),
                  h.div.class("flex flex-col gap-1.5").children(
                    h.label
                      .attr("for", "signup-password")
                      .class(labelClasses)
                      .children(tr.t("Auth.password")),
                    uiInput(h, {
                      autocomplete: "new-password",
                      id: "signup-password",
                      minLength: 12,
                      name: "password",
                      onUpdate: (value) =>
                        SignupMsg.ChangedPassword({ value: Redacted.make(value) }),
                      required: true,
                      type: "password",
                      value: Redacted.value(model.password),
                    }),
                    h.p.class("text-xs text-muted-foreground").children(tr.t("Auth.passwordHint")),
                  ),
                  settings.turnstileSiteKey !== null &&
                    PealTurnstile(h)
                      .siteKey(settings.turnstileSiteKey)
                      .on("turnstile-token", ({ token }) => SignupMsg.ChangedCaptcha({ token })),
                  uiButton(h, {
                    className: "w-full",
                    disabled: model.submitting,
                    type: "submit",
                  }).children(
                    model.submitting && model.submittingProvider === null
                      ? tr.t("SignUpPage.submitting")
                      : tr.t("SignUpPage.submit"),
                  ),
                  h.p
                    .class("text-center text-xs text-muted-foreground")
                    .children(
                      tr.t("SignUpPage.haveAccount"),
                      " ",
                      h.a
                        .attr("href", localizePath("/login", h.props.locale))
                        .class("font-medium text-foreground underline underline-offset-4")
                        .children(tr.t("SignUpPage.signIn")),
                    ),
                ),
    );
  },
});

// ---------------------------------------------------------------------------
// Confirm Email Page (/confirm-email & /verify-email)
// ---------------------------------------------------------------------------

const ConfirmMsg = UiSchema.TaggedEnum({
  ClickedConfirm: {},
  ClickedContinue: { href: Schema.String },
  Failed: { message: Schema.String },
  Succeeded: {},
});

export const ConfirmEmailPage = Html.component({
  message: ConfirmMsg,
  model: Schema.Struct({
    confirmed: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    next: Schema.NullOr(Schema.String),
    submitting: Schema.Boolean,
    token: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
  }),
  name: "ConfirmEmailPage",
  props: Schema.Struct({
    email: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    next: Schema.NullOr(Schema.String),
    routeTag: Schema.optionalKey(Schema.Literals(["ConfirmEmail", "VerifyEmail"])),
    token: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
  }),
}).make({
  init: ($) => {
    const initial = {
      confirmed: false,
      error: null,
      next: $.props.next,
      submitting: false,
      token: $.props.token,
    };
    const hasSearch = $.props.token !== null || $.props.email !== null || $.props.next !== null;

    if (!hasSearch) {
      return initial;
    }

    const cleanRoute =
      $.props.routeTag === "VerifyEmail"
        ? AppRoute.VerifyEmail({ search: {} })
        : AppRoute.ConfirmEmail({ search: {} });

    return $.set(initial).run(
      Router.replace(AppRoute, localizedRouteOf(cleanRoute, $.props.locale)).pipe(Command.asNoop),
    );
  },
  update: {
    ClickedConfirm: ($) =>
      $.model.token === null || $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            AuthConfirmEmailCommand.make({
              token: $.model.token,
            }).pipe(
              Command.map((result) =>
                result === "signedIn"
                  ? ConfirmMsg.Succeeded()
                  : ConfirmMsg.Failed({ message: result }),
              ),
            ),
          ),
    ClickedContinue: ($, { href }) => $.run(navigateAuthCmd.make({ href }).pipe(Command.asNoop)),
    Failed: ($, { message }) => $.evolve({ error: message, submitting: false }),
    Succeeded: ($) => $.evolve({ confirmed: true, error: null, submitting: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    if (model.confirmed) {
      const safeNext = Option.getOrElse(
        nextPathOf(model.next ?? h.props.next ?? undefined),
        () => "/",
      );
      const confirmPath = h.props.routeTag === "VerifyEmail" ? "/verify-email" : "/confirm-email";

      const continueHref = localizePath(safeNext, h.props.locale);

      return plainFrame(
        h,
        {
          locale: h.props.locale,
          path: confirmPath,
          title: tr.t("VerifyEmailPage.title"),
        },
        h.div.class("flex flex-col gap-4").children(
          h.p.class("text-sm text-muted-foreground").children(tr.t("VerifyEmailPage.description")),
          h.a
            .attr("href", continueHref)
            .on("click", () => ConfirmMsg.ClickedContinue({ href: continueHref }), {
              preventDefault: true,
            })
            .class(
              "inline-flex h-8 w-full items-center justify-center rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:bg-primary/80",
            )
            .children(tr.t("VerifyEmailPage.continue")),
        ),
      );
    }

    return plainFrame(
      h,
      {
        locale: h.props.locale,
        path: h.props.routeTag === "VerifyEmail" ? "/verify-email" : "/confirm-email",
        title: tr.t("VerifyEmailPage.confirmTitle"),
      },
      h.div.class("flex flex-col gap-4").children(
        model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
        model.token === null
          ? h.p.class("text-sm text-muted-foreground").children(tr.t("SignUpPage.checkInbox"))
          : uiButton(h, {
              className: "w-full",
              disabled: model.submitting,
              onPress: ConfirmMsg.ClickedConfirm(),
            }).children(
              model.submitting
                ? tr.t("VerifyEmailPage.confirming")
                : tr.t("VerifyEmailPage.confirm"),
            ),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// Forgot Password & Reset Password Pages
// ---------------------------------------------------------------------------

const ForgotMsg = UiSchema.TaggedEnum({
  ChangedCaptcha: { token: Schema.String },
  ChangedEmail: { value: Schema.String },
  Sent: {},
  Submitted: {},
});

export const ForgotPasswordPage = Html.component({
  message: ForgotMsg,
  model: Schema.Struct({
    captchaToken: Schema.String,
    email: Schema.String,
    sent: Schema.Boolean,
    submitting: Schema.Boolean,
  }),
  name: "ForgotPasswordPage",
  props: Schema.Struct({ locale: Schema.Literals(["en", "fr"]) }),
  queries: {
    settings: {
      args: () => ({}),
      query: SignInSettingsQuery,
    },
  },
}).make({
  init: () => ({ captchaToken: "", email: "", sent: false, submitting: false }),
  update: {
    ChangedCaptcha: ($, { token }) => $.evolve({ captchaToken: token }),
    ChangedEmail: ($, { value }) => $.evolve({ email: value }),
    Sent: ($) => $.evolve({ sent: true, submitting: false }),
    Submitted: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ submitting: true }).run(
            AuthRequestPasswordResetCommand.make({
              ...($.model.captchaToken === "" ? {} : { captchaToken: $.model.captchaToken }),
              email: $.model.email.trim(),
              redirectTo: localizePath("/reset-password", $.props.locale),
            }).pipe(Command.map(() => ForgotMsg.Sent())),
          ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const settings = Option.getOrElse(AsyncResult.value(h.queries.settings), () => ({
      signInProviders: [] as readonly { readonly id: "google" | "oidc"; readonly name: string }[],
      signUp: "open" as const,
      turnstileSiteKey: null as string | null,
    }));

    return plainFrame(
      h,
      { locale: h.props.locale, path: "/forgot-password", title: tr.t("ForgotPasswordPage.title") },
      model.sent
        ? uiAlert(h, {
            description: tr.t("ForgotPasswordPage.sent", { email: model.email }),
          })
        : h.form
            .on("submit", () => ForgotMsg.Submitted(), { preventDefault: true })
            .class("flex flex-col gap-4")
            .children(
              h.div.class("flex flex-col gap-1.5").children(
                h.label
                  .attr("for", "forgot-email")
                  .class(labelClasses)
                  .children(tr.t("Auth.email")),
                uiInput(h, {
                  autocomplete: "email",
                  id: "forgot-email",
                  onUpdate: (value) => ForgotMsg.ChangedEmail({ value }),
                  required: true,
                  type: "email",
                  value: model.email,
                }),
              ),
              settings.turnstileSiteKey !== null &&
                PealTurnstile(h)
                  .siteKey(settings.turnstileSiteKey)
                  .on("turnstile-token", ({ token }) => ForgotMsg.ChangedCaptcha({ token })),
              uiButton(h, {
                className: "w-full",
                disabled: model.submitting,
                type: "submit",
              }).children(tr.t("ForgotPasswordPage.submit")),
            ),
    );
  },
});

const ResetMsg = UiSchema.TaggedEnum({
  ChangedPassword: { value: Schema.Redacted(Schema.String) },
  Failed: { message: Schema.String },
  Submitted: {},
  Succeeded: {},
});

export const ResetPasswordPage = Html.component({
  message: ResetMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    password: Schema.Redacted(Schema.String),
    submitting: Schema.Boolean,
  }),
  name: "ResetPasswordPage",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    token: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
  }),
}).make({
  init: () => ({ error: null, password: Redacted.make(""), submitting: false }),
  update: {
    ChangedPassword: ($, { value }) => $.evolve({ error: null, password: value }),
    Failed: ($, { message }) => $.evolve({ error: message, submitting: false }),
    Submitted: ($) =>
      $.props.token === null || $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            AuthResetPasswordCommand.make({
              newPassword: $.model.password,
              token: $.props.token,
            }).pipe(
              Command.match({
                onFailure: () => ResetMsg.Failed({ message: "RESET_FAILED" }),
                onSuccess: () => ResetMsg.Succeeded(),
              }),
            ),
          ),
    Succeeded: ($) =>
      $.evolve({ submitting: false }).run(
        ShowToastCommand.make({
          id: "password-reset",
          title: createTranslator($.props.locale).t("ResetPasswordPage.done"),
        }).pipe(Command.asNoop),
        navigateAuthCmd.make({ href: localizePath("/login", $.props.locale) }).pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return plainFrame(
      h,
      { locale: h.props.locale, path: "/reset-password", title: tr.t("ResetPasswordPage.title") },
      h.props.token === null
        ? uiAlert(h, {
            description: tr.t("ResetPasswordPage.invalidDescription"),
            title: tr.t("ResetPasswordPage.invalidTitle"),
            variant: "destructive",
          })
        : h.form
            .on("submit", () => ResetMsg.Submitted(), { preventDefault: true })
            .class("flex flex-col gap-4")
            .children(
              model.error !== null &&
                uiAlert(h, {
                  description: model.error,
                  variant: "destructive",
                }),
              h.div.class("flex flex-col gap-1.5").children(
                h.label
                  .attr("for", "reset-password")
                  .class(labelClasses)
                  .children(tr.t("Auth.newPassword")),
                uiInput(h, {
                  autocomplete: "new-password",
                  id: "reset-password",
                  minLength: 12,
                  name: "newPassword",
                  onUpdate: (value) => ResetMsg.ChangedPassword({ value: Redacted.make(value) }),
                  required: true,
                  type: "password",
                  value: Redacted.value(model.password),
                }),
              ),
              uiButton(h, {
                className: "w-full",
                disabled: model.submitting,
                type: "submit",
              }).children(tr.t("ResetPasswordPage.submit")),
            ),
    );
  },
});

// ---------------------------------------------------------------------------
// Invitation Page (/invitations/:id)
// ---------------------------------------------------------------------------

const InviteMsg = UiSchema.TaggedEnum({
  ClickedAccept: {},
  Failed: { message: Schema.String },
  Succeeded: {},
});

export const InvitationPage = Html.component({
  message: InviteMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    submitting: Schema.Boolean,
  }),
  name: "InvitationPage",
  props: Schema.Struct({
    id: Schema.String,
    locale: Schema.Literals(["en", "fr"]),
    signedIn: Schema.Boolean,
  }),
}).make({
  init: () => ({ error: null, submitting: false }),
  update: {
    ClickedAccept: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            AuthAcceptInvitationCommand.make({ id: $.props.id }).pipe(
              Command.match({
                onFailure: () => InviteMsg.Failed({ message: "ACCEPT_FAILED" }),
                onSuccess: () => InviteMsg.Succeeded(),
              }),
            ),
          ),
    Failed: ($, { message }) => $.evolve({ error: message, submitting: false }),
    Succeeded: ($) =>
      $.evolve({ submitting: false }).run(
        navigateAuthCmd.make({ href: localizePath("/", $.props.locale) }).pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return plainFrame(
      h,
      {
        locale: h.props.locale,
        path: `/invitations/${h.props.id}`,
        title: tr.t("InvitationPage.title"),
      },
      h.div.class("flex flex-col gap-4").children(
        model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
        h.props.signedIn
          ? uiButton(h, {
              className: "w-full",
              disabled: model.submitting,
              onPress: InviteMsg.ClickedAccept(),
            }).children(tr.t("InvitationPage.accept"))
          : h.div.class("flex flex-col gap-2").children(
              h.a
                .attr(
                  "href",
                  localizePath(
                    `/login?next=${encodeURIComponent(`/invitations/${h.props.id}`)}`,
                    h.props.locale,
                  ),
                )
                .class("text-center text-sm font-medium text-primary underline")
                .children(tr.t("SignInPage.submit")),
              h.a
                .attr(
                  "href",
                  localizePath(
                    `/signup?next=${encodeURIComponent(`/invitations/${h.props.id}`)}`,
                    h.props.locale,
                  ),
                )
                .class("text-center text-sm text-muted-foreground underline")
                .children(tr.t("SignInPage.signUp")),
            ),
      ),
    );
  },
});

export type AuthLocale = Locale;
