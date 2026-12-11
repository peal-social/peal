import { DateTime, Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { RequestId } from "peal-domain-legal/Request/Request.id";
import { Cover, Covers, Subject } from "peal-domain-legal/Request/Scope";
import { retention } from "peal-domain-legal/Retention";
import { emptyAuditIllustration } from "peal-ui/effect/empty-illustrations";
import { uiSelect } from "peal-ui/effect/overlays";
import { uiAlert, uiBadge, uiButton, uiEmptyState, uiSkeleton } from "peal-ui/effect/primitives";
import { uiWidgetCard } from "peal-ui/effect/workspace/widget-card";
import { LegalStaffUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { StaffLocaleSchema as LocaleSchema, staffInfiniteFooter } from "#pages/staff/shell.ts";
import { staffCommandFailureAlert, staffReadFailureAlert } from "#staff/errors.ts";
import {
  staffFieldRow,
  staffHint,
  staffLabel,
  staffPage,
  staffRow,
  staffRows,
  staffTextField,
} from "#staff/layout.ts";
import { legalCovers, legalRequestOf, subjectKinds } from "#staff/legal-request.ts";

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
  ClosedKind: {},
  OpenedKind: {},
  Submitted: {},
  ToggledCover: { cover: Cover },
});

const retryLegalReadCmd = Command.make("StaffLegal/RetryRead", {}, () =>
  Effect.all(
    [
      LegalStaffUI.Requests.invalidate({ input: {} }),
      LegalStaffUI.Standing.invalidate({ input: {} }),
    ],
    { concurrency: 1 },
  ).pipe(Effect.asVoid),
);

