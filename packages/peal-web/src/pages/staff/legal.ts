import { DateTime, Effect, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { RequestId } from "peal-domain-legal/Request/Request.id";
import { Cover, Covers, Subject } from "peal-domain-legal/Request/Scope";
import { retention } from "peal-domain-legal/Retention";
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
  uiNativeSelect,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { LegalStaffUI } from "#api/domain-ui.ts";
import { AllocateIdCommand } from "#api/entity-ids.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { StaffLocaleSchema as LocaleSchema, staffInfiniteFooter } from "#pages/staff/shell.ts";
import { staffCommandFailureAlert, staffReadFailureAlert } from "#staff/errors.ts";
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

    return h.div.class("flex flex-col gap-4").children(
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
                    pressed: model.covers.includes(cover),
                    size: "xs",
                    variant: "outline",
                  }).children(cover),
                ),
              ),
              model.covers.includes("connections") &&
                h.div.class("flex flex-col gap-2").children(
                  h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-2").children(
                    h.div.class("flex flex-col gap-1").children(
                      h.label
                        .attr("for", "legal-since")
                        .class(labelClasses)
                        .children(tr.t("Staff.legal.form.since")),
                      uiInput(h, {
                        id: "legal-since",
                        onUpdate: (value) => StaffLegalMsg.ChangedSince({ value }),
                        type: "date",
                        value: model.since,
                      }),
                    ),
                    h.div.class("flex flex-col gap-1").children(
                      h.label
                        .attr("for", "legal-until")
                        .class(labelClasses)
                        .children(tr.t("Staff.legal.form.until")),
                      uiInput(h, {
                        id: "legal-until",
                        onUpdate: (value) => StaffLegalMsg.ChangedUntil({ value }),
                        type: "date",
                        value: model.until,
                      }),
                    ),
                  ),
                  h.p
                    .class("text-xs text-muted-foreground")
                    .children(tr.t("Staff.legal.form.periodHint")),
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
