import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import {
  AuthMutationResultSchema,
  SessionCheckResultSchema,
  SignInCommand,
  SignUpCommand,
  VerifySessionCommand,
} from "#auth/commands";
import { cn } from "#lib/cn";
import { t } from "#lib/i18n";
import { PealMark } from "#lib/icons";
import { DEFAULT_WORKSPACE } from "#routes";
import { Button } from "#ui/button";
import { Input } from "#ui/input";

const AuthModeSchema = Schema.Literals(["sign-in", "sign-up"]);
const ERROR_ALERT_ID = "auth-form-error";

const LoginScreenModel = Schema.Struct({
  mode: AuthModeSchema,
  name: Schema.String,
  email: Schema.String,
  password: Schema.Redacted(Schema.String),
  submitting: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});

const LoginScreenMsg = UiSchema.TaggedEnum({
  ToggledMode: {},
  UpdatedName: { value: Schema.String },
  UpdatedEmail: { value: Schema.String },
  UpdatedPassword: { value: Schema.Redacted(Schema.String) },
  Submitted: {},
  Completed: { result: AuthMutationResultSchema },
  VerifiedAfterSubmit: { outcome: SessionCheckResultSchema },
});

/**
 * Calm centered sign-in & sign-up screen speaking directly to Better Auth
 * (`/api/auth/sign-in/email` and `/api/auth/sign-up/email`).
 *
 * `restore: false` + `Schema.Redacted` ensure plaintext passwords are never
 * written into `window.history.state` or Effect UI message logs.
 */
