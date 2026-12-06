import { DateTime, Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Shield } from "lucide";
import { PartnerName } from "peal-domain-access/Partner/Details";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { ContractRequestId } from "peal-domain-billing/Contract/ContractRequest.id";
import { RequestId } from "peal-domain-legal/Request/Request.id";
import { Cover, Covers, Subject } from "peal-domain-legal/Request/Scope";
import { retention } from "peal-domain-legal/Retention";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ShortCode } from "peal-domain-short-links/Link/Link.id";
import { icon } from "peal-ui/effect/icon";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiInput,
  uiListFrame,
  uiNativeSelect,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { uiSidebarItem, uiSidebarSection } from "peal-ui/effect/workspace/sidebar";
import {
  AccessStaffUI,
  AuditLogsStaffUI,
  BillingStaffUI,
  LegalStaffUI,
  PublishingStaffUI,
  ShortLinksStaffUI,
  WebhooksStaffUI,
} from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { StaffHealthQuery, StaffRateLimitsQuery, StaffUsersQuery } from "#api/staff-queries.ts";
import { commandFailureAlert, readFailureAlert, readFailureOf } from "#api/ui-errors.ts";
import type { SessionUser } from "#app-context.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { plainFrame } from "#pages/shell.ts";
import { localizePath } from "#routes.ts";
import { legalCovers, legalRequestOf, subjectKinds } from "#staff/legal-request.ts";
import { shortLinkCodeOf } from "#staff/short-link-code.ts";

const LocaleSchema = Schema.Literals(["en", "fr"]);

const decodeStaffReason = Schema.decodeUnknownOption(StaffReason);
const decodePartnerName = Schema.decodeUnknownOption(PartnerName);
const decodeSlug = Schema.decodeUnknownOption(Slug);
const decodeShortCode = Schema.decodeUnknownOption(ShortCode);
const decodeContractRequestId = Schema.decodeUnknownOption(ContractRequestId);
const decodeNonEmpty = Schema.decodeUnknownOption(Schema.NonEmptyString);
const decodeLegalInput = Schema.decodeUnknownOption(
  Schema.toCodecJson(
    Schema.Struct({
      authority: Schema.NonEmptyString,
      covers: Covers,
      legalBasis: Schema.NonEmptyString,
      reference: Schema.NonEmptyString,
      since: Schema.optionalKey(Schema.DateTimeUtc),
      subject: Subject,
      until: Schema.optionalKey(Schema.DateTimeUtc),
    }),
  ),
);

const staffNav: readonly (readonly [string, string])[] = [
  ["/admin", "Staff.nav.system"],
  ["/admin/workspaces", "Staff.nav.workspaces"],
  ["/admin/users", "Staff.nav.users"],
  ["/admin/short-links", "Staff.nav.shortLinks"],
  ["/admin/billing-accounts", "Staff.nav.billingAccounts"],
  ["/admin/contract-requests", "Staff.nav.contractRequests"],
  ["/admin/audit", "Staff.nav.audit"],
  ["/admin/rate-limits", "Staff.nav.rateLimits"],
  ["/admin/legal", "Staff.nav.legal"],
];

const isStaffUser = (user: SessionUser | null): user is SessionUser =>
  user !== null && (user.role?.split(",").some((r) => r.trim() === "admin") ?? false);

const staffShell = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly locale: "en" | "fr";
    readonly pathname: string;
    readonly title: string;
    readonly user: SessionUser;
  },
  ...children: readonly View.Child<Msg, R>[]
) => {
  const tr = createTranslator(options.locale);

  return h.div
    .attr("data-slot", "staff-shell")
    .class("flex h-dvh flex-col overflow-hidden bg-canvas text-foreground")
    .children(
      h.div.class("flex min-h-0 flex-1 overflow-hidden p-2").children(
        h.aside
          .attrs({
            "aria-label": tr.t("Staff.nav.label"),
            "data-slot": "workspace-rail",
          })
          .class("flex w-58 shrink-0 flex-col justify-between gap-3 overflow-y-auto pr-2")
          .children(
            h.div.class("flex flex-col gap-2").children(
              h.div
                .class("flex h-9 items-center gap-2 px-2 text-sm font-semibold text-foreground")
                .children(icon(h, Shield, "size-4 text-brand"), tr.t("Staff.title")),
              h.nav.attr("aria-label", tr.t("Staff.nav.label")).children(
                uiSidebarSection(h, {
                  children: staffNav.map(([href, key]) =>
                    uiSidebarItem(h, {
                      active: options.pathname === href,
                      href: localizePath(href, options.locale),
                      label: tr.t(key),
                    }),
                  ),
                  title: tr.t("Staff.nav.label"),
                }),
              ),
            ),
            h.p
              .class(
                "truncate border-t border-hairline-tertiary px-2 pt-2 text-xs text-ink-tertiary",
              )
              .children(tr.t("Staff.signedInAs", { email: options.user.email })),
          ),
        h.div
          .attr("data-slot", "workspace-panel")
          .class(
            "surface-highlight flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card",
          )
          .children(
            h.header
              .attr("data-slot", "workspace-header")
              .class(
                "flex h-11 shrink-0 items-center justify-between gap-3 border-b border-hairline-tertiary px-4",
              )
              .children(
                h.h1
                  .class("truncate text-sm font-semibold tracking-tight text-foreground")
                  .children(options.title),
              ),
            h.main
              .attr("data-slot", "workspace-main")
              .class("relative min-h-0 flex-1 overflow-y-auto p-6")
              .children(h.div.class("mx-auto flex max-w-4xl flex-col gap-4").children(...children)),
          ),
      ),
    );
};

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
// 3. Staff Legal Requests (/admin/legal) — Paged via $.loadMore + L1222-4 Notice
// ---------------------------------------------------------------------------

const StaffLegalMsg = UiSchema.TaggedEnum({
  AllocatedRequestId: { requestId: Schema.String },
  AnswerFailed: { error: LegalStaffUI.AnswerRequest.error },
  AnswerSucceeded: {},
  ChangedAuthority: { value: Schema.String },
  ChangedIdentifier: { value: Schema.String },
  ChangedKind: { kind: Schema.Literals(subjectKinds) },
  ChangedLegalBasis: { value: Schema.String },
  ChangedReference: { value: Schema.String },
  ChangedSince: { value: Schema.String },
  ChangedUntil: { value: Schema.String },
  ClickedLoadMore: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRetryRead: {},
  Submitted: {},
  ToggledCover: { cover: Cover },
});

const retryLegalReadCmd = Command.make("StaffLegal/RetryRead", {}, () =>
  Effect.all([
    LegalStaffUI.Requests.invalidate({ input: {} }),
    LegalStaffUI.Standing.invalidate({ input: {} }),
  ]).pipe(Effect.asVoid),
);