export const StaffLegalPage = Html.component({
  message: StaffLegalMsg,
  model: Schema.Struct({
    authority: Schema.String,
    covers: Schema.Array(Cover),
    failure: Schema.NullOr(LegalStaffUI.AnswerRequest.error),
    identifier: Schema.String,
    kind: Schema.Literals(subjectKinds),
    kindOpen: Schema.Boolean,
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
  restore: (model) => ({ ...model, kindOpen: false, submitting: false }),
}).make({
  init: () => ({
    authority: "",
    covers: ["identity"],
    failure: null,
    identifier: "",
    kind: "email" as const,
    kindOpen: false,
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
          validationError: createTranslator($.props.locale).t("Staff.legal.form.incomplete"),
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
        kindOpen: false,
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
    ChangedKind: ($, { kind }) => $.evolve({ kind, kindOpen: false, validationError: null }),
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
    ClosedKind: ($) => $.evolve({ kindOpen: false }),
    OpenedKind: ($) => $.evolve({ kindOpen: true }),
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
          validationError: createTranslator($.props.locale).t("Staff.legal.form.incomplete"),
        });
      }

      return $.evolve({ failure: null, submitting: true, validationError: null }).run(
        AllocateIdCommand.make({ prefix: "req" }).pipe(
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

    return staffPage(
      h,
      {},
      // Mandatory employee monitoring notice (Code du travail art. L1222-4).
      uiAlert(h, {
        description: tr.t("Staff.legal.recorded", { years: retention.requests.years }),
        title: tr.t("Staff.legal.recordedTitle"),
      }),
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        staffCommandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => StaffLegalMsg.ClickedRetryCommand({ commandId }),
          tr,
        }),
      AsyncResult.isFailure(h.queries.standing) &&
        staffReadFailureAlert(h, h.queries.standing, {
          locale: h.props.locale,
          onRetry: StaffLegalMsg.ClickedRetryRead(),
          tr,
        }),
      isOfficer &&
        uiWidgetCard(
          h,
          { title: "Record authority request" },
          h.form
            .on("submit", () => StaffLegalMsg.Submitted(), { preventDefault: true })
            .class("flex flex-col gap-3")
            .children(
              staffFieldRow(
                h,
                3,
                staffTextField(h, {
                  id: "legal-authority",
                  label: "Authority",
                  onUpdate: (value) => StaffLegalMsg.ChangedAuthority({ value }),
                  required: true,
                  value: model.authority,
                }),
                staffTextField(h, {
                  id: "legal-reference",
                  label: "Reference",
                  onUpdate: (value) => StaffLegalMsg.ChangedReference({ value }),
                  required: true,
                  value: model.reference,
                }),
                staffTextField(h, {
                  id: "legal-basis",
                  label: "Legal basis",
                  onUpdate: (value) => StaffLegalMsg.ChangedLegalBasis({ value }),
                  required: true,
                  value: model.legalBasis,
                }),
              ),
              staffFieldRow(
                h,
                2,
                h.div.class("flex min-w-0 flex-col gap-1.5").children(
                  staffLabel(h, "legal-kind", "Subject kind"),
                  uiSelect(h, {
                    ariaLabel: "Subject kind",
                    id: "legal-kind",
                    items: [
                      { label: "Email", value: "email" },
                      { label: "User ID", value: "userId" },
                      { label: "Workspace ID", value: "workspaceId" },
                    ],
                    key: "staff-legal-kind",
                    onChange: (value) =>
                      StaffLegalMsg.ChangedKind({
                        kind:
                          value === "userId"
                            ? "userId"
                            : value === "workspaceId"
                              ? "workspaceId"
                              : "email",
                      }),
                    onClose: () => StaffLegalMsg.ClosedKind(),
                    onOpen: () => StaffLegalMsg.OpenedKind(),
                    open: model.kindOpen,
                    size: "sm",
                    value: model.kind,
                  }),
                ),
                staffTextField(h, {
                  id: "legal-subject",
                  label: "Identifier",
                  onUpdate: (value) => StaffLegalMsg.ChangedIdentifier({ value }),
                  required: true,
                  value: model.identifier,
                }),
              ),
              h.div.class("flex flex-wrap gap-2").children(
                ...legalCovers.map((cover) =>
                  uiButton(h, {
                    onPress: StaffLegalMsg.ToggledCover({ cover }),
                    pressed: model.covers.includes(cover),
                    size: "xs",
                    variant: "outline",
                  }).children(cover),
                ),
              ),
              model.covers.includes("connections") &&
                h.div.class("flex flex-col gap-2").children(
                  staffFieldRow(
                    h,
                    2,
                    staffTextField(h, {
                      id: "legal-since",
                      label: tr.t("Staff.legal.form.since"),
                      onUpdate: (value) => StaffLegalMsg.ChangedSince({ value }),
                      type: "date",
                      value: model.since,
                    }),
                    staffTextField(h, {
                      id: "legal-until",
                      label: tr.t("Staff.legal.form.until"),
                      onUpdate: (value) => StaffLegalMsg.ChangedUntil({ value }),
                      type: "date",
                      value: model.until,
                    }),
                  ),
                  staffHint(h, tr.t("Staff.legal.form.periodHint")),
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
        staffReadFailureAlert(h, h.queries.requests, {
          locale: h.props.locale,
          onRetry: StaffLegalMsg.ClickedRetryRead(),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.requests), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.requests) ? null : uiSkeleton(h, "h-24 w-full"),
        onSome: (page) =>
          page.items.length === 0
            ? uiEmptyState(h, {
                illustration: emptyAuditIllustration(h),
                title: tr.t("Staff.legal.past.empty"),
              })
            : h.div.class("flex flex-col gap-3").children(
                staffRows(
                  h,
                  { ariaLabel: tr.t("Staff.nav.legal") },
                  ...page.items.map((row) =>
                    staffRow(h, {
                      key: row.requestId,
                      sub: h.span
                        .class("flex min-w-0 flex-wrap gap-x-3")
                        .children(
                          h.span.class("font-mono").children(row.requestId),
                          h.span.class("font-mono").children(row.staffId),
                          h.span.children(DateTime.formatIso(row.answeredAt)),
                        ),
                      title: `${row.authority} · ${row.reference}`,
                      trailing: uiBadge(h, row.covers.join(", "), "secondary"),
                    }),
                  ),
                ),
                staffInfiniteFooter(h, {
                  lastCursor: page.pages.at(-1)?.cursor,
                  locale: h.props.locale,
                  more: page.more,
                  olderLabel: tr.t("Staff.legal.past.next"),
                  onLoadMore: StaffLegalMsg.ClickedLoadMore(),
                  pathname: "/admin/legal",
                  tr,
                  waiting: h.queries.requests.waiting,
                }),
              ),
      }),
    );
  },
});