export const LoginScreen = Html.component({
  name: "LoginScreen",
  restore: false,
  model: LoginScreenModel,
  message: LoginScreenMsg,
}).make({
  init: () => ({
    mode: "sign-in",
    name: "",
    email: "",
    password: Redacted.make(""),
    submitting: false,
    error: null,
  }),
  update: {
    ToggledMode: ($) =>
      $.model.submitting
        ? $.model
        : $.evolve({
            mode: (m) => (m === "sign-in" ? "sign-up" : "sign-in"),
            password: Redacted.make(""),
            error: null,
          }),
    UpdatedName: ($, { value }) => $.evolve({ name: value, error: null }),
    UpdatedEmail: ($, { value }) => $.evolve({ email: value, error: null }),
    UpdatedPassword: ($, { value }) => $.evolve({ password: value, error: null }),
    Submitted: ($) => {
      if ($.model.submitting) {
        return $.model;
      }
      const email = $.model.email.trim();
      const rawPassword = Redacted.value($.model.password);
      const name = $.model.name.trim();
      if (email === "" || rawPassword === "" || ($.model.mode === "sign-up" && name === "")) {
        return $.evolve({ error: t("auth.missingFields") });
      }
      if ($.model.mode === "sign-in") {
        return $.evolve({ submitting: true, error: null }).run(
          SignInCommand.make({ email, password: $.model.password }).pipe(
            Command.map((result) => LoginScreenMsg.Completed({ result })),
          ),
        );
      }
      return $.evolve({ submitting: true, error: null }).run(
        SignUpCommand.make({ name, email, password: $.model.password }).pipe(
          Command.map((result) => LoginScreenMsg.Completed({ result })),
        ),
      );
    },
    Completed: ($, { result }) => {
      if (result._tag === "Error") {
        return $.evolve({ submitting: false, error: result.message });
      }
      if (result.user === null) {
        // Verify that a real session cookie was established before entering a
        // workspace (guards two-factor or email-verification-required responses).
        return $.evolve({ password: Redacted.make(""), error: null }).run(
          VerifySessionCommand.make({ purgeUserId: null }).pipe(
            Command.map((outcome) => LoginScreenMsg.VerifiedAfterSubmit({ outcome })),
          ),
        );
      }
      return $.evolve({ submitting: false, password: Redacted.make(""), error: null }).send(
        AuthProvider,
        AuthMessage.SignedIn({
          user: result.user,
          workspaceSlug: DEFAULT_WORKSPACE,
          navigateToWorkspace: true,
        }),
      );
    },
    VerifiedAfterSubmit: ($, { outcome }) => {
      if (outcome._tag === "Authenticated") {
        return $.evolve({ submitting: false, error: null }).send(
          AuthProvider,
          AuthMessage.SignedIn({
            user: outcome.user,
            workspaceSlug: DEFAULT_WORKSPACE,
            navigateToWorkspace: true,
          }),
        );
      }
      return $.evolve({
        submitting: false,
        error: outcome._tag === "Offline" ? t("auth.networkError") : t("auth.verificationRequired"),
      });
    },
  },
  view: (h, model) => {
    const isSignUp = model.mode === "sign-up";
    const hasError = model.error !== null;
    const errorAttrs = {
      "aria-invalid": hasError ? ("true" as const) : undefined,
      "aria-describedby": hasError ? ERROR_ALERT_ID : undefined,
    };

    return h.main
      .id("main-content")
      .attrs({ tabindex: "-1" })
      .class("flex h-dvh w-full overflow-y-auto bg-chrome p-6 outline-none")
      .children(
        h.div
          .class(
            "m-auto w-full max-w-[360px] rounded-canvas border-[0.5px] border-hairline bg-canvas p-6 shadow-canvas",
          )
          .children(
            h.div
              .class("mb-5 flex flex-col gap-2")
              .children(
                PealMark(h, { class: "size-7" }),
                h.h1
                  .class("m-0 text-base font-medium text-ink-primary")
                  .children(isSignUp ? t("auth.signUpTitle") : t("auth.signInTitle")),
                h.p
                  .class("m-0 text-[13px] text-ink-tertiary")
                  .children(isSignUp ? t("auth.signUpDescription") : t("auth.signInDescription")),
              ),
            h.form
              .attrs({ novalidate: "" })
              .class("flex flex-col gap-3")
              .on("submit", LoginScreenMsg.Submitted(), { preventDefault: true })
              .children(
                isSignUp
                  ? h.label
                      .key("name-field")
                      .class("flex flex-col gap-1 text-xs text-ink-secondary")
                      .children(
                        t("auth.nameLabel"),
                        Input(h, {
                          element: h.input.attrs({
                            type: "text",
                            placeholder: t("auth.namePlaceholder"),
                            autocomplete: "name",
                            required: "",
                            "aria-required": "true",
                            autofocus: "",
                            ...errorAttrs,
                          }),
                          props: { value: model.name, disabled: model.submitting },
                          onUpdate: ({ value }) => LoginScreenMsg.UpdatedName({ value }),
                        }),
                      )
                  : undefined,
                h.label
                  .key("email-field")
                  .class("flex flex-col gap-1 text-xs text-ink-secondary")
                  .children(
                    t("auth.emailLabel"),
                    Input(h, {
                      element: h.input.attrs({
                        type: "email",
                        placeholder: t("auth.emailPlaceholder"),
                        autocomplete: "email",
                        required: "",
                        "aria-required": "true",
                        autofocus: isSignUp ? undefined : "",
                        ...errorAttrs,
                      }),
                      props: { value: model.email, disabled: model.submitting },
                      onUpdate: ({ value }) => LoginScreenMsg.UpdatedEmail({ value }),
                    }),
                  ),
                h.label
                  .key("password-field")
                  .class("flex flex-col gap-1 text-xs text-ink-secondary")
                  .children(
                    t("auth.passwordLabel"),
                    Input(h, {
                      element: h.input.attrs({
                        type: "password",
                        placeholder: isSignUp
                          ? t("auth.passwordSignUpPlaceholder")
                          : t("auth.passwordSignInPlaceholder"),
                        autocomplete: isSignUp ? "new-password" : "current-password",
                        required: "",
                        "aria-required": "true",
                        ...errorAttrs,
                      }),
                      props: {
                        value: Redacted.value(model.password),
                        disabled: model.submitting,
                      },
                      onUpdate: ({ value }) =>
                        LoginScreenMsg.UpdatedPassword({ value: Redacted.make(value) }),
                    }),
                  ),
                h.p
                  .key("auth-error")
                  .id(ERROR_ALERT_ID)
                  .attrs({ role: "alert", "aria-live": "assertive" })
                  .class(
                    cn(
                      "m-0 rounded-control bg-danger-soft text-xs text-danger-text",
                      hasError ? "px-2.5 py-2" : "sr-only",
                    ),
                  )
                  .children(model.error ?? undefined),
                Button(h, {
                  variant: "default",
                  size: "default",
                  loading: model.submitting,
                  props: { type: "submit" },
                  class: "mt-1 w-full",
                }).children(isSignUp ? t("auth.signUpButton") : t("auth.signInButton")),
              ),
            h.div.class("mt-4 text-center").children(
              h.button
                .attrs({
                  type: "button",
                  disabled: model.submitting ? "" : undefined,
                })
                .class(
                  "cursor-pointer rounded-control border-0 bg-transparent px-2 py-1.5 text-xs " +
                    "text-ink-tertiary hover:text-ink-primary disabled:pointer-events-none disabled:opacity-45",
                )
                .on("click", LoginScreenMsg.ToggledMode())
                .children(isSignUp ? t("auth.switchToSignIn") : t("auth.switchToSignUp")),
            ),
          ),
      );
  },
});