export const StaffLegalPage = Html.component({
  message: StaffLegalMsg,
  model: Schema.Struct({
    authority: Schema.String,
    covers: Schema.Array(Cover),
    failure: Schema.NullOr(LegalStaffUI.AnswerRequest.error),
    identifier: Schema.String,
    kind: Schema.Literals(subjectKinds),
    legalBasis: Schema.String,
    pendingRequestId: Schema.NullOr(Schema.String),
    reference: Schema.String,
    since: Schema.String,
    submitting: Schema.Boolean,
    until: Schema.String,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "StaffLegalPage",
  props: Schema.Struct({
    locale: LocaleSchema,
  }),
  queries: {
    requests: {
      args: () => ({ input: {} }),
      query: LegalStaffUI.Requests,
    },
    standing: {
      args: () => ({ input: {} }),
      query: LegalStaffUI.Standing,
    },
  },
}).make({
  init: () => ({
    authority: "",
    covers: ["identity"],
    failure: null,
    identifier: "",
    kind: "email" as const,
    legalBasis: "",
    pendingRequestId: null,
    reference: "",
    since: "",
    submitting: false,
    until: "",
    validationError: null,
  }),
  update: {
    AllocatedRequestId: ($, { requestId }) => {
      const built = legalRequestOf({
        authority: $.model.authority,
        covers: $.model.covers,
        identifier: $.model.identifier,
        kind: $.model.kind,
        legalBasis: $.model.legalBasis,
        reference: $.model.reference,
        since: $.model.since,
        until: $.model.until,
      }).pipe(Option.flatMap(decodeLegalInput));

      if (Option.isNone(built)) {
        return $.evolve({
          pendingRequestId: null,
          submitting: false,
          validationError:
            "Fill in authority, reference, legal basis, subject, and at least one scope.",
        });
      }

      return $.evolve({ pendingRequestId: requestId, submitting: true }).run(
        LegalStaffUI.AnswerRequest.make({
          input: {
            ...built.value,
            requestId: RequestId.make(requestId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffLegalMsg.AnswerFailed({ error }),
            onSuccess: () => StaffLegalMsg.AnswerSucceeded(),
          }),
        ),
      );
    },
    AnswerFailed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    AnswerSucceeded: ($) =>
      $.evolve({
        authority: "",
        failure: null,
        identifier: "",
        legalBasis: "",
        pendingRequestId: null,
        reference: "",
        since: "",
        submitting: false,
        until: "",
        validationError: null,
      }).run(
        ShowToastCommand.make({
          id: "staff-legal-answered",
          title: "Legal request recorded.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
    ChangedAuthority: ($, { value }) => $.evolve({ authority: value, validationError: null }),
    ChangedIdentifier: ($, { value }) => $.evolve({ identifier: value, validationError: null }),
    ChangedKind: ($, { kind }) => $.evolve({ kind, validationError: null }),
    ChangedLegalBasis: ($, { value }) => $.evolve({ legalBasis: value, validationError: null }),
    ChangedReference: ($, { value }) => $.evolve({ reference: value, validationError: null }),
    ChangedSince: ($, { value }) => $.evolve({ since: value, validationError: null }),
    ChangedUntil: ($, { value }) => $.evolve({ until: value, validationError: null }),
    ClickedLoadMore: ($) => $.loadMore("requests"),
    ClickedRetryCommand: ($, { commandId }) => {
      const requestId = $.model.pendingRequestId;
      const built = legalRequestOf({
        authority: $.model.authority,
        covers: $.model.covers,
        identifier: $.model.identifier,
        kind: $.model.kind,
        legalBasis: $.model.legalBasis,
        reference: $.model.reference,
        since: $.model.since,
        until: $.model.until,
      }).pipe(Option.flatMap(decodeLegalInput));

      if (requestId === null || Option.isNone(built)) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        LegalStaffUI.AnswerRequest.make({
          commandId,
          input: {
            ...built.value,
            requestId: RequestId.make(requestId),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffLegalMsg.AnswerFailed({ error }),
            onSuccess: () => StaffLegalMsg.AnswerSucceeded(),
          }),
        ),
      );
    },
    ClickedRetryRead: ($) => $.run(retryLegalReadCmd.make().pipe(Command.asNoop)),
    Submitted: ($) => {
      if ($.model.submitting) {
        return $.model;
      }

      const built = legalRequestOf({
        authority: $.model.authority,
        covers: $.model.covers,
        identifier: $.model.identifier,
        kind: $.model.kind,
        legalBasis: $.model.legalBasis,
        reference: $.model.reference,
        since: $.model.since,
        until: $.model.until,
      });

      if (Option.isNone(built)) {
        return $.evolve({
          validationError:
            "Fill in authority, reference, legal basis, subject, and at least one scope.",
        });
      }

      return $.evolve({ failure: null, submitting: true, validationError: null }).run(
        AllocateIdCommand.make({ prefix: "req_" }).pipe(
          Command.map((requestId) => StaffLegalMsg.AllocatedRequestId({ requestId })),
        ),
      );
    },
    ToggledCover: ($, { cover }) =>
      $.evolve({
        covers: $.model.covers.includes(cover)
          ? $.model.covers.filter((c) => c !== cover)
          : [...$.model.covers, cover],
        validationError: null,
      }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const isOfficer = h.queries.standing.pipe(AsyncResult.value, Option.isSome);

    return h.div.class("flex flex-col gap-4").children(
      // Mandatory employee monitoring notice (Code du travail art. L1222-4).
      uiAlert(h, {
        description: tr.t("Staff.legal.recorded", { years: retention.requests.years }),
        title: tr.t("Staff.legal.recordedTitle"),
      }),
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => StaffLegalMsg.ClickedRetryCommand({ commandId }),
          tr,
        }),
      isOfficer &&
        uiCard(h).children(
          h.h2
            .class("mb-3 text-sm font-medium text-foreground")
            .children("Record authority request"),
          h.form
            .on("submit", () => StaffLegalMsg.Submitted(), { preventDefault: true })
            .class("flex flex-col gap-3")
            .children(
              h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-3").children(
                h.div.class("flex flex-col gap-1").children(
                  h.label.attr("for", "legal-authority").class(labelClasses).children("Authority"),
                  uiInput(h, {
                    id: "legal-authority",
                    onUpdate: (value) => StaffLegalMsg.ChangedAuthority({ value }),
                    required: true,
                    type: "text",
                    value: model.authority,
                  }),
                ),
                h.div.class("flex flex-col gap-1").children(
                  h.label.attr("for", "legal-reference").class(labelClasses).children("Reference"),
                  uiInput(h, {
                    id: "legal-reference",
                    onUpdate: (value) => StaffLegalMsg.ChangedReference({ value }),
                    required: true,
                    type: "text",
                    value: model.reference,
                  }),
                ),
                h.div.class("flex flex-col gap-1").children(
                  h.label.attr("for", "legal-basis").class(labelClasses).children("Legal basis"),
                  uiInput(h, {
                    id: "legal-basis",
                    onUpdate: (value) => StaffLegalMsg.ChangedLegalBasis({ value }),
                    required: true,
                    type: "text",
                    value: model.legalBasis,
                  }),
                ),
              ),
              h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-2").children(
                h.div.class("flex flex-col gap-1").children(
                  h.label.attr("for", "legal-kind").class(labelClasses).children("Subject kind"),
                  uiNativeSelect(h, {
                    id: "legal-kind",
                    onChange: (value) =>
                      StaffLegalMsg.ChangedKind({
                        kind:
                          value === "userId"
                            ? "userId"
                            : value === "workspaceId"
                              ? "workspaceId"
                              : "email",
                      }),
                    options: [
                      { label: "Email", value: "email" },
                      { label: "User ID", value: "userId" },
                      { label: "Workspace ID", value: "workspaceId" },
                    ],
                    value: model.kind,
                  }),
                ),
                h.div.class("flex flex-col gap-1").children(
                  h.label.attr("for", "legal-subject").class(labelClasses).children("Identifier"),
                  uiInput(h, {
                    id: "legal-subject",
                    onUpdate: (value) => StaffLegalMsg.ChangedIdentifier({ value }),
                    required: true,
                    type: "text",
                    value: model.identifier,
                  }),
                ),
              ),
              h.div.class("flex flex-wrap gap-2").children(
                ...legalCovers.map((cover) =>
                  uiButton(h, {
                    onPress: StaffLegalMsg.ToggledCover({ cover }),
                    size: "xs",
                    variant: model.covers.includes(cover) ? "secondary" : "outline",
                  }).children(cover),
                ),
              ),
              h.div
                .class("flex justify-end")
                .children(
                  uiButton(h, { disabled: model.submitting, size: "sm", type: "submit" }).children(
                    "Record & answer request",
                  ),
                ),
            ),
        ),
      AsyncResult.isFailure(h.queries.requests) &&
        readFailureAlert(h, readFailureOf(h.queries.requests), {
          fallbackKey: "Refusals.unknown",
          locale: h.props.locale,
          onRetry: StaffLegalMsg.ClickedRetryRead(),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.requests), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.requests) ? null : uiSkeleton(h, "h-24 w-full"),
        onSome: (page) =>
          page.items.length === 0
            ? uiEmptyState(h, { title: "No recorded legal requests" })
            : h.div.class("flex flex-col gap-3").children(
                uiListFrame(
                  h,
                  ...page.items.map((row) =>
                    h.div
                      .key(row.requestId)
                      .class("flex flex-col gap-1 px-4 py-3 text-sm")
                      .children(
                        h.div
                          .class("flex flex-wrap items-center justify-between gap-2")
                          .children(
                            h.span
                              .class("font-medium text-foreground")
                              .children(`${row.authority} · ${row.reference}`),
                            uiBadge(h, row.covers.join(", "), "secondary"),
                          ),
                        h.div
                          .class("flex flex-wrap gap-3 text-xs text-muted-foreground")
                          .children(
                            h.span.class("font-mono").children(row.requestId),
                            h.span.class("font-mono").children(row.staffId),
                            h.span.class("font-mono").children(DateTime.formatIso(row.answeredAt)),
                          ),
                      ),
                  ),
                ),
                page.more._tag === "Available" &&
                  h.div.class("flex justify-center").children(
                    uiButton(h, {
                      disabled: h.queries.requests.waiting,
                      onPress: StaffLegalMsg.ClickedLoadMore(),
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
// 4. Staff Workspaces & Webhook Deliveries (/admin/workspaces) — Paged via $.loadMore
// ---------------------------------------------------------------------------

const StaffWorkspaceWebhooksMsg = UiSchema.TaggedEnum({
  ClickedLoadMore: {},
  ClickedRetry: {},
});

const retryStaffWebhooksCmd = Command.make(
  "StaffWorkspaces/RetryWebhooks",
  { args: Schema.Struct({ workspaceId: Schema.String }) },
  ({ workspaceId }) => {
    const id = WorkspaceId.make(workspaceId);

    return Effect.all([
      WebhooksStaffUI.Oversight.invalidate({ key: id }),
      WebhooksStaffUI.Deliveries.invalidate({ input: { workspaceId: id } }),
    ]).pipe(Effect.asVoid);
  },
);

const StaffWorkspaceWebhooksPanel = Html.component({
  message: StaffWorkspaceWebhooksMsg,
  model: Schema.Struct({}),
  name: "StaffWorkspaceWebhooksPanel",
  props: Schema.Struct({
    locale: LocaleSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    deliveries: {
      args: ({ props }) => ({ input: { workspaceId: WorkspaceId.make(props.workspaceId) } }),
      query: WebhooksStaffUI.Deliveries,
    },
    endpoints: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: WebhooksStaffUI.Oversight,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ClickedLoadMore: ($) => $.loadMore("deliveries"),
    ClickedRetry: ($) =>
      $.run(retryStaffWebhooksCmd.make({ workspaceId: $.props.workspaceId }).pipe(Command.asNoop)),
  },
  view: (h) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      uiCard(h).children(
        h.h2.class("mb-2 text-sm font-medium text-foreground").children("Webhook endpoints"),
        Option.match(AsyncResult.value(h.queries.endpoints), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.endpoints)
              ? readFailureAlert(h, readFailureOf(h.queries.endpoints), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  onRetry: StaffWorkspaceWebhooksMsg.ClickedRetry(),
                  tr,
                })
              : uiSkeleton(h, "h-12 w-full"),
          onSome: (snap) => {
            const list = Object.values(
              Option.match(snap.state, {
                onNone: () => ({}),
                onSome: (s) => s.endpoints,
              }),
            );

            return list.length === 0
              ? uiEmptyState(h, { title: "No webhook endpoints" })
              : uiListFrame(
                  h,
                  ...list.map((ep) =>
                    h.div
                      .key(ep.endpointId)
                      .class("flex items-center justify-between px-4 py-2 text-xs")
                      .children(
                        h.span.class("font-mono text-foreground").children(ep.host),
                        uiBadge(h, ep.status._tag, "secondary"),
                      ),
                  ),
                );
          },
        }),
      ),
      uiCard(h).children(
        h.h2.class("mb-2 text-sm font-medium text-foreground").children("Webhook deliveries"),
        AsyncResult.isFailure(h.queries.deliveries) &&
          readFailureAlert(h, readFailureOf(h.queries.deliveries), {
            fallbackKey: "Refusals.unknown",
            locale: h.props.locale,
            onRetry: StaffWorkspaceWebhooksMsg.ClickedRetry(),
            tr,
          }),
        Option.match(AsyncResult.value(h.queries.deliveries), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.deliveries) ? null : uiSkeleton(h, "h-16 w-full"),
          onSome: (page) =>
            page.items.length === 0
              ? uiEmptyState(h, { title: "No webhook deliveries" })
              : h.div.class("flex flex-col gap-3").children(
                  uiListFrame(
                    h,
                    ...page.items.map((row) =>
                      h.div
                        .key(row.deliveryId)
                        .class("flex items-center justify-between px-4 py-2 text-xs")
                        .children(
                          h.span.class("font-mono text-foreground").children(row.deliveryId),
                          h.span.class("font-mono text-muted-foreground").children(row.type),
                          uiBadge(h, row.status, "secondary"),
                        ),
                    ),
                  ),
                  page.more._tag === "Available" &&
                    h.div.class("flex justify-center").children(
                      uiButton(h, {
                        disabled: h.queries.deliveries.waiting,
                        onPress: StaffWorkspaceWebhooksMsg.ClickedLoadMore(),
                        size: "sm",
                        variant: "outline",
                      }).children(tr.t("Posts.List.loadMore")),
                    ),
                ),
        }),
      ),
    );
  },
});

const StaffWorkspacesMsg = UiSchema.TaggedEnum({
  ChangedLookup: { value: Schema.String },
  ChangedPartnerName: { value: Schema.String },
  ClickedRetryGrant: { commandId: Schema.String },
  GrantFailed: { error: AccessStaffUI.GrantPartner.error },
  GrantSucceeded: {},
  SubmittedGrant: {},
  SubmittedLookup: {},
});

const StaffWorkspaceDetail = Html.component({
  message: StaffWorkspacesMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(AccessStaffUI.GrantPartner.error),
    granting: Schema.Boolean,
    partnerName: Schema.String,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "StaffWorkspaceDetail",
  props: Schema.Struct({
    locale: LocaleSchema,
    lookup: Schema.String,
  }),
  queries: {
    oversight: {
      args: ({ props }) => {
        const trimmed = props.lookup.trim();
        const slug = decodeSlug(trimmed);

        return trimmed.startsWith("ws_") || Option.isNone(slug)
          ? { input: { workspaceId: WorkspaceId.make(trimmed) } }
          : { input: { slug: slug.value } };
      },
      query: AccessStaffUI.Oversight,
    },
  },
}).make({
  init: () => ({ failure: null, granting: false, partnerName: "", validationError: null }),
  update: {
    ChangedLookup: ($) => $.model,
    ChangedPartnerName: ($, { value }) => $.evolve({ partnerName: value, validationError: null }),
    ClickedRetryGrant: ($, { commandId }) => {
      const ws = Option.match(AsyncResult.value($.queries.oversight), {
        onNone: () => null,
        onSome: (o) => o.workspaceId,
      });
      const name = decodePartnerName($.model.partnerName);

      if (ws === null || Option.isNone(name)) {
        return $.model;
      }

      return $.evolve({ failure: null, granting: true }).run(
        AccessStaffUI.GrantPartner.make({
          commandId,
          input: { name: name.value, workspaceId: ws },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffWorkspacesMsg.GrantFailed({ error }),
            onSuccess: () => StaffWorkspacesMsg.GrantSucceeded(),
          }),
        ),
      );
    },
    GrantFailed: ($, { error }) => $.evolve({ failure: error, granting: false }),
    GrantSucceeded: ($) =>
      $.evolve({ failure: null, granting: false, partnerName: "" }).run(
        ShowToastCommand.make({
          id: "staff-partner-granted",
          title: "Partner account opened.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
    SubmittedGrant: ($) => {
      const ws = Option.match(AsyncResult.value($.queries.oversight), {
        onNone: () => null,
        onSome: (o) => o.workspaceId,
      });
      const name = decodePartnerName($.model.partnerName);

      if (ws === null || Option.isNone(name)) {
        return $.evolve({ validationError: "Enter a valid partner display name." });
      }

      return $.evolve({ failure: null, granting: true, validationError: null }).run(
        AccessStaffUI.GrantPartner.make({
          input: { name: name.value, workspaceId: ws },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffWorkspacesMsg.GrantFailed({ error }),
            onSuccess: () => StaffWorkspacesMsg.GrantSucceeded(),
          }),
        ),
      );
    },
    SubmittedLookup: ($) => $.model,
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => StaffWorkspacesMsg.ClickedRetryGrant({ commandId }),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.oversight), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.oversight)
            ? readFailureAlert(h, readFailureOf(h.queries.oversight), {
                fallbackKey: "Refusals.unknown",
                locale: h.props.locale,
                tr,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (ws) =>
          ws._tag === "Deleted"
            ? uiAlert(h, { description: `Workspace ${ws.workspaceId} was deleted.` })
            : h.div.class("flex flex-col gap-4").children(
                uiCard(h).children(
                  h.div
                    .class("flex flex-wrap items-center justify-between gap-2")
                    .children(
                      h.span.class("font-medium text-foreground").children(ws.name),
                      uiBadge(h, ws.slug, "secondary"),
                    ),
                  h.p
                    .class("mt-1 font-mono text-xs text-muted-foreground")
                    .children(
                      `${ws.workspaceId} · ${String(Object.keys(ws.members).length)} members · 2FA ${ws.twoStepRequired ? "required" : "optional"}`,
                    ),
                  h.form
                    .on("submit", () => StaffWorkspacesMsg.SubmittedGrant(), {
                      preventDefault: true,
                    })
                    .class("mt-4 flex flex-wrap items-end gap-2")
                    .children(
                      h.div.class("flex min-w-48 flex-1 flex-col gap-1").children(
                        h.label
                          .attr("for", "staff-partner-name")
                          .class(labelClasses)
                          .children("Grant partner account"),
                        uiInput(h, {
                          id: "staff-partner-name",
                          onUpdate: (value) => StaffWorkspacesMsg.ChangedPartnerName({ value }),
                          placeholder: "Partner display name",
                          type: "text",
                          value: model.partnerName,
                        }),
                      ),
                      uiButton(h, {
                        disabled: model.granting,
                        size: "sm",
                        type: "submit",
                      }).children("Grant partner"),
                    ),
                ),
                StaffWorkspaceWebhooksPanel(h, {
                  key: `staff-wh-${ws.workspaceId}`,
                  props: { locale: h.props.locale, workspaceId: ws.workspaceId },
                }),
              ),
      }),
    );
  },
});

export const StaffWorkspacesPage = Html.component({
  message: StaffWorkspacesMsg,
  model: Schema.Struct({
    activeLookup: Schema.NullOr(Schema.String),
    draftLookup: Schema.String,
  }),
  name: "StaffWorkspacesPage",
  props: Schema.Struct({
    initialWorkspaceId: Schema.NullOr(Schema.String),
    locale: LocaleSchema,
  }),
}).make({
  init: ($) => ({
    activeLookup: $.props.initialWorkspaceId,
    draftLookup: $.props.initialWorkspaceId ?? "",
  }),
  update: {
    ChangedLookup: ($, { value }) => $.evolve({ draftLookup: value }),
    ChangedPartnerName: ($) => $.model,
    ClickedRetryGrant: ($) => $.model,
    GrantFailed: ($) => $.model,
    GrantSucceeded: ($) => $.model,
    SubmittedGrant: ($) => $.model,
    SubmittedLookup: ($) => {
      const next = $.model.draftLookup.trim();

      return next === "" ? $.model : $.evolve({ activeLookup: next });
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      uiCard(h).children(
        h.form
          .on("submit", () => StaffWorkspacesMsg.SubmittedLookup(), { preventDefault: true })
          .class("flex flex-wrap items-end gap-2")
          .children(
            h.div.class("flex min-w-52 flex-1 flex-col gap-1").children(
              h.label
                .attr("for", "staff-ws-lookup")
                .class(labelClasses)
                .children("Workspace ID or slug"),
              uiInput(h, {
                id: "staff-ws-lookup",
                onUpdate: (value) => StaffWorkspacesMsg.ChangedLookup({ value }),
                placeholder: "ws_... or northstar-studio",
                type: "text",
                value: model.draftLookup,
              }),
            ),
            uiButton(h, { size: "sm", type: "submit" }).children(tr.t("Staff.search.submit")),
          ),
      ),
      model.activeLookup !== null &&
        StaffWorkspaceDetail(h, {
          key: `staff-ws-detail-${model.activeLookup}`,
          props: { locale: h.props.locale, lookup: model.activeLookup },
        }),
    );
  },
});

// ---------------------------------------------------------------------------
// 5. Staff Short Links (/admin/short-links)
// ---------------------------------------------------------------------------

const StaffShortLinkMsg = UiSchema.TaggedEnum({
  ActionFailed: {
    error: Schema.Union([ShortLinksStaffUI.DisableLink.error, ShortLinksStaffUI.EnableLink.error]),
  },
  ActionSucceeded: {},
  ChangedCode: { value: Schema.String },
  ChangedReason: { value: Schema.String },
  ClickedDisable: {},
  ClickedEnable: {},
  ClickedRetryCommand: { commandId: Schema.String },
  SubmittedLookup: {},
});

const StaffShortLinkDetail = Html.component({
  message: StaffShortLinkMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(
      Schema.Union([ShortLinksStaffUI.DisableLink.error, ShortLinksStaffUI.EnableLink.error]),
    ),
    lastAction: Schema.NullOr(Schema.Literals(["disable", "enable"])),
    reason: Schema.String,
    submitting: Schema.Boolean,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "StaffShortLinkDetail",
  props: Schema.Struct({
    code: ShortCode,
    locale: LocaleSchema,
  }),
  queries: {
    oversight: {
      args: ({ props }) => ({ key: props.code }),
      query: ShortLinksStaffUI.Oversight,
    },
  },
}).make({
  init: () => ({
    failure: null,
    lastAction: null,
    reason: "",
    submitting: false,
    validationError: null,
  }),
  update: {
    ActionFailed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    ActionSucceeded: ($) =>
      $.evolve({ failure: null, reason: "", submitting: false, validationError: null }).run(
        ShowToastCommand.make({
          id: "staff-short-link-updated",
          title: "Short link updated.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
    ChangedCode: ($) => $.model,
    ChangedReason: ($, { value }) => $.evolve({ reason: value, validationError: null }),
    ClickedDisable: ($) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason)) {
        return $.evolve({ validationError: "Provide a staff reason." });
      }

      return $.evolve({
        failure: null,
        lastAction: "disable",
        submitting: true,
        validationError: null,
      }).run(
        ShortLinksStaffUI.DisableLink.make({
          input: { code: $.props.code, reason: reason.value },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffShortLinkMsg.ActionFailed({ error }),
            onSuccess: () => StaffShortLinkMsg.ActionSucceeded(),
          }),
        ),
      );
    },
    ClickedEnable: ($) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason)) {
        return $.evolve({ validationError: "Provide a staff reason." });
      }

      return $.evolve({
        failure: null,
        lastAction: "enable",
        submitting: true,
        validationError: null,
      }).run(
        ShortLinksStaffUI.EnableLink.make({
          input: { code: $.props.code, reason: reason.value },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffShortLinkMsg.ActionFailed({ error }),
            onSuccess: () => StaffShortLinkMsg.ActionSucceeded(),
          }),
        ),
      );
    },
    ClickedRetryCommand: ($, { commandId }) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason) || $.model.lastAction === null) {
        return $.model;
      }

      const issued =
        $.model.lastAction === "disable"
          ? ShortLinksStaffUI.DisableLink.make({
              commandId,
              input: { code: $.props.code, reason: reason.value },
            }).pipe(
              Command.match({
                onFailure: (error) => StaffShortLinkMsg.ActionFailed({ error }),
                onSuccess: () => StaffShortLinkMsg.ActionSucceeded(),
              }),
            )
          : ShortLinksStaffUI.EnableLink.make({
              commandId,
              input: { code: $.props.code, reason: reason.value },
            }).pipe(
              Command.match({
                onFailure: (error) => StaffShortLinkMsg.ActionFailed({ error }),
                onSuccess: () => StaffShortLinkMsg.ActionSucceeded(),
              }),
            );

      return $.evolve({ failure: null, submitting: true }).run(issued);
    },
    SubmittedLookup: ($) => $.model,
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => StaffShortLinkMsg.ClickedRetryCommand({ commandId }),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.oversight), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.oversight)
            ? readFailureAlert(h, readFailureOf(h.queries.oversight), {
                fallbackKey: "Staff.errors.linkGone",
                locale: h.props.locale,
                tr,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (snap) =>
          Option.match(snap.state, {
            onNone: () => uiEmptyState(h, { title: tr.t("Staff.errors.linkGone") }),
            onSome: (state) =>
              state._tag === "Unknown"
                ? uiEmptyState(h, { title: tr.t("Staff.errors.linkGone") })
                : uiCard(h).children(
                    h.div
                      .class("flex items-center justify-between gap-2")
                      .children(
                        h.span.class("font-mono text-sm text-foreground").children(h.props.code),
                        uiBadge(
                          h,
                          state.disabledAt === null ? "Active" : "Disabled",
                          state.disabledAt === null ? "default" : "destructive",
                        ),
                      ),
                    h.p
                      .class("mt-1 break-all text-xs text-muted-foreground")
                      .children(state.destination),
                    h.p
                      .class("mt-1 font-mono text-xs text-muted-foreground")
                      .children(`Workspace ${state.workspaceId} · Post ${state.postId}`),
                    h.div.class("mt-4 flex flex-wrap items-end gap-2").children(
                      h.div.class("flex min-w-52 flex-1 flex-col gap-1").children(
                        h.label
                          .attr("for", "staff-link-reason")
                          .class(labelClasses)
                          .children("Reason"),
                        uiInput(h, {
                          id: "staff-link-reason",
                          onUpdate: (value) => StaffShortLinkMsg.ChangedReason({ value }),
                          placeholder: "Abuse report / verification reference",
                          type: "text",
                          value: model.reason,
                        }),
                      ),
                      state.disabledAt === null
                        ? uiButton(h, {
                            disabled: model.submitting,
                            onPress: StaffShortLinkMsg.ClickedDisable(),
                            size: "sm",
                            variant: "destructive",
                          }).children("Disable link")
                        : uiButton(h, {
                            disabled: model.submitting,
                            onPress: StaffShortLinkMsg.ClickedEnable(),
                            size: "sm",
                          }).children("Re-enable link"),
                    ),
                  ),
          }),
      }),
    );
  },
});

