import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { Command, Router, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { AlertCircle, CheckCircle2 } from "lucide";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "peal-domain-social-accounts/Platform";
import { AuthMessage, AuthProvider } from "#auth/AuthProvider";
import { readSessionHint } from "#auth/session";
import { t } from "#lib/i18n";
import { icon, PealMark } from "#lib/icons";
import { formatHandle, normalizeCallbackPlatform, platformMeta } from "#lib/platforms";
import { AppRoute, DEFAULT_WORKSPACE, sectionRoute } from "#routes";
import { renderChooseAccountsList } from "#screens/connect-choose";
import {
  ChooseConnectAccountsCommand,
  CompleteOAuthCallbackCommand,
  CompleteOAuthCallbackResultSchema,
  ConnectChoiceOptionSchema,
  ConnectEndResultSchema,
  ConnectedAccountSummarySchema,
} from "#sync/connect";
import { Button } from "#ui/button";

const ConnectCallbackProps = Schema.Struct({
  platform: Schema.String,
  state: Schema.optionalKey(Schema.String),
  code: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
  iss: Schema.optionalKey(Schema.String),
});

const CallbackPhaseSchema = Schema.Union([
  Schema.TaggedStruct("Completing", { platform: Platform }),
  Schema.TaggedStruct("Choose", {
    platform: Platform,
    workspaceId: WorkspaceId,
    selection: Schema.Redacted(Schema.String),
    options: Schema.Array(ConnectChoiceOptionSchema),
    pickedIds: Schema.Array(Schema.String),
    submitting: Schema.Boolean,
    error: Schema.NullOr(Schema.String),
  }),
  Schema.TaggedStruct("Connected", {
    platform: Platform,
    accounts: Schema.Array(ConnectedAccountSummarySchema),
  }),
  Schema.TaggedStruct("Error", {
    message: Schema.String,
    unauthorized: Schema.Boolean,
  }),
]);

const ConnectCallbackModel = Schema.Struct({
  workspaceSlug: Schema.String,
  phase: CallbackPhaseSchema,
});

const ConnectCallbackMsg = UiSchema.TaggedEnum({
  CallbackSettled: { result: CompleteOAuthCallbackResultSchema },
  ToggledOption: { platformAccountId: Schema.String },
  SubmittedChoice: {},
  ChoiceSettled: { result: ConnectEndResultSchema },
  ReturnedToChannels: {},
  WentToLogin: {},
});

/**
 * Handles the platform OAuth return route (`/connect/:platform/callback`),
 * posting `{ state, code?, error?, iss? }` once with the tab's pending
 * `peal-workspace` header, rendering a multi-account picker when `Choose` is
 * returned, and replacing back to the workspace's Channels screen.
 */
export const ConnectCallbackScreen = Html.component({
  name: "ConnectCallbackScreen",
  restore: false,
  props: ConnectCallbackProps,
  model: ConnectCallbackModel,
  message: ConnectCallbackMsg,
  reads: {
    auth: { provider: AuthProvider, optional: true },
  },
}).make({
  init: ($) => {
    const workspaceSlug = readSessionHint()?.lastWorkspaceSlug ?? DEFAULT_WORKSPACE;
    const platform = normalizeCallbackPlatform($.props.platform);
    if (platform === null) {
      return {
        workspaceSlug,
        phase: {
          _tag: "Error" as const,
          message: t("connect.callback.invalidPlatform"),
          unauthorized: false,
        },
      };
    }
    const state = ($.props.state ?? "").trim();
    if (state === "") {
      return {
        workspaceSlug,
        phase: {
          _tag: "Error" as const,
          message: t("connect.callback.missingState"),
          unauthorized: false,
        },
      };
    }
    return $.set({
      workspaceSlug,
      phase: { _tag: "Completing" as const, platform },
    }).run(
      CompleteOAuthCallbackCommand.make({
        platform,
        state: Redacted.make(state),
        code: $.props.code === undefined ? null : Redacted.make($.props.code),
        error: $.props.error ?? null,
        iss: $.props.iss ?? null,
      }).pipe(Command.map((result) => ConnectCallbackMsg.CallbackSettled({ result }))),
    );
  },
  update: {
    CallbackSettled: ($, { result }) => {
      const currentPlatform = $.model.phase._tag === "Completing" ? $.model.phase.platform : null;
      if (currentPlatform === null) {
        return $.model;
      }
      const nextSlug = result.workspaceSlug ?? $.model.workspaceSlug;
      if (result._tag === "Connected") {
        return $.evolve({
          workspaceSlug: nextSlug,
          phase: {
            _tag: "Connected" as const,
            platform: currentPlatform,
            accounts: [...result.accounts],
          },
        });
      }
      if (result._tag === "Choose") {
        return $.evolve({
          workspaceSlug: nextSlug,
          phase: {
            _tag: "Choose" as const,
            platform: currentPlatform,
            workspaceId: result.workspaceId,
            selection: result.selection,
            options: [...result.options],
            pickedIds: result.options.map((opt) => opt.platformAccountId),
            submitting: false,
            error: null,
          },
        });
      }
      const unauthorized = result.denial === "Unauthorized";
      const next = $.evolve({
        workspaceSlug: nextSlug,
        phase: {
          _tag: "Error" as const,
          message: result.message,
          unauthorized,
        },
      });
      return unauthorized && $.reads.auth !== undefined
        ? next.send(AuthProvider, AuthMessage.SignOutRequested())
        : next;
    },
    ToggledOption: ($, { platformAccountId }) => {
      if ($.model.phase._tag !== "Choose" || $.model.phase.submitting) {
        return $.model;
      }
      const exists = $.model.phase.pickedIds.includes(platformAccountId);
      const pickedIds = exists
        ? $.model.phase.pickedIds.filter((id) => id !== platformAccountId)
        : [...$.model.phase.pickedIds, platformAccountId];
      return $.evolve({
        phase: { ...$.model.phase, pickedIds, error: null },
      });
    },
    SubmittedChoice: ($) => {
      if ($.model.phase._tag !== "Choose" || $.model.phase.submitting) {
        return $.model;
      }
      if ($.model.phase.pickedIds.length === 0) {
        return $.evolve({
          phase: { ...$.model.phase, error: t("connect.dialog.chooseMissing") },
        });
      }
      const { platform, workspaceId, selection, pickedIds } = $.model.phase;
      return $.evolve({
        phase: { ...$.model.phase, submitting: true, error: null },
      }).run(
        ChooseConnectAccountsCommand.make({
          workspaceId,
          platform,
          selection,
          picked: [...pickedIds],
        }).pipe(Command.map((result) => ConnectCallbackMsg.ChoiceSettled({ result }))),
      );
    },
    ChoiceSettled: ($, { result }) => {
      if ($.model.phase._tag !== "Choose") {
        return $.model;
      }
      const { platform } = $.model.phase;
      if (result._tag === "Connected") {
        return $.evolve({
          phase: {
            _tag: "Connected" as const,
            platform,
            accounts: [...result.accounts],
          },
        });
      }
      if (result._tag === "Error") {
        const unauthorized = result.denial === "Unauthorized";
        if (unauthorized) {
          const next = $.evolve({
            phase: {
              _tag: "Error" as const,
              message: result.message,
              unauthorized: true,
            },
          });
          return $.reads.auth !== undefined
            ? next.send(AuthProvider, AuthMessage.SignOutRequested())
            : next;
        }
        return $.evolve({
          phase: {
            ...$.model.phase,
            submitting: false,
            error: result.message,
          },
        });
      }
      return $.evolve({
        phase: {
          ...$.model.phase,
          submitting: false,
          error: t("connect.error.failed"),
        },
      });
    },
    ReturnedToChannels: ($) =>
      $.run(
        Router.replace(AppRoute, sectionRoute($.model.workspaceSlug, "channels")).pipe(
          Command.asNoop,
        ),
      ),
    WentToLogin: ($) => $.run(Router.replace(AppRoute, AppRoute.Login({})).pipe(Command.asNoop)),
  },
  view: (h, model) => {
    const { phase } = model;

    return h.main
      .id("main-content")
      .attrs({ tabindex: "-1" })
      .class("flex h-dvh w-full overflow-y-auto bg-chrome px-4 py-8 text-ink-primary outline-none")
      .children(
        h.div
          .class(
            "m-auto w-full max-w-[420px] rounded-canvas border-[0.5px] border-hairline " +
              "bg-canvas p-6 shadow-canvas",
          )
          .children(
            PealMark(h, { class: "mb-3 size-7" }),
            phase._tag === "Completing"
              ? h.div.attrs({ role: "status", "aria-live": "polite" }).children(
                  h.h1
                    .class("m-0 text-base font-medium tracking-[-0.01em] text-ink-primary")
                    .children(t("route.callbackTitle")),
                  h.p.class("mt-1.5 text-[13px] leading-normal text-ink-tertiary").children(
                    t("connect.callback.completing", {
                      platform: platformMeta[phase.platform].label,
                    }),
                  ),
                )
              : phase._tag === "Connected"
                ? h.div.class("flex flex-col gap-3").children(
                    h.div
                      .class("flex items-center gap-2 text-success-text")
                      .children(
                        icon(h, CheckCircle2, { class: "size-4 shrink-0" }),
                        h.h1
                          .class("m-0 text-base font-medium tracking-[-0.01em] text-ink-primary")
                          .children(t("connect.callback.connectedTitle")),
                      ),
                    h.p.class("m-0 text-[13px] leading-normal text-ink-tertiary").children(
                      phase.accounts.length === 1
                        ? t("connect.callback.connectedSingular")
                        : t("connect.callback.connectedPlural", {
                            count: phase.accounts.length,
                          }),
                    ),
                    phase.accounts.length > 0
                      ? h.ul
                          .class(
                            "m-0 flex list-none flex-col gap-1.5 rounded-control bg-surface-subtle p-2.5",
                          )
                          .children(
                            ...phase.accounts.map((acc) => {
                              const handleText = formatHandle(acc.handle);
                              const primaryLabel = acc.displayName ?? handleText;
                              const showSecondaryHandle =
                                acc.displayName !== null &&
                                handleText !== "" &&
                                handleText !== acc.displayName;
                              return h.li
                                .key(acc.socialAccountId)
                                .class("flex items-center justify-between gap-2 text-xs")
                                .children(
                                  h.span
                                    .class("min-w-0 truncate font-medium text-ink-primary")
                                    .children(primaryLabel),
                                  showSecondaryHandle
                                    ? h.span
                                        .class("min-w-0 max-w-[50%] truncate text-ink-tertiary")
                                        .children(handleText)
                                    : undefined,
                                );
                            }),
                          )
                      : undefined,
                    h.div.class("mt-1 flex items-center gap-2").children(
                      Button(h, {
                        variant: "default",
                        size: "sm",
                        onPress: ConnectCallbackMsg.ReturnedToChannels(),
                      }).children(t("connect.callback.backToChannels")),
                    ),
                  )
                : phase._tag === "Choose"
                  ? h.form
                      .attrs({ novalidate: "" })
                      .class("flex flex-col gap-3")
                      .on("submit", ConnectCallbackMsg.SubmittedChoice(), { preventDefault: true })
                      .children(
                        h.div.children(
                          h.h1
                            .class("m-0 text-base font-medium tracking-[-0.01em] text-ink-primary")
                            .children(t("connect.dialog.chooseHeading")),
                          h.p
                            .class("mt-1 text-[13px] leading-normal text-ink-tertiary")
                            .children(t("connect.dialog.chooseDescription")),
                        ),
                        renderChooseAccountsList(h, {
                          options: phase.options,
                          pickedIds: phase.pickedIds,
                          disabled: phase.submitting,
                          errorId: phase.error !== null ? "connect-callback-error" : undefined,
                          maxHeightClass: "max-h-[40dvh]",
                          onToggle: (platformAccountId) =>
                            ConnectCallbackMsg.ToggledOption({ platformAccountId }),
                        }),
                        h.div
                          .attrs({ "aria-live": "assertive", "aria-atomic": "true" })
                          .class(phase.error === null ? "sr-only" : undefined)
                          .children(
                            phase.error === null
                              ? undefined
                              : h.div
                                  .id("connect-callback-error")
                                  .attrs({ role: "alert" })
                                  .class(
                                    "rounded-control bg-danger-soft px-3 py-2 text-xs break-words text-danger-text",
                                  )
                                  .children(phase.error),
                          ),
                        h.div.class("mt-1 flex items-center justify-end gap-2").children(
                          Button(h, {
                            variant: "secondary",
                            size: "sm",
                            props: { disabled: phase.submitting },
                            onPress: ConnectCallbackMsg.ReturnedToChannels(),
                          }).children(t("common.cancel")),
                          Button(h, {
                            variant: "default",
                            size: "sm",
                            loading: phase.submitting,
                            props: { type: "submit" },
                          }).children(t("connect.dialog.chooseConfirm")),
                        ),
                      )
                  : h.div.class("flex flex-col gap-3").children(
                      h.div
                        .class("flex items-center gap-2 text-danger-text")
                        .children(
                          icon(h, AlertCircle, { class: "size-4 shrink-0" }),
                          h.h1
                            .class("m-0 text-base font-medium tracking-[-0.01em] text-ink-primary")
                            .children(t("connect.callback.failedTitle")),
                        ),
                      h.div
                        .attrs({ role: "alert" })
                        .class(
                          "rounded-control bg-danger-soft px-3 py-2 text-xs break-words text-danger-text",
                        )
                        .children(phase.message),
                      h.div.class("mt-1 flex flex-wrap items-center gap-2").children(
                        phase.unauthorized
                          ? Button(h, {
                              variant: "default",
                              size: "sm",
                              onPress: ConnectCallbackMsg.WentToLogin(),
                            }).children(t("connect.callback.signInAgain"))
                          : Button(h, {
                              variant: "secondary",
                              size: "sm",
                              onPress: ConnectCallbackMsg.ReturnedToChannels(),
                            }).children(t("connect.callback.backToChannels")),
                      ),
                    ),
          ),
      );
  },
});
