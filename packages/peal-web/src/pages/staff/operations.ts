import { DateTime, Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { emptyAuditIllustration } from "peal-ui/effect/empty-illustrations";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiInput,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { AuditLogsStaffUI, PublishingStaffUI } from "#api/domain-ui.ts";
import { StaffHealthQuery, StaffRateLimitsQuery } from "#api/staff-queries.ts";
import { browserStaff, staffPut } from "#api/staff.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { StaffLocaleSchema as LocaleSchema, staffInfiniteFooter } from "#pages/staff/shell.ts";
import {
  classifyStaffFailure,
  staffActionErrorAlert,
  StaffErrorKeySchema,
  staffHttpErrorAlert,
  staffReadFailureAlert,
} from "#staff/errors.ts";
import { queryOf } from "#staff/paging.ts";

// ---------------------------------------------------------------------------
// 1. System Health & Publishing Due (/admin)
// ---------------------------------------------------------------------------

const StaffSystemMsg = UiSchema.TaggedEnum({
  ClickedRefresh: {},
});

const refreshSystemCmd = Command.make("StaffSystem/Refresh", {}, () =>
  Effect.all([StaffHealthQuery.invalidate({}), PublishingStaffUI.Due.invalidate({ input: {} })], {
    concurrency: 1,
  }).pipe(Effect.asVoid),
);

export const StaffSystemPage = Html.component({
  message: StaffSystemMsg,
  model: Schema.Struct({}),
  name: "StaffSystemPage",
  props: Schema.Struct({
    locale: LocaleSchema,
  }),
  queries: {
    due: {
      args: () => ({ input: {} }),
      query: PublishingStaffUI.Due,
    },
    health: {
      args: () => ({}),
      query: StaffHealthQuery,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedRefresh: ($) => $.run(refreshSystemCmd.make().pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      h.div.class("flex justify-end").children(
        uiButton(h, {
          onPress: StaffSystemMsg.ClickedRefresh(),
          size: "sm",
          variant: "outline",
        }).children(tr.t("ChannelsPage.retry")),
      ),
      Option.match(AsyncResult.value(h.queries.health), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.health)
            ? staffHttpErrorAlert(h, h.queries.health, {
                locale: h.props.locale,
                onRetry: StaffSystemMsg.ClickedRefresh(),
                tr,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (health) =>
          uiCard(h).children(
            h.div
              .class("flex flex-wrap items-center justify-between gap-2")
              .children(
                h.span.class("text-sm font-medium text-foreground").children("Server status"),
                uiBadge(
                  h,
                  health.ready ? "Ready" : "Degraded",
                  health.ready ? "default" : "destructive",
                ),
              ),
            h.dl
              .class("mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-3")
              .children(
                h.div.children(
                  h.dt.class("text-muted-foreground").children("Release"),
                  h.dd.class("font-mono text-foreground").children(health.release ?? "dev"),
                ),
                h.div.children(
                  h.dt.class("text-muted-foreground").children("Crons"),
                  h.dd.class("font-mono text-foreground").children(String(health.crons.length)),
                ),
                h.div.children(
                  h.dt.class("text-muted-foreground").children("Channels needing reconnect"),
                  h.dd
                    .class("font-mono text-foreground")
                    .children(String(health.reconnecting.total)),
                ),
              ),
          ),
      }),
      AsyncResult.isFailure(h.queries.due) &&
        staffReadFailureAlert(h, h.queries.due, {
          locale: h.props.locale,
          onRetry: StaffSystemMsg.ClickedRefresh(),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.due), {
        onNone: () => (AsyncResult.isFailure(h.queries.due) ? null : uiSkeleton(h, "h-24 w-full")),
        onSome: (due) =>
          uiCard(h).children(
            h.div
              .class("flex flex-wrap items-center justify-between gap-2")
              .children(
                h.span.class("text-sm font-medium text-foreground").children("Publishing queue"),
                h.div
                  .class("flex items-center gap-2")
                  .children(
                    uiBadge(h, `Due soon: ${String(due.soon.total)}`, "secondary"),
                    uiBadge(
                      h,
                      `Overdue: ${String(due.overdue.total)}`,
                      due.overdue.total > 0 ? "destructive" : "default",
                    ),
                  ),
              ),
            due.overdue.posts.length > 0 &&
              uiListFrame(
                h,
                ...due.overdue.posts.map((post) =>
                  h.div
                    .key(post.postId)
                    .class("flex items-center justify-between px-4 py-2 text-xs")
                    .children(
                      h.span.class("font-mono text-foreground").children(post.postId),
                      h.span.class("font-mono text-muted-foreground").children(post.workspaceId),
                      h.span
                        .class("font-mono text-muted-foreground")
                        .children(DateTime.formatIso(post.scheduledAt)),
                    ),
                ),
              ),
          ),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// 2. Staff Audit Log (/admin/audit) — Paged via $.loadMore + #staff/paging.ts
// ---------------------------------------------------------------------------

const StaffAuditMsg = UiSchema.TaggedEnum({
  ChangedStaffId: { value: Schema.String },
  ChangedTargetId: { value: Schema.String },
  ClickedLoadMore: {},
  ClickedRetry: {},
});

const auditFilterInput = (staffId: string, targetId: string) => {
  const input: { staffId?: string; targetId?: string } = {};
  const actor = queryOf(staffId);
  const target = queryOf(targetId);

  if (actor !== undefined) {
    input.staffId = actor;
  }

  if (target !== undefined) {
    input.targetId = target;
  }

  return input;
};

const retryStaffAuditCmd = Command.make(
  "StaffAudit/Retry",
  {
    args: Schema.Struct({
      staffId: Schema.String,
      targetId: Schema.String,
    }),
  },
  ({ staffId, targetId }) =>
    AuditLogsStaffUI.StaffEntries.invalidate({ input: auditFilterInput(staffId, targetId) }),
);

export const StaffAuditPage = Html.component({
  message: StaffAuditMsg,
  model: Schema.Struct({
    staffId: Schema.String,
    targetId: Schema.String,
  }),
  name: "StaffAuditPage",
  props: Schema.Struct({
    initialStaffId: Schema.optionalKey(Schema.String),
    initialTargetId: Schema.optionalKey(Schema.String),
    locale: LocaleSchema,
  }),
  queries: {
    entries: {
      args: ({ model }) => ({ input: auditFilterInput(model.staffId, model.targetId) }),
      query: AuditLogsStaffUI.StaffEntries,
    },
  },
}).make({
  init: ($) => ({
    staffId: queryOf($.props.initialStaffId) ?? "",
    targetId: queryOf($.props.initialTargetId) ?? "",
  }),
  update: {
    ChangedStaffId: ($, { value }) => $.evolve({ staffId: value }),
    ChangedTargetId: ($, { value }) => $.evolve({ targetId: value }),
    ClickedLoadMore: ($) => $.loadMore("entries"),
    ClickedRetry: ($) =>
      $.run(
        retryStaffAuditCmd
          .make({ staffId: $.model.staffId, targetId: $.model.targetId })
          .pipe(Command.asNoop),
      ),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      h.p.class("text-xs text-muted-foreground").children(tr.t("Staff.audit.description")),
      uiCard(h).children(
        h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-2").children(
          h.div.class("flex flex-col gap-1").children(
            h.label.attr("for", "staff-audit-actor").class(labelClasses).children("Staff user ID"),
            uiInput(h, {
              id: "staff-audit-actor",
              onUpdate: (value) => StaffAuditMsg.ChangedStaffId({ value }),
              placeholder: "usr_...",
              type: "text",
              value: model.staffId,
            }),
          ),
          h.div.class("flex flex-col gap-1").children(
            h.label.attr("for", "staff-audit-target").class(labelClasses).children("Target ID"),
            uiInput(h, {
              id: "staff-audit-target",
              onUpdate: (value) => StaffAuditMsg.ChangedTargetId({ value }),
              placeholder: "ws_... / code",
              type: "text",
              value: model.targetId,
            }),
          ),
        ),
      ),
      AsyncResult.isFailure(h.queries.entries) &&
        staffReadFailureAlert(h, h.queries.entries, {
          locale: h.props.locale,
          onRetry: StaffAuditMsg.ClickedRetry(),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.entries), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.entries) ? null : uiSkeleton(h, "h-24 w-full"),
        onSome: (page) =>
          page.items.length === 0
            ? uiEmptyState(h, {
                illustration: emptyAuditIllustration(h),
                title: tr.t("Staff.audit.empty"),
              })
            : h.div.class("flex flex-col gap-3").children(
                uiListFrame(
                  h,
                  ...page.items.map((row) =>
                    h.div
                      .key(row.id)
                      .class("flex flex-col gap-1 px-4 py-3 text-sm")
                      .children(
                        h.div
                          .class("flex flex-wrap items-center justify-between gap-2")
                          .children(
                            h.span.class("font-mono text-xs text-foreground").children(row.action),
                            uiBadge(
                              h,
                              row.result,
                              row.result === "success" ? "default" : "destructive",
                            ),
                          ),
                        h.div
                          .class("flex flex-wrap gap-3 text-xs text-muted-foreground")
                          .children(
                            h.span.class("font-mono").children(row.staffId),
                            h.span.class("font-mono").children(DateTime.formatIso(row.occurredAt)),
                            row.reason !== null && h.span.children(row.reason),
                          ),
                      ),
                  ),
                ),
                staffInfiniteFooter(h, {
                  kept: {
                    staffId: queryOf(model.staffId),
                    targetId: queryOf(model.targetId),
                  },
                  lastCursor: page.pages.at(-1)?.cursor,
                  locale: h.props.locale,
                  more: page.more,
                  olderLabel: tr.t("Staff.audit.older"),
                  onLoadMore: StaffAuditMsg.ClickedLoadMore(),
                  pathname: "/admin/audit",
                  tr,
                  waiting: h.queries.entries.waiting,
                }),
              ),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// 9. Staff Rate Limits (/admin/rate-limits)
// ---------------------------------------------------------------------------

const RateLimitSavedSchema = Schema.Struct({
  requestsPerMinute: Schema.NullOr(Schema.Int),
  workspaceId: Schema.String,
});

const StaffRateLimitsMsg = UiSchema.TaggedEnum({
  ChangedLimit: { value: Schema.String },
  ChangedReason: { value: Schema.String },
  ChangedWorkspaceId: { value: Schema.String },
  ClickedRetry: {},
  Saved: {},
  SaveFailed: { errorKey: StaffErrorKeySchema, errorTag: Schema.NullOr(Schema.String) },
  Submitted: {},
});

const retryRateLimitsCmd = Command.make("StaffRateLimits/Retry", {}, () =>
  StaffRateLimitsQuery.invalidate({}),
);

const saveWorkspaceRateLimitCmd = Command.make(
  "StaffRateLimits/Save",
  {
    args: Schema.Struct({
      reason: Schema.String,
      requestsPerMinute: Schema.NullOr(Schema.Int),
      workspaceId: Schema.String,
    }),
  },
  ({ reason, requestsPerMinute, workspaceId }) =>
    staffPut(browserStaff(), {
      body: { reason, requestsPerMinute },
      path: `rate-limits/${encodeURIComponent(workspaceId)}`,
      success: RateLimitSavedSchema,
    }).pipe(
      Effect.tap(() => StaffRateLimitsQuery.invalidate({})),
      Effect.match({
        onFailure: (failure) => {
          const { key, tag } = classifyStaffFailure(failure);

          return StaffRateLimitsMsg.SaveFailed({ errorKey: key, errorTag: tag });
        },
        onSuccess: () => StaffRateLimitsMsg.Saved(),
      }),
    ),
);

export const StaffRateLimitsPage = Html.component({
  message: StaffRateLimitsMsg,
  model: Schema.Struct({
    errorKey: Schema.NullOr(StaffErrorKeySchema),
    errorTag: Schema.NullOr(Schema.String),
    limitText: Schema.String,
    reason: Schema.String,
    submitting: Schema.Boolean,
    validationError: Schema.NullOr(Schema.String),
    workspaceId: Schema.String,
  }),
  name: "StaffRateLimitsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
  }),
  queries: {
    limits: {
      args: () => ({}),
      query: StaffRateLimitsQuery,
    },
  },
}).make({
  init: () => ({
    errorKey: null,
    errorTag: null,
    limitText: "",
    reason: "",
    submitting: false,
    validationError: null,
    workspaceId: "",
  }),
  update: {
    ChangedLimit: ($, { value }) =>
      $.evolve({ errorKey: null, errorTag: null, limitText: value, validationError: null }),
    ChangedReason: ($, { value }) =>
      $.evolve({ errorKey: null, errorTag: null, reason: value, validationError: null }),
    ChangedWorkspaceId: ($, { value }) =>
      $.evolve({ errorKey: null, errorTag: null, validationError: null, workspaceId: value }),
    ClickedRetry: ($) => $.run(retryRateLimitsCmd.make().pipe(Command.asNoop)),
    Saved: ($) =>
      $.evolve({
        errorKey: null,
        errorTag: null,
        limitText: "",
        reason: "",
        submitting: false,
        validationError: null,
        workspaceId: "",
      }).run(
        ShowToastCommand.make({
          id: "staff-rate-limit-saved",
          title: "Workspace rate limit updated.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
    SaveFailed: ($, { errorKey, errorTag }) =>
      $.evolve({ errorKey, errorTag, submitting: false, validationError: null }),
    Submitted: ($) => {
      const ws = queryOf($.model.workspaceId);
      const reason = $.model.reason.trim();
      const trimmedLimit = $.model.limitText.trim();
      const parsed = trimmedLimit === "" ? null : Number.parseInt(trimmedLimit, 10);

      if (
        ws === undefined ||
        reason === "" ||
        (parsed !== null && (!Number.isInteger(parsed) || parsed < 1))
      ) {
        return $.evolve({
          validationError:
            "Enter workspace ID, reason, and a positive integer (or leave blank to reset).",
        });
      }

      return $.evolve({
        errorKey: null,
        errorTag: null,
        submitting: true,
        validationError: null,
      }).run(
        saveWorkspaceRateLimitCmd.make({ reason, requestsPerMinute: parsed, workspaceId: ws }),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.errorKey !== null &&
        staffActionErrorAlert(
          h,
          { errorKey: model.errorKey, tag: model.errorTag },
          { locale: h.props.locale, tr },
        ),
      uiCard(h).children(
        h.h2.class("mb-3 text-sm font-medium text-foreground").children("Workspace override"),
        h.form
          .on("submit", () => StaffRateLimitsMsg.Submitted(), { preventDefault: true })
          .class("grid grid-cols-1 gap-2 sm:grid-cols-4")
          .children(
            uiInput(h, {
              onUpdate: (value) => StaffRateLimitsMsg.ChangedWorkspaceId({ value }),
              placeholder: "Workspace ID",
              required: true,
              type: "text",
              value: model.workspaceId,
            }),
            uiInput(h, {
              onUpdate: (value) => StaffRateLimitsMsg.ChangedLimit({ value }),
              placeholder: "Req / min (blank = default)",
              type: "text",
              value: model.limitText,
            }),
            uiInput(h, {
              onUpdate: (value) => StaffRateLimitsMsg.ChangedReason({ value }),
              placeholder: "Reason",
              required: true,
              type: "text",
              value: model.reason,
            }),
            uiButton(h, { disabled: model.submitting, size: "sm", type: "submit" }).children(
              "Save override",
            ),
          ),
        h.p.class("mt-2 text-xs text-muted-foreground").children(tr.t("Staff.actionReason.hint")),
      ),
      Option.match(AsyncResult.value(h.queries.limits), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.limits)
            ? staffHttpErrorAlert(h, h.queries.limits, {
                locale: h.props.locale,
                onRetry: StaffRateLimitsMsg.ClickedRetry(),
                tr,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (data) =>
          h.div.class("flex flex-col gap-4").children(
            uiCard(h).children(
              h.p
                .class("text-sm text-foreground")
                .children(
                  `Default: ${String(data.perMinute)} req/min · Without payment method: ${String(data.withoutPaymentMethod)} req/min`,
                ),
            ),
            data.workspaces.length > 0 &&
              uiListFrame(
                h,
                ...data.workspaces.map((override) =>
                  h.div
                    .key(override.workspaceId)
                    .class("flex items-center justify-between px-4 py-2 text-xs")
                    .children(
                      h.span.class("font-mono text-foreground").children(override.workspaceId),
                      h.span.class("text-muted-foreground").children(override.reason),
                      uiBadge(
                        h,
                        override.perMinute === null
                          ? "Default"
                          : `${String(override.perMinute)}/min`,
                        "secondary",
                      ),
                    ),
                ),
              ),
          ),
      }),
    );
  },
});