export const StaffShortLinksPage = Html.component({
  message: StaffShortLinkMsg,
  model: Schema.Struct({
    activeCode: Schema.NullOr(ShortCode),
    draftCode: Schema.String,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "StaffShortLinksPage",
  props: Schema.Struct({
    initialCode: Schema.NullOr(Schema.String),
    locale: LocaleSchema,
  }),
}).make({
  init: ($) => {
    const initial =
      $.props.initialCode === null
        ? Option.none()
        : decodeShortCode(shortLinkCodeOf($.props.initialCode));

    return {
      activeCode: Option.getOrNull(initial),
      draftCode: $.props.initialCode ?? "",
      validationError: null,
    };
  },
  update: {
    ActionFailed: ($) => $.model,
    ActionSucceeded: ($) => $.model,
    ChangedCode: ($, { value }) => $.evolve({ draftCode: value, validationError: null }),
    ChangedReason: ($) => $.model,
    ClickedDisable: ($) => $.model,
    ClickedEnable: ($) => $.model,
    ClickedRetryCommand: ($) => $.model,
    SubmittedLookup: ($) => {
      const parsed = decodeShortCode(shortLinkCodeOf($.model.draftCode));

      return Option.isNone(parsed)
        ? $.evolve({ validationError: "Enter a valid short link code or URL." })
        : $.evolve({ activeCode: parsed.value, validationError: null });
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      uiCard(h).children(
        h.form
          .on("submit", () => StaffShortLinkMsg.SubmittedLookup(), { preventDefault: true })
          .class("flex flex-wrap items-end gap-2")
          .children(
            h.div.class("flex min-w-52 flex-1 flex-col gap-1").children(
              h.label
                .attr("for", "staff-link-code")
                .class(labelClasses)
                .children("Short code or URL"),
              uiInput(h, {
                id: "staff-link-code",
                onUpdate: (value) => StaffShortLinkMsg.ChangedCode({ value }),
                placeholder: "abc123",
                type: "text",
                value: model.draftCode,
              }),
            ),
            uiButton(h, { size: "sm", type: "submit" }).children(tr.t("Staff.search.submit")),
          ),
      ),
      model.activeCode !== null &&
        StaffShortLinkDetail(h, {
          key: `staff-link-${model.activeCode}`,
          props: { code: model.activeCode, locale: h.props.locale },
        }),
    );
  },
});

// ---------------------------------------------------------------------------
// 6. Staff Billing Accounts & Credit Problems (/admin/billing-accounts)
// ---------------------------------------------------------------------------

const StaffBillingCustomerError = Schema.Union([
  BillingStaffUI.RequirePaymentMethod.error,
  BillingStaffUI.RestoreFreeTier.error,
]);

const StaffBillingCustomerMsg = UiSchema.TaggedEnum({
  ActionFailed: { error: StaffBillingCustomerError },
  ActionSucceeded: {},
  ChangedReason: { value: Schema.String },
  ClickedRequirePayment: {},
  ClickedRestoreFreeTier: {},
  ClickedRetryCommand: { commandId: Schema.String },
});

const StaffBillingMsg = UiSchema.TaggedEnum({
  ActionFailed: { error: BillingStaffUI.SettleCreditProblem.error },
  ActionSucceeded: {},
  ChangedCustomerId: { value: Schema.String },
  ChangedReason: { value: Schema.String },
  ChangedRefundId: { value: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedSettle: { problemKey: Schema.String },
  SubmittedLookup: {},
});

const StaffBillingCustomerPanel = Html.component({
  message: StaffBillingCustomerMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(StaffBillingCustomerError),
    lastAction: Schema.NullOr(Schema.Literals(["require", "restore"])),
    reason: Schema.String,
    submitting: Schema.Boolean,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "StaffBillingCustomerPanel",
  props: Schema.Struct({
    customerId: Schema.String,
    locale: LocaleSchema,
  }),
  queries: {
    oversight: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.customerId) }),
      query: BillingStaffUI.Oversight,
    },
  },
}).make({
  init: () => ({
    failure: null,
    lastAction: null,
    reason: "",
    submitting: false,
    validationError: null,
  }),
  update: {
    ActionFailed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    ActionSucceeded: ($) =>
      $.evolve({ failure: null, reason: "", submitting: false, validationError: null }).run(
        ShowToastCommand.make({
          id: "staff-billing-updated",
          title: "Billing account updated.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
    ChangedReason: ($, { value }) => $.evolve({ reason: value, validationError: null }),
    ClickedRequirePayment: ($) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason)) {
        return $.evolve({ validationError: "Provide a staff reason." });
      }

      return $.evolve({ failure: null, lastAction: "require", submitting: true }).run(
        BillingStaffUI.RequirePaymentMethod.make({
          input: { customerId: WorkspaceId.make($.props.customerId), reason: reason.value },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffBillingCustomerMsg.ActionFailed({ error }),
            onSuccess: () => StaffBillingCustomerMsg.ActionSucceeded(),
          }),
        ),
      );
    },
    ClickedRestoreFreeTier: ($) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason)) {
        return $.evolve({ validationError: "Provide a staff reason." });
      }

      return $.evolve({ failure: null, lastAction: "restore", submitting: true }).run(
        BillingStaffUI.RestoreFreeTier.make({
          input: { customerId: WorkspaceId.make($.props.customerId), reason: reason.value },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffBillingCustomerMsg.ActionFailed({ error }),
            onSuccess: () => StaffBillingCustomerMsg.ActionSucceeded(),
          }),
        ),
      );
    },
    ClickedRetryCommand: ($, { commandId }) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason) || $.model.lastAction === null) {
        return $.model;
      }

      const issued =
        $.model.lastAction === "require"
          ? BillingStaffUI.RequirePaymentMethod.make({
              commandId,
              input: { customerId: WorkspaceId.make($.props.customerId), reason: reason.value },
            }).pipe(
              Command.match({
                onFailure: (error) => StaffBillingCustomerMsg.ActionFailed({ error }),
                onSuccess: () => StaffBillingCustomerMsg.ActionSucceeded(),
              }),
            )
          : BillingStaffUI.RestoreFreeTier.make({
              commandId,
              input: { customerId: WorkspaceId.make($.props.customerId), reason: reason.value },
            }).pipe(
              Command.match({
                onFailure: (error) => StaffBillingCustomerMsg.ActionFailed({ error }),
                onSuccess: () => StaffBillingCustomerMsg.ActionSucceeded(),
              }),
            );

      return $.evolve({ failure: null, submitting: true }).run(issued);
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-3").children(
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => StaffBillingCustomerMsg.ClickedRetryCommand({ commandId }),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.oversight), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.oversight)
            ? readFailureAlert(h, readFailureOf(h.queries.oversight), {
                fallbackKey: "Staff.errors.notBillingWorkspace",
                locale: h.props.locale,
                tr,
              })
            : uiSkeleton(h, "h-20 w-full"),
        onSome: (snap) =>
          Option.match(snap.state, {
            onNone: () => uiEmptyState(h, { title: "No billing account found" }),
            onSome: (s) =>
              uiCard(h).children(
                h.div
                  .class("flex flex-wrap items-center justify-between gap-2")
                  .children(
                    h.span.class("font-mono text-sm text-foreground").children(h.props.customerId),
                    h.div
                      .class("flex items-center gap-2")
                      .children(
                        uiBadge(h, s.plan, "secondary"),
                        uiBadge(h, s.freeTier ? "Free tier on" : "Payment required", "default"),
                      ),
                  ),
                h.div.class("mt-3 flex flex-wrap items-end gap-2").children(
                  h.div.class("flex min-w-52 flex-1 flex-col gap-1").children(
                    h.label
                      .attr("for", "staff-billing-reason")
                      .class(labelClasses)
                      .children("Reason"),
                    uiInput(h, {
                      id: "staff-billing-reason",
                      onUpdate: (value) => StaffBillingCustomerMsg.ChangedReason({ value }),
                      type: "text",
                      value: model.reason,
                    }),
                  ),
                  s.freeTier
                    ? uiButton(h, {
                        disabled: model.submitting,
                        onPress: StaffBillingCustomerMsg.ClickedRequirePayment(),
                        size: "sm",
                        variant: "destructive",
                      }).children("Require payment method")
                    : uiButton(h, {
                        disabled: model.submitting,
                        onPress: StaffBillingCustomerMsg.ClickedRestoreFreeTier(),
                        size: "sm",
                      }).children("Restore free tier"),
                ),
              ),
          }),
      }),
    );
  },
});

