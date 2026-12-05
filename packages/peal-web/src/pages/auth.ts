import { Effect, Option, Redacted, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Toaster } from "effect/ui/kit";
import {
  inputClasses,
  labelClasses,
  uiAlert,
  uiButton,
  uiCheckbox,
} from "peal-ui/effect/primitives";
import { loadAnew } from "#app-context.ts";
import { authClient } from "#auth/client.ts";
import { confirmationResultOf } from "#auth/email-confirmation.ts";
import { nextPathOf } from "#auth/next-path.ts";
import { tellOtherTabs } from "#auth/session-news.ts";
import { createTranslator } from "#i18n/translator.ts";
import { plainFrame } from "#pages/shell.ts";
import { localizePath } from "#routes.ts";
import type { Locale } from "#routes.ts";

const SignInDataSchema = Schema.Struct({
  twoFactorRedirect: Schema.optionalKey(Schema.Boolean),
  user: Schema.Struct({
    id: Schema.optionalKey(Schema.String),
  }).pipe(Schema.NullOr, Schema.optionalKey),
});

const SignUpDataSchema = Schema.Struct({
  token: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  user: Schema.Struct({
    id: Schema.optionalKey(Schema.String),
  }).pipe(Schema.NullOr, Schema.optionalKey),
});

const decodeSignInData = Schema.decodeUnknownOption(SignInDataSchema);
const decodeSignUpData = Schema.decodeUnknownOption(SignUpDataSchema);

// ---------------------------------------------------------------------------
// Login Page
// ---------------------------------------------------------------------------

const LoginMsg = UiSchema.TaggedEnum({
  ChangedCode: { value: Schema.Redacted(Schema.String) },
  ChangedEmail: { value: Schema.String },
  ChangedPassword: { value: Schema.Redacted(Schema.String) },
  Failed: { message: Schema.String },
  NeedsTwoFactor: {},
  Submitted: {},
  SubmittedTwoFactor: {},
  ToggledTrustDevice: { checked: Schema.Boolean },
});

const signInPasswordCmd = Command.make(
  "Login/SignInPassword",
  {
    args: Schema.Struct({
      email: Schema.String,
      locale: Schema.Literals(["en", "fr"]),
      next: Schema.NullOr(Schema.String),
      password: Schema.Redacted(Schema.String),
    }),
  },
  ({ email, locale, next, password }) =>
    Effect.tryPromise({
      catch: () => "unexpected",
      try: async () => {
        const res = await authClient.signIn.email({
          email,
          password: Redacted.value(password),
        });

        if (res.error) {
          return {
            code: res.error.code ?? res.error.message ?? "INVALID_EMAIL_OR_PASSWORD",
            kind: "error" as const,
          };
        }

        const data = Option.getOrUndefined(decodeSignInData(res.data));

        if (data?.twoFactorRedirect === true) {
          return { kind: "twoFactor" as const };
        }

        const userId = data?.user?.id;

        if (userId !== undefined) {
          tellOtherTabs({ kind: "signedIn", userId });
        }

        const safeNext = Option.getOrElse(nextPathOf(next ?? undefined), () => "/");
        const target = localizePath(safeNext, locale);

        loadAnew(target);

        return { kind: "ok" as const };
      },
    }).pipe(
      Effect.match({
        onFailure: (code) => LoginMsg.Failed({ message: code }),
        onSuccess: (outcome) => {
          if (outcome.kind === "twoFactor") {
            return LoginMsg.NeedsTwoFactor();
          }

          if (outcome.kind === "error") {
            return LoginMsg.Failed({ message: outcome.code });
          }

          return LoginMsg.Failed({ message: "" });
        },
      }),
    ),
);

const verifyTwoFactorCmd = Command.make(
  "Login/VerifyTwoFactor",
  {
    args: Schema.Struct({
      code: Schema.Redacted(Schema.String),
      locale: Schema.Literals(["en", "fr"]),
      next: Schema.NullOr(Schema.String),
      trustDevice: Schema.Boolean,
    }),
  },
  ({ code, locale, next, trustDevice }) =>
    Effect.tryPromise({
      catch: () => "INVALID_TWO_FACTOR_CODE",
      try: async () => {
        const res = await authClient.twoFactor.verifyTotp({
          code: Redacted.value(code).trim(),
          trustDevice,
        });

        if (res.error) {
          return {
            code: res.error.code ?? "INVALID_TWO_FACTOR_CODE",
            kind: "error" as const,
          };
        }

        const safeNext = Option.getOrElse(nextPathOf(next ?? undefined), () => "/");

        loadAnew(localizePath(safeNext, locale));

        return { kind: "ok" as const };
      },
    }).pipe(
      Effect.match({
        onFailure: (err) => LoginMsg.Failed({ message: err }),
        onSuccess: (outcome) =>
          outcome.kind === "error"
            ? LoginMsg.Failed({ message: outcome.code })
            : LoginMsg.Failed({ message: "" }),
      }),
    ),
);

