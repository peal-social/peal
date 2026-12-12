import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { AuthMutationResultSchema, SignInCommand, SignUpCommand } from "#auth/commands";
import { t } from "#lib/i18n";
import { PealMark } from "#lib/icons";
import { AppRoute, DEFAULT_WORKSPACE } from "#routes";
import { Button } from "#ui/button";
import { Input } from "#ui/input";

const AuthModeSchema = Schema.Literals(["sign-in", "sign-up"]);

const LoginScreenModel = Schema.Struct({
  mode: AuthModeSchema,
  name: Schema.String,
  email: Schema.String,
  password: Schema.String,
  submitting: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
});

const LoginScreenMsg = UiSchema.TaggedEnum({
  ToggledMode: {},
  UpdatedName: { value: Schema.String },
  UpdatedEmail: { value: Schema.String },
  UpdatedPassword: { value: Schema.String },
  Submitted: {},
  Completed: { result: AuthMutationResultSchema },
});

/**
 * Calm centered sign-in & sign-up screen speaking directly to Better Auth
 * (`/api/auth/sign-in/email` and `/api/auth/sign-up/email`).
 */
export const LoginScreen = Html.component({
  name: "LoginScreen",
  model: LoginScreenModel,
  message: LoginScreenMsg,
}).make({
  init: () => ({
    mode: "sign-in",
    name: "",
    email: "",
    password: "",
    submitting: false,
    error: null,
  }),
  update: {
    ToggledMode: ($) =>
      $.evolve({
        mode: (m) => (m === "sign-in" ? "sign-up" : "sign-in"),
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
      const password = $.model.password;
      const name = $.model.name.trim();
      if (email === "" || password === "" || ($.model.mode === "sign-up" && name === "")) {
        return $.evolve({ error: t("auth.missingFields") });
      }
      if ($.model.mode === "sign-in") {
        return $.evolve({ submitting: true, error: null }).run(
          SignInCommand.make({ email, password }).pipe(
            Command.map((result) => LoginScreenMsg.Completed({ result })),
          ),
        );
      }
      return $.evolve({ submitting: true, error: null }).run(
        SignUpCommand.make({ name, email, password }).pipe(
          Command.map((result) => LoginScreenMsg.Completed({ result })),
        ),
      );
    },
    Completed: ($, { result }) => {
      if (result._tag === "Error") {
        return $.evolve({ submitting: false, error: result.message });
      }
      const nextStep = $.evolve({ submitting: false, error: null }).run(
        Router.push(
          AppRoute,
          AppRoute.WorkspacePosts({ params: { workspace: DEFAULT_WORKSPACE }, search: {} }),
        ).pipe(Command.asNoop),
      );
      return result.user === null
        ? nextStep.send(AuthProvider, AuthMessage.RefreshRequested())
        : nextStep.send(
            AuthProvider,
            AuthMessage.SignedIn({ user: result.user, workspaceSlug: DEFAULT_WORKSPACE }),
          );
    },
  },
  view: (h, model) => {
    const isSignUp = model.mode === "sign-up";

    return h.main
      .id("main-content")
      .attrs({ tabindex: "-1" })
      .class("flex h-dvh w-full items-center justify-center bg-chrome p-6 outline-none")
      .children(
        h.div
          .class(
            "w-full max-w-[360px] rounded-canvas border-[0.5px] border-hairline bg-canvas p-6 shadow-canvas",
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
              .class("flex flex-col gap-3")
              .on("submit", LoginScreenMsg.Submitted(), { preventDefault: true })
              .children(
                isSignUp
                  ? h.label.class("flex flex-col gap-1 text-xs text-ink-secondary").children(
                      t("auth.nameLabel"),
                      Input(h, {
                        element: h.input.attrs({
                          type: "text",
                          placeholder: t("auth.namePlaceholder"),
                          autocomplete: "name",
                        }),
                        props: { value: model.name },
                        onUpdate: ({ value }) => LoginScreenMsg.UpdatedName({ value }),
                      }),
                    )
                  : undefined,
                h.label.class("flex flex-col gap-1 text-xs text-ink-secondary").children(
                  t("auth.emailLabel"),
                  Input(h, {
                    element: h.input.attrs({
                      type: "email",
                      placeholder: t("auth.emailPlaceholder"),
                      autocomplete: "email",
                    }),
                    props: { value: model.email },
                    onUpdate: ({ value }) => LoginScreenMsg.UpdatedEmail({ value }),
                  }),
                ),
                h.label.class("flex flex-col gap-1 text-xs text-ink-secondary").children(
                  t("auth.passwordLabel"),
                  Input(h, {
                    element: h.input.attrs({
                      type: "password",
                      placeholder: t("auth.passwordPlaceholder"),
                      autocomplete: isSignUp ? "new-password" : "current-password",
                    }),
                    props: { value: model.password },
                    onUpdate: ({ value }) => LoginScreenMsg.UpdatedPassword({ value }),
                  }),
                ),
                model.error === null
                  ? undefined
                  : h.p
                      .attrs({ role: "alert" })
                      .class(
                        "m-0 rounded-control bg-danger-soft px-2.5 py-2 text-xs text-danger-text",
                      )
                      .children(model.error),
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
                .attrs({ type: "button" })
                .class(
                  "cursor-pointer border-0 bg-transparent text-xs text-ink-tertiary " +
                    "hover:text-ink-primary",
                )
                .on("click", LoginScreenMsg.ToggledMode())
                .children(isSignUp ? t("auth.switchToSignIn") : t("auth.switchToSignUp")),
            ),
          ),
      );
  },
});