export const StaffBillingAccountsPage = Html.component({
  message: StaffBillingMsg,
  model: Schema.Struct({
    activeCustomerId: Schema.NullOr(Schema.String),
    draftCustomerId: Schema.String,
    failure: Schema.NullOr(BillingStaffUI.SettleCreditProblem.error),
    lastProblemKey: Schema.NullOr(Schema.String),
    reason: Schema.String,
    refundId: Schema.String,
    submitting: Schema.Boolean,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "StaffBillingAccountsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
  }),
  queries: {
    problems: {
      args: () => ({ key: "open" as const }),
      query: BillingStaffUI.CreditProblems,
    },
  },
}).make({
  init: () => ({
    activeCustomerId: null,
    draftCustomerId: "",
    failure: null,
    lastProblemKey: null,
    reason: "",
    refundId: "",
    submitting: false,
    validationError: null,
  }),
  update: {
    ActionFailed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    ActionSucceeded: ($) =>
      $.evolve({
        failure: null,
        lastProblemKey: null,
        reason: "",
        refundId: "",
        submitting: false,
        validationError: null,
      }).run(
        ShowToastCommand.make({
          id: "staff-credit-settled",
          title: "Credit problem settled.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
    ChangedCustomerId: ($, { value }) => $.evolve({ draftCustomerId: value }),
    ChangedReason: ($, { value }) => $.evolve({ reason: value, validationError: null }),
    ChangedRefundId: ($, { value }) => $.evolve({ refundId: value }),
    ClickedRetryCommand: ($, { commandId }) => {
      const reason = decodeStaffReason($.model.reason);
      const key =
        $.model.lastProblemKey === null ? Option.none() : decodeNonEmpty($.model.lastProblemKey);

      if (Option.isNone(reason) || Option.isNone(key)) {
        return $.model;
      }

      const refund = decodeNonEmpty($.model.refundId.trim());

      return $.evolve({ failure: null, submitting: true }).run(
        BillingStaffUI.SettleCreditProblem.make({
          commandId,
          input: {
            key: key.value,
            reason: reason.value,
            refundId: Option.getOrNull(refund),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffBillingMsg.ActionFailed({ error }),
            onSuccess: () => StaffBillingMsg.ActionSucceeded(),
          }),
        ),
      );
    },
    ClickedSettle: ($, { problemKey }) => {
      const reason = decodeStaffReason($.model.reason);
      const key = decodeNonEmpty(problemKey);

      if (Option.isNone(reason) || Option.isNone(key)) {
        return $.evolve({ validationError: "Provide a staff reason before settling." });
      }

      const refund = decodeNonEmpty($.model.refundId.trim());

      return $.evolve({
        failure: null,
        lastProblemKey: problemKey,
        submitting: true,
        validationError: null,
      }).run(
        BillingStaffUI.SettleCreditProblem.make({
          input: {
            key: key.value,
            reason: reason.value,
            refundId: Option.getOrNull(refund),
          },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffBillingMsg.ActionFailed({ error }),
            onSuccess: () => StaffBillingMsg.ActionSucceeded(),
          }),
        ),
      );
    },
    SubmittedLookup: ($) => {
      const next = $.model.draftCustomerId.trim();

      return next === "" ? $.model : $.evolve({ activeCustomerId: next });
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      uiCard(h).children(
        h.form
          .on("submit", () => StaffBillingMsg.SubmittedLookup(), { preventDefault: true })
          .class("flex flex-wrap items-end gap-2")
          .children(
            h.div.class("flex min-w-52 flex-1 flex-col gap-1").children(
              h.label
                .attr("for", "staff-customer-id")
                .class(labelClasses)
                .children("Paying workspace ID"),
              uiInput(h, {
                id: "staff-customer-id",
                onUpdate: (value) => StaffBillingMsg.ChangedCustomerId({ value }),
                placeholder: "ws_...",
                type: "text",
                value: model.draftCustomerId,
              }),
            ),
            uiButton(h, { size: "sm", type: "submit" }).children(tr.t("Staff.search.submit")),
          ),
      ),
      model.activeCustomerId !== null &&
        StaffBillingCustomerPanel(h, {
          key: `staff-billing-${model.activeCustomerId}`,
          props: { customerId: model.activeCustomerId, locale: h.props.locale },
        }),
      uiCard(h).children(
        h.h2.class("mb-3 text-sm font-medium text-foreground").children("Open credit problems"),
        model.validationError !== null &&
          uiAlert(h, { description: model.validationError, variant: "destructive" }),
        model.failure !== null &&
          commandFailureAlert(h, model.failure, {
            locale: h.props.locale,
            onRetry: (commandId) => StaffBillingMsg.ClickedRetryCommand({ commandId }),
            tr,
          }),
        h.div.class("mb-3 grid grid-cols-1 gap-2 sm:grid-cols-2").children(
          uiInput(h, {
            onUpdate: (value) => StaffBillingMsg.ChangedReason({ value }),
            placeholder: "Settlement reason",
            type: "text",
            value: model.reason,
          }),
          uiInput(h, {
            onUpdate: (value) => StaffBillingMsg.ChangedRefundId({ value }),
            placeholder: "Refund ID (optional)",
            type: "text",
            value: model.refundId,
          }),
        ),
        Option.match(AsyncResult.value(h.queries.problems), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.problems)
              ? readFailureAlert(h, readFailureOf(h.queries.problems), {
                  fallbackKey: "Refusals.unknown",
                  locale: h.props.locale,
                  tr,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const entries = Object.entries(
              Option.match(snap.state, {
                onNone: () => ({}),
                onSome: (s) => s.problems,
              }),
            );

            return entries.length === 0
              ? uiEmptyState(h, { title: "No open credit problems" })
              : uiListFrame(
                  h,
                  ...entries.map(([key, problem]) =>
                    h.div
                      .key(key)
                      .class("flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs")
                      .children(
                        h.div
                          .class("flex flex-col gap-0.5")
                          .children(
                            h.span.class("font-mono text-foreground").children(key),
                            h.span
                              .class("text-muted-foreground")
                              .children(
                                `${problem.kind} · ${String(problem.amount)} ${problem.currency} · ${problem.reference}`,
                              ),
                          ),
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: StaffBillingMsg.ClickedSettle({ problemKey: key }),
                          size: "xs",
                          variant: "outline",
                        }).children("Settle"),
                      ),
                  ),
                );
          },
        }),
      ),
    );
  },
});

