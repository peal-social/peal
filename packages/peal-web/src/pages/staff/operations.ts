import { DateTime, Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { emptyAuditIllustration } from "peal-ui/effect/empty-illustrations";
import { uiAlert, uiBadge, uiButton, uiEmptyState, uiSkeleton } from "peal-ui/effect/primitives";
import { uiWidgetCard, uiWidgetMetric } from "peal-ui/effect/workspace/widget-card";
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
import {
  staffCardStatus,
  staffFieldRow,
  staffFilterField,
  staffHint,
  staffFigure,
  staffPage,
  staffRow,
  staffRows,
  staffTextField,
} from "#staff/layout.ts";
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

/**
 * The server's status (DESIGN.md, Staff console): a widget card whose title's
 * line ends with the status pill; the release (an identifier, Geist Mono) and
 * the counts (Geist Sans, `tabular-nums`), one per line, three across from a
 * `480px` card.
 */
export const staffHealthCard = <Msg>(
  h: Html.H<Msg>,
  health: {
    readonly crons: readonly unknown[];
    readonly ready: boolean;
    readonly reconnecting: { readonly total: number };
    readonly release: string | null;
  },
) =>
  uiWidgetCard(
    h,
    {
      menu: staffCardStatus(
        h,
        uiBadge(h, health.ready ? "Ready" : "Degraded", health.ready ? "default" : "destructive"),
      ),
      title: "Server status",
    },
    h.div.class("grid grid-cols-1 gap-4 widget-wide:grid-cols-3").children(
      staffFigure(h, { id: true, label: "Release", value: health.release ?? "dev" }),
      uiWidgetMetric(h, { label: "Crons", value: String(health.crons.length) }),
      uiWidgetMetric(h, {
        label: "Channels needing reconnect",
        value: String(health.reconnecting.total),
      }),
    ),
  );

/**
 * The publishing queue: a widget card whose title's line ends with the due
 * and overdue counts as pills; the overdue posts follow as rows, their IDs in
 * Geist Mono, the time in Geist Sans with `tabular-nums`.
 */
export const staffQueueCard = <Msg>(
  h: Html.H<Msg>,
  due: {
    readonly overdue: {
      readonly posts: readonly {
        readonly postId: string;
        readonly scheduledAt: DateTime.Utc;
        readonly workspaceId: string;
      }[];
      readonly total: number;
    };
    readonly soon: { readonly total: number };
  },
) =>
  uiWidgetCard(
    h,
    {
      menu: staffCardStatus(
        h,
        uiBadge(h, `Due soon: ${String(due.soon.total)}`, "secondary"),
        uiBadge(
          h,
          `Overdue: ${String(due.overdue.total)}`,
          due.overdue.total > 0 ? "destructive" : "default",
        ),
      ),
      title: "Publishing queue",
    },
    due.overdue.posts.length > 0 &&
      staffRows(
        h,
        { ariaLabel: `Overdue: ${String(due.overdue.total)}`, inCard: true },
        ...due.overdue.posts.map((post) =>
          staffRow(h, {
            key: post.postId,
            sub: post.workspaceId,
            subIsId: true,
            title: h.span.class("font-mono font-normal").children(post.postId),
            trailing: h.span
              .class("text-ui-xs text-ink-muted tabular-nums")
              .children(DateTime.formatIso(post.scheduledAt)),
          }),
        ),
      ),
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

    return staffPage(
      h,
      {
        viewBarEnd: uiButton(h, {
          onPress: StaffSystemMsg.ClickedRefresh(),
          size: "sm",
          variant: "ghost",
        }).children(tr.t("ChannelsPage.retry")),
      },
      Option.match(AsyncResult.value(h.queries.health), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.health)
            ? staffHttpErrorAlert(h, h.queries.health, {
                locale: h.props.locale,
                onRetry: StaffSystemMsg.ClickedRefresh(),
                tr,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (health) => staffHealthCard(h, health),
      }),
      AsyncResult.isFailure(h.queries.due) &&
        staffReadFailureAlert(h, h.queries.due, {
          locale: h.props.locale,
          onRetry: StaffSystemMsg.ClickedRefresh(),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.due), {
        onNone: () => (AsyncResult.isFailure(h.queries.due) ? null : uiSkeleton(h, "h-24 w-full")),
        onSome: (due) => staffQueueCard(h, due),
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

    return staffPage(
      h,
      {},
      staffHint(h, tr.t("Staff.audit.description")),
      staffFieldRow(
        h,
        2,
        staffFilterField(h, {
          id: "staff-audit-actor",
          label: "Staff user ID",
          onUpdate: (value) => StaffAuditMsg.ChangedStaffId({ value }),
          placeholder: "usr_...",
          value: model.staffId,
        }),
        staffFilterField(h, {
          id: "staff-audit-target",
          label: "Target ID",
          onUpdate: (value) => StaffAuditMsg.ChangedTargetId({ value }),
          placeholder: "ws_... / code",
          value: model.targetId,
        }),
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
                staffRows(
                  h,
                  { ariaLabel: tr.t("Staff.nav.audit") },
                  ...page.items.map((row) =>
                    staffRow(h, {
                      key: row.id,
                      sub: h.span
                        .class("flex min-w-0 flex-wrap gap-x-3")
                        .children(
                          h.span.class("font-mono").children(row.staffId),
                          h.span.children(DateTime.formatIso(row.occurredAt)),
                          row.reason !== null && h.span.children(row.reason),
                        ),
                      title: h.span.class("font-mono font-normal").children(row.action),
                      trailing: uiBadge(
                        h,
                        row.result,
                        row.result === "success" ? "default" : "destructive",
                      ),
                    }),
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

    return staffPage(
      h,
      {},
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.errorKey !== null &&
        staffActionErrorAlert(
          h,
          { errorKey: model.errorKey, tag: model.errorTag },
          { locale: h.props.locale, tr },
        ),
      uiWidgetCard(
        h,
        { title: "Workspace override" },
        h.form
          .on("submit", () => StaffRateLimitsMsg.Submitted(), { preventDefault: true })
          .class("flex flex-col gap-3")
          .children(
            staffFieldRow(
              h,
              3,
              staffTextField(h, {
                id: "staff-rate-workspace",
                label: "Workspace ID",
                onUpdate: (value) => StaffRateLimitsMsg.ChangedWorkspaceId({ value }),
                placeholder: "Workspace ID",
                required: true,
                value: model.workspaceId,
              }),
              staffTextField(h, {
                id: "staff-rate-limit",
                label: "Req / min (blank = default)",
                onUpdate: (value) => StaffRateLimitsMsg.ChangedLimit({ value }),
                placeholder: "Req / min (blank = default)",
                value: model.limitText,
              }),
              staffTextField(h, {
                id: "staff-rate-reason",
                label: "Reason",
                onUpdate: (value) => StaffRateLimitsMsg.ChangedReason({ value }),
                placeholder: "Reason",
                required: true,
                value: model.reason,
              }),
            ),
            h.div
              .class("flex flex-wrap items-center justify-between gap-2")
              .children(
                staffHint(h, tr.t("Staff.actionReason.hint")),
                uiButton(h, { disabled: model.submitting, size: "sm", type: "submit" }).children(
                  "Save override",
                ),
              ),
          ),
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
          h.div.class("flex flex-col gap-3").children(
            h.p
              .class("px-4 text-ui text-foreground tabular-nums")
              .children(
                `Default: ${String(data.perMinute)} req/min · Without payment method: ${String(data.withoutPaymentMethod)} req/min`,
              ),
            data.workspaces.length > 0 &&
              staffRows(
                h,
                { ariaLabel: tr.t("Staff.nav.rateLimits") },
                ...data.workspaces.map((override) =>
                  staffRow(h, {
                    key: override.workspaceId,
                    sub: override.reason,
                    title: h.span.class("font-mono font-normal").children(override.workspaceId),
                    trailing: uiBadge(
                      h,
                      override.perMinute === null ? "Default" : `${String(override.perMinute)}/min`,
                      "secondary",
                    ),
                  }),
                ),
              ),
          ),
      }),
    );
  },
});
