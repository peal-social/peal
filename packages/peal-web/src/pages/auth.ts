import { Effect, Option, Redacted, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, Router, UiSchema } from "effect/ui";
import type { Renderer } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import {
  buttonClasses,
  uiAlert,
  uiButton,
  uiCheckbox,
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
import { fieldOfError } from "#auth/field-errors.ts";
import type { SignedOutField } from "#auth/field-errors.ts";
import { nextPathOf } from "#auth/next-path.ts";
import {
  cameFromProvider,
  signInReturn,
  signUpLanding,
  signUpReturn,
} from "#auth/provider-return.ts";
import { invitationRefusalOf } from "#auth/refusals.ts";
import { invitationOf, offersSignUp, signUpFormShown } from "#auth/sign-up-mode.ts";
import { createTranslator } from "#i18n/translator.ts";
import {
  pathWithSearch,
  SignedOutHeading,
  signedOutField,
  signedOutFooter,
  signedOutFrame,
  signedOutLabelLink,
  signedOutText,
} from "#pages/signed-out.ts";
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

// Moves focus to the field the server refused, whose error is under it.
const focusField = (ref: Renderer.Ref<HTMLInputElement>) =>
  HtmlCommand.focus(ref, (found) => found).pipe(Command.asNoop);

// A form swapped for a status: focus goes to the page's heading, so a
// screen reader reads the new state.
const focusHeading = HtmlCommand.focus(SignedOutHeading, (found) => found).pipe(Command.asNoop);

// The text of an `Auth.errors` key, or the key itself when the catalogue has
// none (an error that is already text).
const errorTextOf = (tr: ReturnType<typeof createTranslator>, key: string): string =>
  tr.has(`Auth.errors.${key}`) ? tr.t(`Auth.errors.${key}`) : key;

// The signed-out pages' primary action: a 44px brand pill, full width.
const primaryButton = <Msg>(
  h: Html.H<Msg>,
  options: { readonly disabled?: boolean; readonly onPress?: Msg; readonly submit?: boolean },
) =>
  uiButton(h, {
    className: "w-full",
    ...(options.disabled === undefined ? {} : { disabled: options.disabled }),
    ...(options.onPress === undefined ? {} : { onPress: options.onPress }),
    size: "xl",
    type: options.submit === true ? "submit" : "button",
    variant: "brand",
  });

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

const LoginEmailInput = Html.ref("LoginEmailInput", "input");
const LoginPasswordInput = Html.ref("LoginPasswordInput", "input");
const LoginCodeInput = Html.ref("LoginCodeInput", "input");

const loginFieldsOf = (step: "credentials" | "twoFactor"): readonly SignedOutField[] =>
  step === "twoFactor" ? ["code"] : ["email", "password"];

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
    Failed: ($, { message }) => {
      const failed = $.evolve({
        error: message === "" ? null : message,
        submitting: false,
        submittingProvider: null,
      });
      const field = fieldOfError(message, loginFieldsOf($.model.step));

      return field === "email"
        ? failed.run(focusField(LoginEmailInput))
        : field === "password"
          ? failed.run(focusField(LoginPasswordInput))
          : field === "code"
            ? failed.run(focusField(LoginCodeInput))
            : failed;
    },
    LoadedNotice: ($, { notice }) =>
      notice === "accountDeleted"
        ? $.run(
            ShowToastCommand.make({
              id: "account-deleted",
              title: createTranslator($.props.locale).t("AccountSettings.delete.deleted"),
            }).pipe(Command.asNoop),
          )
        : $.model,
    // The password gives way to the second step's code field: focus goes there.
    NeedsTwoFactor: ($) =>
      $.evolve({
        error: null,
        step: "twoFactor" as const,
        submitting: false,
        submittingProvider: null,
      }).run(focusField(LoginCodeInput)),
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
    const errorText = activeError === null ? null : errorTextOf(tr, activeError);
    const errorField = fieldOfError(activeError, loginFieldsOf(model.step));
    const fieldError = (field: SignedOutField) => (errorField === field ? errorText : null);
    const formAlert =
      activeError !== null && errorText !== null && errorField === null
        ? authErrorAlert(h, tr, activeError, errorText)
        : null;

    return signedOutFrame(
      h,
      {
        locale: h.props.locale,
        path: pathWithSearch("/login", { next: h.props.next }),
        ...(model.step === "twoFactor" ? { subtitle: tr.t("TwoStep.challengeAbout") } : {}),
        title:
          model.step === "twoFactor" ? tr.t("TwoStep.challengeTitle") : tr.t("SignInPage.title"),
      },
      model.step === "twoFactor"
        ? h.form
            .on("submit", () => LoginMsg.SubmittedTwoFactor(), { preventDefault: true })
            .class("flex flex-col gap-4")
            .children(
              signedOutField(h, {
                error: fieldError("code"),
                id: "totp-code",
                input: {
                  autocomplete: "one-time-code",
                  inputMode: "numeric",
                  name: "code",
                  onUpdate: (value) => LoginMsg.ChangedCode({ value: Redacted.make(value) }),
                  placeholder: tr.t("TwoStep.enterCode"),
                  required: true,
                  type: "text",
                  value: Redacted.value(model.code),
                },
                key: "totp-code",
                label: tr.t("TwoStep.code"),
                ref: LoginCodeInput,
              }),
              h.label
                .attr("for", "trust-device")
                .class("flex cursor-pointer items-center gap-2 text-ui-xs text-ink-muted")
                .children(
                  uiCheckbox(h, {
                    checked: model.trustDevice,
                    id: "trust-device",
                    onToggle: (checked) => LoginMsg.ToggledTrustDevice({ checked }),
                  }),
                  h.span(tr.t("TwoStep.trust")),
                ),
              formAlert,
              primaryButton(h, { disabled: model.submitting, submit: true }).children(
                model.submitting ? tr.t("TwoStep.verifying") : tr.t("TwoStep.verify"),
              ),
            )
        : h.div.children(
            h.form
              .on("submit", () => LoginMsg.Submitted(), { preventDefault: true })
              .class("flex flex-col gap-4")
              .children(
                settings.signInProviders.length > 0 &&
                  !isTwoStepPasswordNotice &&
                  settings.signInProviders.map((provider) =>
                    uiButton(h, {
                      className: "w-full",
                      disabled: model.submitting,
                      onPress: LoginMsg.ClickedProvider({
                        providerId: provider.id,
                        signUpOffered,
                      }),
                      size: "xl",
                      variant: "secondary",
                    })
                      .key(provider.id)
                      .children(tr.t("Auth.providers.continueWith", { name: provider.name })),
                  ),
                signedOutField(h, {
                  error: fieldError("email"),
                  id: "login-email",
                  input: {
                    autocomplete: "username",
                    name: "email",
                    onUpdate: (value) => LoginMsg.ChangedEmail({ value }),
                    required: true,
                    type: "email",
                    value: model.email,
                  },
                  key: "login-email",
                  label: tr.t("Auth.email"),
                  ref: LoginEmailInput,
                }),
                signedOutField(h, {
                  error: fieldError("password"),
                  id: "login-password",
                  input: {
                    autocomplete: "current-password",
                    name: "password",
                    onUpdate: (value) => LoginMsg.ChangedPassword({ value: Redacted.make(value) }),
                    required: true,
                    type: "password",
                    value: Redacted.value(model.password),
                  },
                  key: "login-password",
                  label: tr.t("Auth.password"),
                  ref: LoginPasswordInput,
                  labelEnd: signedOutLabelLink(h, {
                    href: localizePath("/forgot-password", h.props.locale),
                    label: tr.t("SignInPage.forgotPassword"),
                  }),
                }),
                settings.turnstileSiteKey !== null &&
                  PealTurnstile(h)
                    .siteKey(settings.turnstileSiteKey)
                    .on("turnstile-token", ({ token }) => LoginMsg.ChangedCaptcha({ token })),
                formAlert,
                primaryButton(h, { disabled: model.submitting, submit: true }).children(
                  model.submitting && model.submittingProvider === null
                    ? tr.t("SignInPage.submitting")
                    : tr.t("SignInPage.submit"),
                ),
              ),
            signUpOffered &&
              signedOutFooter(h, {
                href: localizePath("/signup", h.props.locale),
                link: tr.t("SignInPage.signUp"),
                text: tr.t("SignInPage.noAccount"),
              }),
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

const SignupNameInput = Html.ref("SignupNameInput", "input");
const SignupEmailInput = Html.ref("SignupEmailInput", "input");
const SignupPasswordInput = Html.ref("SignupPasswordInput", "input");
const signupFields: readonly SignedOutField[] = ["name", "email", "password"];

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
    Failed: ($, { message }) => {
      const failed = $.evolve({
        error: message === "" ? null : message,
        submitting: false,
        submittingProvider: null,
      });
      const field = fieldOfError(message, signupFields);

      return field === "name"
        ? failed.run(focusField(SignupNameInput))
        : field === "email"
          ? failed.run(focusField(SignupEmailInput))
          : field === "password"
            ? failed.run(focusField(SignupPasswordInput))
            : failed;
    },
    NeedsConfirmation: ($) =>
      $.evolve({
        confirmedPrompt: true,
        error: null,
        submitting: false,
        submittingProvider: null,
      }).run(focusHeading),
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
    const errorText = activeError === null ? null : errorTextOf(tr, activeError);
    const errorField = fieldOfError(activeError, signupFields);
    const fieldError = (field: SignedOutField) => (errorField === field ? errorText : null);
    const loginParams = new URLSearchParams({
      error: "two_step_password",
      from: "provider",
    });
    const loginNext = h.props.next ?? (inviteId !== null ? signUpLanding(inviteId) : null);

    if (loginNext !== null) {
      loginParams.set("next", loginNext);
    }

    const twoStepLoginHref = localizePath(`/login?${loginParams.toString()}`, h.props.locale);
    // The language switch keeps where the account leads and its invitation.
    const signupPath = pathWithSearch("/signup", {
      invitation: inviteId,
      next: h.props.next,
    });
    const haveAccount = signedOutFooter(h, {
      href: localizePath("/login", h.props.locale),
      link: tr.t("SignUpPage.signIn"),
      text: tr.t("SignUpPage.haveAccount"),
    });

    if (model.confirmedPrompt) {
      return signedOutFrame(
        h,
        { locale: h.props.locale, path: signupPath, title: tr.t("SignUpPage.checkInbox") },
        signedOutText(h, tr.t("SignUpPage.sent", { email: model.email })),
      );
    }

    return signedOutFrame(
      h,
      {
        locale: h.props.locale,
        path: signupPath,
        // A server that makes accounts by invitation shows no form: the
        // title says so, and the line under it what to do.
        title:
          !formShown && !(isTwoStepPasswordNotice && errorText !== null)
            ? tr.t("SignUpPage.byInvitation")
            : tr.t("SignUpPage.title"),
      },
      isTwoStepPasswordNotice && errorText !== null
        ? h.div.class("flex flex-col gap-4").children(
            authErrorAlert(h, tr, activeError, errorText),
            uiLinkButton(h, {
              className: "w-full",
              href: twoStepLoginHref,
              size: "xl",
              variant: "brand",
            }).children(tr.t("SignInPage.submit")),
          )
        : !formShown
          ? h.div.children(
              signedOutText(h, tr.t("SignUpPage.byInvitationDescription")),
              haveAccount,
            )
          : h.div.children(
              h.form
                .on("submit", () => SignupMsg.Submitted(), { preventDefault: true })
                .class("flex flex-col gap-4")
                .children(
                  settings.signInProviders.length > 0 &&
                    settings.signInProviders.map((provider) =>
                      uiButton(h, {
                        className: "w-full",
                        disabled: model.submitting,
                        onPress: SignupMsg.ClickedProvider({
                          invitationId: inviteId,
                          providerId: provider.id,
                        }),
                        size: "xl",
                        variant: "secondary",
                      })
                        .key(provider.id)
                        .children(tr.t("Auth.providers.continueWith", { name: provider.name })),
                    ),
                  signedOutField(h, {
                    error: fieldError("name"),
                    id: "signup-name",
                    input: {
                      autocomplete: "name",
                      name: "name",
                      onUpdate: (value) => SignupMsg.ChangedName({ value }),
                      required: true,
                      type: "text",
                      value: model.name,
                    },
                    key: "signup-name",
                    label: tr.t("Auth.name"),
                    ref: SignupNameInput,
                  }),
                  signedOutField(h, {
                    error: fieldError("email"),
                    id: "signup-email",
                    input: {
                      // The account's user name, so a password manager
                      // saves the new password with it.
                      autocomplete: "username",
                      name: "email",
                      onUpdate: (value) => SignupMsg.ChangedEmail({ value }),
                      required: true,
                      type: "email",
                      value: model.email,
                    },
                    key: "signup-email",
                    label: tr.t("Auth.email"),
                    ref: SignupEmailInput,
                  }),
                  signedOutField(h, {
                    description: tr.t("Auth.passwordHint"),
                    error: fieldError("password"),
                    id: "signup-password",
                    input: {
                      autocomplete: "new-password",
                      minLength: 12,
                      name: "password",
                      onUpdate: (value) =>
                        SignupMsg.ChangedPassword({ value: Redacted.make(value) }),
                      required: true,
                      type: "password",
                      value: Redacted.value(model.password),
                    },
                    key: "signup-password",
                    label: tr.t("Auth.password"),
                    ref: SignupPasswordInput,
                  }),
                  settings.turnstileSiteKey !== null &&
                    PealTurnstile(h)
                      .siteKey(settings.turnstileSiteKey)
                      .on("turnstile-token", ({ token }) => SignupMsg.ChangedCaptcha({ token })),
                  activeError !== null &&
                    errorText !== null &&
                    errorField === null &&
                    authErrorAlert(h, tr, activeError, errorText),
                  primaryButton(h, { disabled: model.submitting, submit: true }).children(
                    model.submitting && model.submittingProvider === null
                      ? tr.t("SignUpPage.submitting")
                      : tr.t("SignUpPage.submit"),
                  ),
                ),
              haveAccount,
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

// A confirmation link that expired or was used: the page says so, with no
// button to press again.
const deadConfirmation = (error: string | null): boolean =>
  error === "expired" || error === "invalid";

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
    Failed: ($, { message }) => {
      const failed = $.evolve({ error: message, submitting: false });

      return deadConfirmation(message) ? failed.run(focusHeading) : failed;
    },
    Succeeded: ($) =>
      $.evolve({ confirmed: true, error: null, submitting: false }).run(focusHeading),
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

      return signedOutFrame(
        h,
        {
          locale: h.props.locale,
          path: confirmPath,
          title: tr.t("VerifyEmailPage.title"),
        },
        h.div.class("flex flex-col gap-6").children(
          signedOutText(h, tr.t("VerifyEmailPage.description")),
          h.a
            .attrs({ "data-size": "xl", "data-slot": "button", href: continueHref })
            .on("click", () => ConfirmMsg.ClickedContinue({ href: continueHref }), {
              preventDefault: true,
            })
            .class(buttonClasses("brand", "xl", "w-full"))
            .children(tr.t("VerifyEmailPage.continue")),
        ),
      );
    }

    const pagePath = h.props.routeTag === "VerifyEmail" ? "/verify-email" : "/confirm-email";

    if (deadConfirmation(model.error)) {
      return signedOutFrame(
        h,
        { locale: h.props.locale, path: pagePath, title: tr.t("VerifyEmailPage.invalidTitle") },
        h.div.class("flex flex-col gap-6").children(
          signedOutText(h, tr.t("VerifyEmailPage.expiredDescription")),
          uiLinkButton(h, {
            className: "w-full",
            href: localizePath("/login", h.props.locale),
            size: "xl",
            variant: "brand",
          }).children(tr.t("VerifyEmailPage.signIn")),
        ),
      );
    }

    return signedOutFrame(
      h,
      {
        locale: h.props.locale,
        path: pagePath,
        title: tr.t("VerifyEmailPage.confirmTitle"),
      },
      model.token === null
        ? signedOutText(h, tr.t("SignUpPage.checkInbox"))
        : h.div.class("flex flex-col gap-4").children(
            signedOutText(h, tr.t("VerifyEmailPage.confirmDescription")),
            model.error !== null &&
              uiAlert(h, {
                description: tr.t("VerifyEmailPage.failedDescription"),
                variant: "destructive",
              }),
            primaryButton(h, {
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
    Sent: ($) => $.evolve({ sent: true, submitting: false }).run(focusHeading),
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

    const backToSignIn = signedOutFooter(h, {
      href: localizePath("/login", h.props.locale),
      link: tr.t("ForgotPasswordPage.back"),
    });

    return signedOutFrame(
      h,
      {
        locale: h.props.locale,
        path: "/forgot-password",
        title: model.sent ? tr.t("SignUpPage.checkInbox") : tr.t("ForgotPasswordPage.title"),
      },
      model.sent
        ? h.div.children(
            signedOutText(h, tr.t("ForgotPasswordPage.sent", { email: model.email })),
            backToSignIn,
          )
        : h.div.children(
            h.form
              .on("submit", () => ForgotMsg.Submitted(), { preventDefault: true })
              .class("flex flex-col gap-4")
              .children(
                signedOutText(h, tr.t("ForgotPasswordPage.description")),
                signedOutField(h, {
                  id: "forgot-email",
                  input: {
                    autocomplete: "email",
                    name: "email",
                    onUpdate: (value) => ForgotMsg.ChangedEmail({ value }),
                    required: true,
                    type: "email",
                    value: model.email,
                  },
                  key: "forgot-email",
                  label: tr.t("Auth.email"),
                }),
                settings.turnstileSiteKey !== null &&
                  PealTurnstile(h)
                    .siteKey(settings.turnstileSiteKey)
                    .on("turnstile-token", ({ token }) => ForgotMsg.ChangedCaptcha({ token })),
                primaryButton(h, { disabled: model.submitting, submit: true }).children(
                  model.submitting
                    ? tr.t("ForgotPasswordPage.submitting")
                    : tr.t("ForgotPasswordPage.submit"),
                ),
              ),
            backToSignIn,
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

const ResetPasswordInput = Html.ref("ResetPasswordInput", "input");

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
    Failed: ($, { message }) => {
      const failed = $.evolve({ error: message, submitting: false });

      // A link that no longer works gives way to its status page.
      return message === "INVALID_TOKEN"
        ? failed.run(focusHeading)
        : fieldOfError(message, ["password"]) === null
          ? failed
          : failed.run(focusField(ResetPasswordInput));
    },
    Submitted: ($) =>
      $.props.token === null || $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            AuthResetPasswordCommand.make({
              newPassword: $.model.password,
              token: $.props.token,
            }).pipe(
              Command.match({
                onFailure: (error) =>
                  ResetMsg.Failed({
                    message: authErrorKey({ code: error.code, status: error.status ?? 400 }),
                  }),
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

    if (h.props.token === null || model.error === "INVALID_TOKEN") {
      return signedOutFrame(
        h,
        {
          locale: h.props.locale,
          path: "/reset-password",
          title: tr.t("ResetPasswordPage.invalidTitle"),
        },
        h.div.class("flex flex-col gap-6").children(
          signedOutText(h, tr.t("ResetPasswordPage.invalidDescription")),
          uiLinkButton(h, {
            className: "w-full",
            href: localizePath("/forgot-password", h.props.locale),
            size: "xl",
            variant: "brand",
          }).children(tr.t("ResetPasswordPage.requestAgain")),
        ),
      );
    }

    const errorText = model.error === null ? null : errorTextOf(tr, model.error);
    const onField = fieldOfError(model.error, ["password"]) !== null;

    return signedOutFrame(
      h,
      { locale: h.props.locale, path: "/reset-password", title: tr.t("ResetPasswordPage.title") },
      h.form
        .on("submit", () => ResetMsg.Submitted(), { preventDefault: true })
        .class("flex flex-col gap-4")
        .children(
          signedOutText(h, tr.t("ResetPasswordPage.description")),
          signedOutField(h, {
            description: tr.t("Auth.passwordHint"),
            error: onField ? errorText : null,
            id: "reset-password",
            input: {
              autocomplete: "new-password",
              minLength: 12,
              name: "newPassword",
              onUpdate: (value) => ResetMsg.ChangedPassword({ value: Redacted.make(value) }),
              required: true,
              type: "password",
              value: Redacted.value(model.password),
            },
            key: "reset-password",
            label: tr.t("Auth.newPassword"),
            ref: ResetPasswordInput,
          }),
          errorText !== null &&
            !onField &&
            uiAlert(h, { description: errorText, variant: "destructive" }),
          primaryButton(h, { disabled: model.submitting, submit: true }).children(
            model.submitting
              ? tr.t("ResetPasswordPage.submitting")
              : tr.t("ResetPasswordPage.submit"),
          ),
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
                onFailure: (error) => InviteMsg.Failed({ message: invitationRefusalOf(error) }),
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

    const invitationPath = `/invitations/${h.props.id}`;
    const returning = `?next=${encodeURIComponent(invitationPath)}`;
    // The session ended before the answer (401): sign in again, here.
    const sessionLost = model.error === "signedOut";
    const signedIn = h.props.signedIn && !sessionLost;
    // `model.error` is the catalogue key of what to say (`invitationRefusalOf`).
    const errorText =
      model.error === null
        ? null
        : sessionLost
          ? tr.t("InvitationPage.signedOut")
          : tr.t(model.error);

    return signedOutFrame(
      h,
      {
        locale: h.props.locale,
        path: invitationPath,
        title: tr.t("InvitationPage.title"),
      },
      h.div.class("flex flex-col gap-6").children(
        signedOutText(
          h,
          h.props.signedIn ? tr.t("InvitationPage.description") : tr.t("InvitationPage.signedOut"),
        ),
        h.div.class("flex flex-col gap-4").children(
          errorText !== null && uiAlert(h, { description: errorText, variant: "destructive" }),
          signedIn
            ? primaryButton(h, {
                disabled: model.submitting,
                onPress: InviteMsg.ClickedAccept(),
              }).children(
                model.submitting ? tr.t("InvitationPage.accepting") : tr.t("InvitationPage.accept"),
              )
            : [
                uiLinkButton(h, {
                  className: "w-full",
                  href: localizePath(`/login${returning}`, h.props.locale),
                  size: "xl",
                  variant: "brand",
                })
                  .key("sign-in")
                  .children(tr.t("InvitationPage.signIn")),
                uiLinkButton(h, {
                  className: "w-full",
                  href: localizePath(`/signup${returning}`, h.props.locale),
                  size: "xl",
                  variant: "secondary",
                })
                  .key("sign-up")
                  .children(tr.t("InvitationPage.signUp")),
              ],
        ),
      ),
    );
  },
});

export type AuthLocale = Locale;