// ---------------------------------------------------------------------------
// 7. Staff Contract Requests (/admin/contract-requests)
// ---------------------------------------------------------------------------

const StaffContractError = Schema.Union([
  BillingStaffUI.ApplyRequest.error,
  BillingStaffUI.CloseRequest.error,
]);

const StaffContractsMsg = UiSchema.TaggedEnum({
  ActionFailed: { error: StaffContractError },
  ActionSucceeded: {},
  ChangedCustomerId: { value: Schema.String },
  ChangedReason: { value: Schema.String },
  ClickedApply: { requestId: Schema.String },
  ClickedClose: { requestId: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
});

export const StaffContractRequestsPage = Html.component({
  message: StaffContractsMsg,
  model: Schema.Struct({
    customerId: Schema.String,
    failure: Schema.NullOr(StaffContractError),
    lastAction: Schema.NullOr(Schema.Literals(["apply", "close"])),
    lastRequestId: Schema.NullOr(Schema.String),
    reason: Schema.String,
    submitting: Schema.Boolean,
    validationError: Schema.NullOr(Schema.String),
  }),
  name: "StaffContractRequestsPage",
  props: Schema.Struct({
    locale: LocaleSchema,
  }),
  queries: {
    openRequests: {
      args: () => ({ key: "open" as const }),
      query: BillingStaffUI.OpenRequests,
    },
  },
}).make({
  init: () => ({
    customerId: "",
    failure: null,
    lastAction: null,
    lastRequestId: null,
    reason: "",
    submitting: false,
    validationError: null,
  }),
  update: {
    ActionFailed: ($, { error }) => $.evolve({ failure: error, submitting: false }),
    ActionSucceeded: ($) =>
      $.evolve({
        customerId: "",
        failure: null,
        lastAction: null,
        lastRequestId: null,
        reason: "",
        submitting: false,
        validationError: null,
      }).run(
        ShowToastCommand.make({
          id: "staff-contract-request-updated",
          title: "Contract request updated.",
          type: "success",
        }).pipe(Command.asNoop),
      ),
    ChangedCustomerId: ($, { value }) => $.evolve({ customerId: value, validationError: null }),
    ChangedReason: ($, { value }) => $.evolve({ reason: value, validationError: null }),
    ClickedApply: ($, { requestId }) => {
      const reqId = decodeContractRequestId(requestId);
      const reason = decodeStaffReason($.model.reason);
      const customerId = $.model.customerId.trim();

      if (Option.isNone(reqId) || Option.isNone(reason) || customerId === "") {
        return $.evolve({
          validationError: "Enter the paying workspace ID and a staff reason before applying.",
        });
      }

      return $.evolve({
        failure: null,
        lastAction: "apply",
        lastRequestId: requestId,
        submitting: true,
        validationError: null,
      }).run(
        BillingStaffUI.ApplyRequest.make({
          input: {
            customerId: WorkspaceId.make(customerId),
            reason: reason.value,
            requestId: reqId.value,
          },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffContractsMsg.ActionFailed({ error }),
            onSuccess: () => StaffContractsMsg.ActionSucceeded(),
          }),
        ),
      );
    },
    ClickedClose: ($, { requestId }) => {
      const reqId = decodeContractRequestId(requestId);
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reqId) || Option.isNone(reason)) {
        return $.evolve({ validationError: "Provide a staff reason before closing." });
      }

      return $.evolve({
        failure: null,
        lastAction: "close",
        lastRequestId: requestId,
        submitting: true,
        validationError: null,
      }).run(
        BillingStaffUI.CloseRequest.make({
          input: { reason: reason.value, requestId: reqId.value },
        }).pipe(
          Command.match({
            onFailure: (error) => StaffContractsMsg.ActionFailed({ error }),
            onSuccess: () => StaffContractsMsg.ActionSucceeded(),
          }),
        ),
      );
    },
    ClickedRetryCommand: ($, { commandId }) => {
      const reqId =
        $.model.lastRequestId === null
          ? Option.none()
          : decodeContractRequestId($.model.lastRequestId);
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reqId) || Option.isNone(reason) || $.model.lastAction === null) {
        return $.model;
      }

      const issued =
        $.model.lastAction === "apply"
          ? BillingStaffUI.ApplyRequest.make({
              commandId,
              input: {
                customerId: WorkspaceId.make($.model.customerId.trim()),
                reason: reason.value,
                requestId: reqId.value,
              },
            }).pipe(
              Command.match({
                onFailure: (error) => StaffContractsMsg.ActionFailed({ error }),
                onSuccess: () => StaffContractsMsg.ActionSucceeded(),
              }),
            )
          : BillingStaffUI.CloseRequest.make({
              commandId,
              input: { reason: reason.value, requestId: reqId.value },
            }).pipe(
              Command.match({
                onFailure: (error) => StaffContractsMsg.ActionFailed({ error }),
                onSuccess: () => StaffContractsMsg.ActionSucceeded(),
              }),
            );

      return $.evolve({ failure: null, submitting: true }).run(issued);
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        commandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => StaffContractsMsg.ClickedRetryCommand({ commandId }),
          tr,
        }),
      uiCard(h).children(
        h.div.class("grid grid-cols-1 gap-2 sm:grid-cols-2").children(
          uiInput(h, {
            onUpdate: (value) => StaffContractsMsg.ChangedCustomerId({ value }),
            placeholder: "Paying workspace ID (for Apply)",
            type: "text",
            value: model.customerId,
          }),
          uiInput(h, {
            onUpdate: (value) => StaffContractsMsg.ChangedReason({ value }),
            placeholder: "Staff reason",
            type: "text",
            value: model.reason,
          }),
        ),
      ),
      Option.match(AsyncResult.value(h.queries.openRequests), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.openRequests)
            ? readFailureAlert(h, readFailureOf(h.queries.openRequests), {
                fallbackKey: "Refusals.unknown",
                locale: h.props.locale,
                tr,
              })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (snap) => {
          const entries = Object.entries(
            Option.match(snap.state, {
              onNone: () => ({}),
              onSome: (s) => s.requests,
            }),
          );

          return entries.length === 0
            ? uiEmptyState(h, { title: "No open contract requests" })
            : uiListFrame(
                h,
                ...entries.map(([id, req]) =>
                  h.div
                    .key(id)
                    .class("flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs")
                    .children(
                      h.div
                        .class("flex flex-col gap-0.5")
                        .children(
                          h.span
                            .class("font-medium text-foreground")
                            .children(`${req.kind} · ${id}`),
                          h.span
                            .class("text-muted-foreground")
                            .children(
                              `Waiting: ${req.waiting} · Received ${DateTime.formatIso(req.receivedAt)}`,
                            ),
                        ),
                      h.div.class("flex items-center gap-2").children(
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: StaffContractsMsg.ClickedApply({ requestId: id }),
                          size: "xs",
                        }).children("Apply"),
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: StaffContractsMsg.ClickedClose({ requestId: id }),
                          size: "xs",
                          variant: "outline",
                        }).children("Close"),
                      ),
                    ),
                ),
              );
        },
      }),
    );
  },
});

