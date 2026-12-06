import { DateTime, Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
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
import { readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { StaffLocaleSchema as LocaleSchema } from "#pages/staff/shell.ts";

// ---------------------------------------------------------------------------
// 1. System Health & Publishing Due (/admin)
// ---------------------------------------------------------------------------

const StaffSystemMsg = UiSchema.TaggedEnum({
  ClickedRefresh: {},
});

const refreshSystemCmd = Command.make("StaffSystem/Refresh", {}, () =>
  Effect.all([
    StaffHealthQuery.invalidate({}),
    PublishingStaffUI.Due.invalidate({ input: {} }),
  ]).pipe(Effect.asVoid),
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
            ? uiAlert(h, {
                description: "Could not read /api/staff/health.",
                variant: "destructive",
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
        readFailureAlert(h, readFailureOf(h.queries.due), {
          fallbackKey: "Refusals.unknown",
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
// 2. Staff Audit Log (/admin/audit) — Paged via $.loadMore
// ---------------------------------------------------------------------------

const StaffAuditMsg = UiSchema.TaggedEnum({
  ChangedStaffId: { value: Schema.String },
  ChangedTargetId: { value: Schema.String },
  ClickedLoadMore: {},
  ClickedRetry: {},
});

const retryStaffAuditCmd = Command.make(
  "StaffAudit/Retry",
  {
    args: Schema.Struct({
      staffId: Schema.String,
      targetId: Schema.String,
    }),
  },
  ({ staffId, targetId }) => {
    const input: { staffId?: string; targetId?: string } = {};

    if (staffId.trim() !== "") {
      input.staffId = staffId.trim();
    }

    if (targetId.trim() !== "") {
      input.targetId = targetId.trim();
    }

    return AuditLogsStaffUI.StaffEntries.invalidate({ input });
  },
);

export const StaffAuditPage = Html.component({
  message: StaffAuditMsg,
  model: Schema.Struct({
    staffId: Schema.String,
    targetId: Schema.String,
  }),
  name: "StaffAuditPage",
  props: Schema.Struct({
    locale: LocaleSchema,
  }),
  queries: {
    entries: {
      args: ({ model }) => {
        const input: { staffId?: string; targetId?: string } = {};

        if (model.staffId.trim() !== "") {
          input.staffId = model.staffId.trim();
        }

        if (model.targetId.trim() !== "") {
          input.targetId = model.targetId.trim();
        }

        return { input };
      },
      query: AuditLogsStaffUI.StaffEntries,
    },
  },
}).make({
  init: () => ({ staffId: "", targetId: "" }),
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
        readFailureAlert(h, readFailureOf(h.queries.entries), {
          fallbackKey: "Refusals.unknown",
          locale: h.props.locale,
          onRetry: StaffAuditMsg.ClickedRetry(),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.entries), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.entries) ? null : uiSkeleton(h, "h-24 w-full"),
        onSome: (page) =>
          page.items.length === 0
            ? uiEmptyState(h, { title: "No staff audit entries" })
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
                page.more._tag === "Available" &&
                  h.div.class("flex justify-center").children(
                    uiButton(h, {
                      disabled: h.queries.entries.waiting,
                      onPress: StaffAuditMsg.ClickedLoadMore(),
                      size: "sm",
                      variant: "outline",
                    }).children(tr.t("Posts.List.loadMore")),
                  ),
              ),
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// 9. Staff Rate Limits (/admin/rate-limits)
// ---------------------------------------------------------------------------

const StaffRateLimitsMsg = UiSchema.TaggedEnum({
  ChangedLimit: { value: Schema.String },
  ChangedReason: { value: Schema.String },
  ChangedWorkspaceId: { value: Schema.String },
  Saved: {},
  SaveFailed: { message: Schema.String },
  Submitted: {},
});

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
    Effect.gen(function* putLimit() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.put(
        `/api/staff/rate-limits/${encodeURIComponent(workspaceId)}`,
      ).pipe(HttpClientRequest.bodyJsonUnsafe({ reason, requestsPerMinute }));
      const res = yield* client.execute(req);

      if (res.status < 200 || res.status >= 300) {
        return StaffRateLimitsMsg.SaveFailed({
          message: `Saving rate limit answered ${String(res.status)}.`,
        });
      }

      yield* StaffRateLimitsQuery.invalidate({});

      return StaffRateLimitsMsg.Saved();
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() =>
        StaffRateLimitsMsg.SaveFailed({ message: "Could not save workspace rate limit." }),
      ),
    ),
);

export const StaffRateLimitsPage = Html.component({
  message: StaffRateLimitsMsg,
  model: Schema.Struct({
    error: Schema.NullOr(Schema.String),
    limitText: Schema.String,
    reason: Schema.String,
    submitting: Schema.Boolean,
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
  init: () => ({ error: null, limitText: "", reason: "", submitting: false, workspaceId: "" }),
  update: {
    ChangedLimit: ($, { value }) => $.evolve({ error: null, limitText: value }),
    ChangedReason: ($, { value }) => $.evolve({ error: null, reason: value }),
    ChangedWorkspaceId: ($, { value }) => $.evolve({ error: null, workspaceId: value }),
    Saved: ($) =>
      $.evolve({ error: null, limitText: "", reason: "", submitting: false, workspaceId: "" }).run(
        ShowToastCommand.make({
          id: "staff-rate-limit-saved",
          title: "Workspace rate limit updated.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
    SaveFailed: ($, { message }) => $.evolve({ error: message, submitting: false }),
    Submitted: ($) => {
      const ws = $.model.workspaceId.trim();
      const reason = $.model.reason.trim();
      const trimmedLimit = $.model.limitText.trim();
      const parsed = trimmedLimit === "" ? null : Number.parseInt(trimmedLimit, 10);

      if (
        ws === "" ||
        reason === "" ||
        (parsed !== null && (!Number.isInteger(parsed) || parsed < 1))
      ) {
        return $.evolve({
          error: "Enter workspace ID, reason, and a positive integer (or leave blank to reset).",
        });
      }

      return $.evolve({ error: null, submitting: true }).run(
        saveWorkspaceRateLimitCmd.make({ reason, requestsPerMinute: parsed, workspaceId: ws }),
      );
    },
  },
  view: (h, model) =>
    h.div.class("flex flex-col gap-4").children(
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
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
      ),
      Option.match(AsyncResult.value(h.queries.limits), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.limits)
            ? uiAlert(h, { description: "Could not load rate limits.", variant: "destructive" })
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
    ),
});