export const LoginPage = Html.component({
  message: LoginMsg,
  model: Schema.Struct({
    code: Schema.Redacted(Schema.String),
    email: Schema.String,
    error: Schema.NullOr(Schema.String),
    password: Schema.Redacted(Schema.String),
    step: Schema.Literals(["credentials", "twoFactor"]),
    submitting: Schema.Boolean,
    trustDevice: Schema.Boolean,
  }),
  name: "LoginPage",
  props: Schema.Struct({
    initialError: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    next: Schema.NullOr(Schema.String),
  }),
}).make({
  init: ($) => ({
    code: Redacted.make(""),
    email: "",
    error: $.props.initialError,
    password: Redacted.make(""),
    step: "credentials" as const,
    submitting: false,
    trustDevice: false,
  }),
  update: {
    ChangedCode: ($, { value }) => $.evolve({ code: value, error: null }),
    ChangedEmail: ($, { value }) => $.evolve({ email: value, error: null }),
    ChangedPassword: ($, { value }) => $.evolve({ error: null, password: value }),
    Failed: ($, { message }) =>
      $.evolve({
        error: message === "" ? null : message,
        submitting: false,
      }),
    NeedsTwoFactor: ($) => $.evolve({ error: null, step: "twoFactor" as const, submitting: false }),
    Submitted: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            signInPasswordCmd.make({
              email: $.model.email.trim(),
              locale: $.props.locale,
              next: $.props.next,
              password: $.model.password,
            }),
          ),
    SubmittedTwoFactor: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            verifyTwoFactorCmd.make({
              code: $.model.code,
              locale: $.props.locale,
              next: $.props.next,
              trustDevice: $.model.trustDevice,
            }),
          ),
    ToggledTrustDevice: ($, { checked }) => $.evolve({ trustDevice: checked }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const errorText =
      model.error === null
        ? null
        : tr.has(`Auth.errors.${model.error}`)
          ? tr.t(`Auth.errors.${model.error}`)
          : model.error;

    return plainFrame(
      h,
      {
        locale: h.props.locale,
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
                h.input
                  .attrs({
                    autocomplete: "one-time-code",
                    id: "totp-code",
                    inputmode: "numeric",
                    name: "code",
                    placeholder: tr.t("TwoStep.enterCode"),
                    required: "",
                    type: "text",
                  })
                  .class(inputClasses)
                  .value(Redacted.value(model.code))
                  .on("input", ({ value }) =>
                    LoginMsg.ChangedCode({ value: Redacted.make(value) }),
                  ),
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
              errorText !== null &&
                uiAlert(h, {
                  description: errorText,
                  variant: "destructive",
                }),
              h.div.class("flex flex-col gap-1.5").children(
                h.label.attr("for", "login-email").class(labelClasses).children(tr.t("Auth.email")),
                h.input
                  .attrs({
                    autocomplete: "email",
                    id: "login-email",
                    name: "email",
                    required: "",
                    type: "email",
                  })
                  .class(inputClasses)
                  .value(model.email)
                  .on("input", ({ value }) => LoginMsg.ChangedEmail({ value })),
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
                h.input
                  .attrs({
                    autocomplete: "current-password",
                    id: "login-password",
                    name: "password",
                    required: "",
                    type: "password",
                  })
                  .class(inputClasses)
                  .value(Redacted.value(model.password))
                  .on("input", ({ value }) =>
                    LoginMsg.ChangedPassword({ value: Redacted.make(value) }),
                  ),
              ),
              uiButton(h, {
                className: "w-full",
                disabled: model.submitting,
                type: "submit",
              }).children(
                model.submitting ? tr.t("SignInPage.submitting") : tr.t("SignInPage.submit"),
              ),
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
  ChangedEmail: { value: Schema.String },
  ChangedName: { value: Schema.String },
  ChangedPassword: { value: Schema.Redacted(Schema.String) },
  Failed: { message: Schema.String },
  NeedsConfirmation: {},
  Submitted: {},
});

const signUpCmd = Command.make(
  "Signup/Submit",
  {
    args: Schema.Struct({
      email: Schema.String,
      locale: Schema.Literals(["en", "fr"]),
      name: Schema.String,
      next: Schema.NullOr(Schema.String),
      password: Schema.Redacted(Schema.String),
    }),
  },
  ({ email, locale, name, next, password }) =>
    Effect.tryPromise({
      catch: () => "unexpected",
      try: async () => {
        const callbackURL = localizePath("/confirm-email", locale);

        const res = await authClient.signUp.email({
          callbackURL,
          email,
          name,
          password: Redacted.value(password),
        });

        if (res.error) {
          return {
            code: res.error.code ?? res.error.message ?? "SIGN_UP_FAILED",
            kind: "error" as const,
          };
        }

        const data = Option.getOrUndefined(decodeSignUpData(res.data));

        if (data?.token !== undefined && data.token !== null && data.token !== "") {
          const userId = data.user?.id;

          if (userId !== undefined) {
            tellOtherTabs({ kind: "signedIn", userId });
          }

          const safeNext = Option.getOrElse(nextPathOf(next ?? undefined), () => "/");

          loadAnew(localizePath(safeNext, locale));

          return { kind: "signedIn" as const };
        }

        return { kind: "confirm" as const };
      },
    }).pipe(
      Effect.match({
        onFailure: (code) => SignupMsg.Failed({ message: code }),
        onSuccess: (outcome) => {
          if (outcome.kind === "confirm") {
            return SignupMsg.NeedsConfirmation();
          }

          if (outcome.kind === "error") {
            return SignupMsg.Failed({ message: outcome.code });
          }

          return SignupMsg.Failed({ message: "" });
        },
      }),
    ),
);

export const SignupPage = Html.component({
  message: SignupMsg,
  model: Schema.Struct({
    confirmedPrompt: Schema.Boolean,
    email: Schema.String,
    error: Schema.NullOr(Schema.String),
    name: Schema.String,
    password: Schema.Redacted(Schema.String),
    submitting: Schema.Boolean,
  }),
  name: "SignupPage",
  props: Schema.Struct({
    initialEmail: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    next: Schema.NullOr(Schema.String),
  }),
}).make({
  init: ($) => ({
    confirmedPrompt: false,
    email: $.props.initialEmail ?? "",
    error: null,
    name: "",
    password: Redacted.make(""),
    submitting: false,
  }),
  update: {
    ChangedEmail: ($, { value }) => $.evolve({ email: value, error: null }),
    ChangedName: ($, { value }) => $.evolve({ error: null, name: value }),
    ChangedPassword: ($, { value }) => $.evolve({ error: null, password: value }),
    Failed: ($, { message }) =>
      $.evolve({ error: message === "" ? null : message, submitting: false }),
    NeedsConfirmation: ($) => $.evolve({ confirmedPrompt: true, error: null, submitting: false }),
    Submitted: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            signUpCmd.make({
              email: $.model.email.trim(),
              locale: $.props.locale,
              name: $.model.name.trim(),
              next: $.props.next,
              password: $.model.password,
            }),
          ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const errorText =
      model.error === null
        ? null
        : tr.has(`Auth.errors.${model.error}`)
          ? tr.t(`Auth.errors.${model.error}`)
          : model.error;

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
        : h.form
            .on("submit", () => SignupMsg.Submitted(), { preventDefault: true })
            .class("flex flex-col gap-4")
            .children(
              errorText !== null &&
                uiAlert(h, {
                  description: errorText,
                  variant: "destructive",
                }),
              h.div.class("flex flex-col gap-1.5").children(
                h.label.attr("for", "signup-name").class(labelClasses).children(tr.t("Auth.name")),
                h.input
                  .attrs({
                    autocomplete: "name",
                    id: "signup-name",
                    name: "name",
                    required: "",
                    type: "text",
                  })
                  .class(inputClasses)
                  .value(model.name)
                  .on("input", ({ value }) => SignupMsg.ChangedName({ value })),
              ),
              h.div.class("flex flex-col gap-1.5").children(
                h.label
                  .attr("for", "signup-email")
                  .class(labelClasses)
                  .children(tr.t("Auth.email")),
                h.input
                  .attrs({
                    autocomplete: "email",
                    id: "signup-email",
                    name: "email",
                    required: "",
                    type: "email",
                  })
                  .class(inputClasses)
                  .value(model.email)
                  .on("input", ({ value }) => SignupMsg.ChangedEmail({ value })),
              ),
              h.div.class("flex flex-col gap-1.5").children(
                h.label
                  .attr("for", "signup-password")
                  .class(labelClasses)
                  .children(tr.t("Auth.password")),
                h.input
                  .attrs({
                    autocomplete: "new-password",
                    id: "signup-password",
                    minlength: "12",
                    name: "password",
                    required: "",
                    type: "password",
                  })
                  .class(inputClasses)
                  .value(Redacted.value(model.password))
                  .on("input", ({ value }) =>
                    SignupMsg.ChangedPassword({ value: Redacted.make(value) }),
                  ),
                h.p.class("text-xs text-muted-foreground").children(tr.t("Auth.passwordHint")),
              ),
              uiButton(h, {
                className: "w-full",
                disabled: model.submitting,
                type: "submit",
              }).children(
                model.submitting ? tr.t("SignUpPage.submitting") : tr.t("SignUpPage.submit"),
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
  Failed: { message: Schema.String },
  Succeeded: {},
});

const stripConfirmTokenCmd = Command.make(
  "ConfirmEmail/StripToken",
  { args: Schema.Struct({}) },
  () =>
    Effect.sync(() => {
      if (typeof globalThis.window !== "undefined" && globalThis.window.location.search !== "") {
        globalThis.window.history.replaceState(null, "", globalThis.window.location.pathname);
      }
    }),
);

const confirmEmailCmd = Command.make(
  "ConfirmEmail/Verify",
  {
    args: Schema.Struct({
      token: Schema.Redacted(Schema.String),
    }),
  },
  ({ token }) =>
    Effect.tryPromise({
      catch: () => "failed" as const,
      try: async () => {
        const res = await authClient.$fetch("/confirm-email", {
          body: { token: Redacted.value(token) },
          method: "POST",
        });

        return confirmationResultOf(res);
      },
    }).pipe(
      Effect.match({
        onFailure: (message) => ConfirmMsg.Failed({ message }),
        onSuccess: (result) =>
          result === "signedIn" ? ConfirmMsg.Succeeded() : ConfirmMsg.Failed({ message: result }),
      }),
    ),
);

export const ConfirmEmailPage = Html.component({
  message: ConfirmMsg,
  model: Schema.Struct({
    confirmed: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
    submitting: Schema.Boolean,
    token: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
  }),
  name: "ConfirmEmailPage",
  props: Schema.Struct({
    email: Schema.NullOr(Schema.String),
    locale: Schema.Literals(["en", "fr"]),
    next: Schema.NullOr(Schema.String),
    token: Schema.String.pipe(Schema.Redacted, Schema.NullOr),
  }),
}).make({
  init: ($) =>
    $.set({
      confirmed: false,
      error: null,
      submitting: false,
      token: $.props.token,
    }).run(stripConfirmTokenCmd.make({}).pipe(Command.asNoop)),
  update: {
    ClickedConfirm: ($) =>
      $.model.token === null || $.model.submitting
        ? $.model
        : $.evolve({ error: null, submitting: true }).run(
            confirmEmailCmd.make({
              token: $.model.token,
            }),
          ),
    Failed: ($, { message }) => $.evolve({ error: message, submitting: false }),
    Succeeded: ($) => $.evolve({ confirmed: true, error: null, submitting: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    if (model.confirmed) {
      const safeNext = Option.getOrElse(nextPathOf(h.props.next ?? undefined), () => "/");

      return plainFrame(
        h,
        {
          locale: h.props.locale,
          title: tr.t("VerifyEmailPage.title"),
        },
        h.div
          .class("flex flex-col gap-4")
          .children(
            h.p
              .class("text-sm text-muted-foreground")
              .children(tr.t("VerifyEmailPage.description")),
            h.a
              .attr("href", localizePath(safeNext, h.props.locale))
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
  ChangedEmail: { value: Schema.String },
  Sent: {},
  Submitted: {},
});

const forgotPasswordCmd = Command.make(
  "ForgotPassword/Request",
  {
    args: Schema.Struct({
      email: Schema.String,
      locale: Schema.Literals(["en", "fr"]),
    }),
  },
  ({ email, locale }) =>
    Effect.gen(function* requestReset() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post("/api/auth/request-password-reset").pipe(
        HttpClientRequest.bodyJsonUnsafe({
          email,
          redirectTo: localizePath("/reset-password", locale),
        }),
      );

      yield* client.execute(req);
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.match({
        onFailure: () => ForgotMsg.Sent(),
        onSuccess: () => ForgotMsg.Sent(),
      }),
    ),
);

export const ForgotPasswordPage = Html.component({
  message: ForgotMsg,
  model: Schema.Struct({
    email: Schema.String,
    sent: Schema.Boolean,
    submitting: Schema.Boolean,
  }),
  name: "ForgotPasswordPage",
  props: Schema.Struct({ locale: Schema.Literals(["en", "fr"]) }),
}).make({
  init: () => ({ email: "", sent: false, submitting: false }),
  update: {
    ChangedEmail: ($, { value }) => $.evolve({ email: value }),
    Sent: ($) => $.evolve({ sent: true, submitting: false }),
    Submitted: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({ submitting: true }).run(
            forgotPasswordCmd.make({
              email: $.model.email.trim(),
              locale: $.props.locale,
            }),
          ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return plainFrame(
      h,
      { locale: h.props.locale, title: tr.t("ForgotPasswordPage.title") },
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
                h.input
                  .attrs({
                    autocomplete: "email",
                    id: "forgot-email",
                    required: "",
                    type: "email",
                  })
                  .class(inputClasses)
                  .value(model.email)
                  .on("input", ({ value }) => ForgotMsg.ChangedEmail({ value })),
              ),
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

const resetPasswordCmd = Command.make(
  "ResetPassword/Submit",
  {
    args: Schema.Struct({
      locale: Schema.Literals(["en", "fr"]),
      newPassword: Schema.Redacted(Schema.String),
      token: Schema.Redacted(Schema.String),
    }),
  },
  ({ locale, newPassword, token }) =>
    Effect.gen(function* resetPasswordCmd() {
      const ok = yield* Effect.tryPromise({
        catch: () => "RESET_FAILED",
        try: async () => {
          const res = await authClient.resetPassword({
            newPassword: Redacted.value(newPassword),
            token: Redacted.value(token),
          });

          return !res.error;
        },
      });

      if (!ok) {
        return ResetMsg.Failed({ message: "RESET_FAILED" });
      }

      const toaster = yield* Effect.serviceOption(Toaster);

      if (toaster._tag === "Some") {
        yield* toaster.value.add({
          id: "password-reset",
          title: createTranslator(locale).t("ResetPasswordPage.done"),
        });
      }

      loadAnew(localizePath("/login", locale));

      return ResetMsg.Succeeded();
    }).pipe(Effect.catch((error) => Effect.succeed(ResetMsg.Failed({ message: String(error) })))),
);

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
            resetPasswordCmd.make({
              locale: $.props.locale,
              newPassword: $.model.password,
              token: $.props.token,
            }),
          ),
    Succeeded: ($) => $.evolve({ submitting: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return plainFrame(
      h,
      { locale: h.props.locale, title: tr.t("ResetPasswordPage.title") },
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
                h.input
                  .attrs({
                    autocomplete: "new-password",
                    id: "reset-password",
                    minlength: "12",
                    name: "newPassword",
                    required: "",
                    type: "password",
                  })
                  .class(inputClasses)
                  .value(Redacted.value(model.password))
                  .on("input", ({ value }) =>
                    ResetMsg.ChangedPassword({ value: Redacted.make(value) }),
                  ),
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

const acceptInviteCmd = Command.make(
  "Invitation/Accept",
  {
    args: Schema.Struct({
      id: Schema.String,
      locale: Schema.Literals(["en", "fr"]),
    }),
  },
  ({ id, locale }) =>
    Effect.gen(function* acceptInvite() {
      const client = yield* HttpClient.HttpClient;
      const res = yield* client.execute(
        HttpClientRequest.post(`/api/invitations/${encodeURIComponent(id)}/accept`),
      );

      if (res.status < 200 || res.status >= 300) {
        return false;
      }

      loadAnew(localizePath("/", locale));

      return true;
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.match({
        onFailure: () => InviteMsg.Failed({ message: "ACCEPT_FAILED" }),
        onSuccess: (ok) =>
          ok ? InviteMsg.Succeeded() : InviteMsg.Failed({ message: "ACCEPT_FAILED" }),
      }),
    ),
);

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
            acceptInviteCmd.make({ id: $.props.id, locale: $.props.locale }),
          ),
    Failed: ($, { message }) => $.evolve({ error: message, submitting: false }),
    Succeeded: ($) => $.evolve({ submitting: false }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return plainFrame(
      h,
      { locale: h.props.locale, title: tr.t("InvitationPage.title") },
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