// ---------------------------------------------------------------------------
// 8. Staff Users (/admin/users & /admin/users/:userId)
// ---------------------------------------------------------------------------

const StaffUsersMsg = UiSchema.TaggedEnum({
  ActionDone: { message: Schema.String },
  ActionFailed: { message: Schema.String },
  ChangedQuery: { value: Schema.String },
  ChangedReason: { value: Schema.String },
  ClickedAccountAction: {
    action: Schema.Literals([
      "ban",
      "unban",
      "impersonate",
      "sign-out",
      "resend-confirmation",
      "reset-two-step",
    ]),
    userId: Schema.String,
  },
  SubmittedSearch: {},
});

const staffAccountActionCmd = Command.make(
  "StaffUsers/AccountAction",
  {
    args: Schema.Struct({
      action: Schema.Literals([
        "ban",
        "unban",
        "impersonate",
        "sign-out",
        "resend-confirmation",
        "reset-two-step",
      ]),
      reason: Schema.String,
      userId: Schema.String,
    }),
  },
  ({ action, reason, userId }) =>
    Effect.gen(function* runAction() {
      const client = yield* HttpClient.HttpClient;
      const req = HttpClientRequest.post(
        `/api/staff/users/${encodeURIComponent(userId)}/${action}`,
      ).pipe(HttpClientRequest.bodyJsonUnsafe({ reason }));
      const res = yield* client.execute(req);

      if (res.status < 200 || res.status >= 300) {
        return StaffUsersMsg.ActionFailed({
          message: `Action ${action} answered ${String(res.status)}.`,
        });
      }

      return StaffUsersMsg.ActionDone({ message: `Action "${action}" completed for ${userId}.` });
    }).pipe(
      Effect.provide(FetchHttpClient.layer),
      Effect.orElseSucceed(() =>
        StaffUsersMsg.ActionFailed({ message: `Could not complete ${action}.` }),
      ),
    ),
);

export const StaffUsersPage = Html.component({
  message: StaffUsersMsg,
  model: Schema.Struct({
    activeQuery: Schema.String,
    draftQuery: Schema.String,
    error: Schema.NullOr(Schema.String),
    reason: Schema.String,
    submitting: Schema.Boolean,
  }),
  name: "StaffUsersPage",
  props: Schema.Struct({
    initialQuery: Schema.String,
    locale: LocaleSchema,
  }),
  queries: {
    users: {
      args: ({ model }) => ({ query: model.activeQuery }),
      query: StaffUsersQuery,
    },
  },
}).make({
  init: ($) => ({
    activeQuery: $.props.initialQuery,
    draftQuery: $.props.initialQuery,
    error: null,
    reason: "",
    submitting: false,
  }),
  update: {
    ActionDone: ($, { message }) =>
      $.evolve({ error: null, reason: "", submitting: false }).run(
        ShowToastCommand.make({ id: "staff-user-action", title: message, type: "success" }).pipe(
          Command.asNoop,
        ),
      ),
    ActionFailed: ($, { message }) => $.evolve({ error: message, submitting: false }),
    ChangedQuery: ($, { value }) => $.evolve({ draftQuery: value }),
    ChangedReason: ($, { value }) => $.evolve({ error: null, reason: value }),
    ClickedAccountAction: ($, { action, userId }) => {
      if ($.model.reason.trim() === "") {
        return $.evolve({ error: "Provide a staff reason before acting on an account." });
      }

      return $.evolve({ error: null, submitting: true }).run(
        staffAccountActionCmd.make({ action, reason: $.model.reason.trim(), userId }),
      );
    },
    SubmittedSearch: ($) => $.evolve({ activeQuery: $.model.draftQuery.trim() }),
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-4").children(
      model.error !== null && uiAlert(h, { description: model.error, variant: "destructive" }),
      uiCard(h).children(
        h.form
          .on("submit", () => StaffUsersMsg.SubmittedSearch(), { preventDefault: true })
          .class("grid grid-cols-1 gap-3 sm:grid-cols-3")
          .children(
            uiInput(h, {
              onUpdate: (value) => StaffUsersMsg.ChangedQuery({ value }),
              placeholder: "Search by email or name",
              type: "text",
              value: model.draftQuery,
            }),
            uiInput(h, {
              onUpdate: (value) => StaffUsersMsg.ChangedReason({ value }),
              placeholder: "Staff reason (required for actions)",
              type: "text",
              value: model.reason,
            }),
            uiButton(h, { size: "sm", type: "submit" }).children(tr.t("Staff.search.submit")),
          ),
      ),
      Option.match(AsyncResult.value(h.queries.users), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.users)
            ? uiAlert(h, { description: "Could not load accounts.", variant: "destructive" })
            : uiSkeleton(h, "h-24 w-full"),
        onSome: (page) =>
          page.items.length === 0
            ? uiEmptyState(h, { title: "No matching accounts" })
            : uiListFrame(
                h,
                ...page.items.map((account) =>
                  h.div
                    .key(account.userId)
                    .class("flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs")
                    .children(
                      h.div
                        .class("flex flex-col gap-0.5")
                        .children(
                          h.span
                            .class("font-medium text-foreground")
                            .children(account.email ?? account.userId),
                          h.span
                            .class("font-mono text-muted-foreground")
                            .children(`${account.userId} · ${account.name ?? "—"}`),
                        ),
                      h.div.class("flex flex-wrap items-center gap-1.5").children(
                        account.banned && uiBadge(h, "Banned", "destructive"),
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: StaffUsersMsg.ClickedAccountAction({
                            action: account.banned ? "unban" : "ban",
                            userId: account.userId,
                          }),
                          size: "xs",
                          variant: account.banned ? "outline" : "destructive",
                        }).children(account.banned ? "Unban" : "Ban"),
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: StaffUsersMsg.ClickedAccountAction({
                            action: "sign-out",
                            userId: account.userId,
                          }),
                          size: "xs",
                          variant: "outline",
                        }).children("Sign out"),
                        uiButton(h, {
                          disabled: model.submitting,
                          onPress: StaffUsersMsg.ClickedAccountAction({
                            action: "reset-two-step",
                            userId: account.userId,
                          }),
                          size: "xs",
                          variant: "outline",
                        }).children("Reset 2FA"),
                      ),
                    ),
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

// ---------------------------------------------------------------------------
// Unified Staff Console Entry Point (replaces legacy renderStaffPage shell)
// ---------------------------------------------------------------------------

export type StaffSection =
  | { readonly _tag: "System" }
  | { readonly _tag: "Workspaces"; readonly workspaceId: string | null }
  | { readonly _tag: "Users"; readonly query: string }
  | { readonly _tag: "ShortLinks"; readonly code: string | null }
  | { readonly _tag: "BillingAccounts" }
  | { readonly _tag: "ContractRequests" }
  | { readonly _tag: "Audit" }
  | { readonly _tag: "RateLimits" }
  | { readonly _tag: "Legal" };

export const renderStaffConsole = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly locale: "en" | "fr";
    readonly section: StaffSection;
    readonly user: SessionUser | null;
  },
) => {
  const tr = createTranslator(options.locale);

  if (!isStaffUser(options.user)) {
    return plainFrame(
      h,
      { locale: options.locale, title: tr.t("NotFoundPage.title") },
      h.p.class("text-sm text-muted-foreground").children(tr.t("NotFoundPage.description")),
    );
  }

  const { locale, section, user } = options;

  switch (section._tag) {
    case "System": {
      return staffShell(
        h,
        { locale, pathname: "/admin", title: tr.t("Staff.nav.system"), user },
        StaffSystemPage(h, { key: "staff-system", props: { locale } }),
      );
    }

    case "Workspaces": {
      return staffShell(
        h,
        { locale, pathname: "/admin/workspaces", title: tr.t("Staff.nav.workspaces"), user },
        StaffWorkspacesPage(h, {
          key: `staff-workspaces-${section.workspaceId ?? "index"}`,
          props: { initialWorkspaceId: section.workspaceId, locale },
        }),
      );
    }

    case "Users": {
      return staffShell(
        h,
        { locale, pathname: "/admin/users", title: tr.t("Staff.nav.users"), user },
        StaffUsersPage(h, {
          key: "staff-users",
          props: { initialQuery: section.query, locale },
        }),
      );
    }

    case "ShortLinks": {
      return staffShell(
        h,
        { locale, pathname: "/admin/short-links", title: tr.t("Staff.nav.shortLinks"), user },
        StaffShortLinksPage(h, {
          key: `staff-short-links-${section.code ?? "index"}`,
          props: { initialCode: section.code, locale },
        }),
      );
    }

    case "BillingAccounts": {
      return staffShell(
        h,
        {
          locale,
          pathname: "/admin/billing-accounts",
          title: tr.t("Staff.nav.billingAccounts"),
          user,
        },
        StaffBillingAccountsPage(h, { key: "staff-billing-accounts", props: { locale } }),
      );
    }

    case "ContractRequests": {
      return staffShell(
        h,
        {
          locale,
          pathname: "/admin/contract-requests",
          title: tr.t("Staff.nav.contractRequests"),
          user,
        },
        StaffContractRequestsPage(h, { key: "staff-contract-requests", props: { locale } }),
      );
    }

    case "Audit": {
      return staffShell(
        h,
        { locale, pathname: "/admin/audit", title: tr.t("Staff.nav.audit"), user },
        StaffAuditPage(h, { key: "staff-audit", props: { locale } }),
      );
    }

    case "RateLimits": {
      return staffShell(
        h,
        { locale, pathname: "/admin/rate-limits", title: tr.t("Staff.nav.rateLimits"), user },
        StaffRateLimitsPage(h, { key: "staff-rate-limits", props: { locale } }),
      );
    }

    case "Legal": {
      return staffShell(
        h,
        { locale, pathname: "/admin/legal", title: tr.t("Staff.nav.legal"), user },
        StaffLegalPage(h, { key: "staff-legal", props: { locale } }),
      );
    }
  }
};
