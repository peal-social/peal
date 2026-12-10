import { DateTime, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ContractRequestId } from "peal-domain-billing/Contract/ContractRequest.id";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { emptyBillingIllustration } from "peal-ui/effect/empty-illustrations";
import {
  labelClasses,
  uiAlert,
  uiBadge,
  uiButton,
  uiCard,
  uiEmptyState,
  uiInput,
  uiLinkButton,
  uiListFrame,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { BillingStaffUI } from "#api/domain-ui.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { StaffLocaleSchema as LocaleSchema } from "#pages/staff/shell.ts";
import { localizePath } from "#routes.ts";
import { staffCommandFailureAlert, staffReadFailureAlert } from "#staff/errors.ts";
import { queryOf } from "#staff/paging.ts";

const decodeStaffReason = Schema.decodeUnknownOption(StaffReason);
const decodeContractRequestId = Schema.decodeUnknownOption(ContractRequestId);
const decodeNonEmpty = Schema.decodeUnknownOption(Schema.NonEmptyString);

// ---------------------------------------------------------------------------
// 6. Staff Billing Accounts & Credit Problems (/admin/billing-accounts)
// ---------------------------------------------------------------------------

const StaffBillingCustomerError = Schema.Union([
  BillingStaffUI.RequirePaymentMethod.error,
  BillingStaffUI.RestoreFreeTier.error,
  BillingStaffUI.GrantLimitOverride.error,
  BillingStaffUI.RevokeLimitOverride.error,
]);

const StaffBillingCustomerAction = Schema.Literals([
  "require",
  "restore",
  "grantOverride",
  "revokeOverride",
]);
type StaffBillingCustomerAction = typeof StaffBillingCustomerAction.Type;

const StaffBillingCustomerMsg = UiSchema.TaggedEnum({
  ActionFailed: { error: StaffBillingCustomerError },
  ActionSucceeded: {},
  ChangedReason: { value: Schema.String },
  ClickedGrantLimitOverride: {},
  ClickedRequirePayment: {},
  ClickedRestoreFreeTier: {},
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedRevokeLimitOverride: {},
});

const StaffBillingMsg = UiSchema.TaggedEnum({
  ActionFailed: { error: BillingStaffUI.SettleCreditProblem.error },
  ActionSucceeded: {},
  ChangedCustomerId: { value: Schema.String },
  ChangedReason: { value: Schema.String },
  ChangedRefundId: { value: Schema.String },
  ClickedInspectCustomer: { customerId: Schema.String },
  ClickedRetryCommand: { commandId: Schema.String },
  ClickedSettle: { problemKey: Schema.String },
  SubmittedLookup: {},
});

const billingCustomerCommand = (
  action: StaffBillingCustomerAction,
  customerId: WorkspaceId,
  reason: StaffReason,
  commandId?: string,
) => {
  const args =
    commandId === undefined
      ? { input: { customerId, reason } }
      : { commandId, input: { customerId, reason } };
  const match = Command.match({
    onFailure: (error: typeof StaffBillingCustomerError.Type) =>
      StaffBillingCustomerMsg.ActionFailed({ error }),
    onSuccess: () => StaffBillingCustomerMsg.ActionSucceeded(),
  });

  switch (action) {
    case "require": {
      return BillingStaffUI.RequirePaymentMethod.make(args).pipe(match);
    }

    case "restore": {
      return BillingStaffUI.RestoreFreeTier.make(args).pipe(match);
    }

    case "grantOverride": {
      return BillingStaffUI.GrantLimitOverride.make(args).pipe(match);
    }

    case "revokeOverride": {
      return BillingStaffUI.RevokeLimitOverride.make(args).pipe(match);
    }
  }
};

const StaffBillingCustomerPanel = Html.component({
  message: StaffBillingCustomerMsg,
  model: Schema.Struct({
    failure: Schema.NullOr(StaffBillingCustomerError),
    lastAction: Schema.NullOr(StaffBillingCustomerAction),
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
    ClickedGrantLimitOverride: ($) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason)) {
        return $.evolve({ validationError: "Provide a staff reason." });
      }

      return $.evolve({
        failure: null,
        lastAction: "grantOverride",
        submitting: true,
        validationError: null,
      }).run(
        billingCustomerCommand("grantOverride", WorkspaceId.make($.props.customerId), reason.value),
      );
    },
    ClickedRequirePayment: ($) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason)) {
        return $.evolve({ validationError: "Provide a staff reason." });
      }

      return $.evolve({
        failure: null,
        lastAction: "require",
        submitting: true,
        validationError: null,
      }).run(billingCustomerCommand("require", WorkspaceId.make($.props.customerId), reason.value));
    },
    ClickedRestoreFreeTier: ($) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason)) {
        return $.evolve({ validationError: "Provide a staff reason." });
      }

      return $.evolve({
        failure: null,
        lastAction: "restore",
        submitting: true,
        validationError: null,
      }).run(billingCustomerCommand("restore", WorkspaceId.make($.props.customerId), reason.value));
    },
    ClickedRetryCommand: ($, { commandId }) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason) || $.model.lastAction === null) {
        return $.model;
      }

      return $.evolve({ failure: null, submitting: true }).run(
        billingCustomerCommand(
          $.model.lastAction,
          WorkspaceId.make($.props.customerId),
          reason.value,
          commandId,
        ),
      );
    },
    ClickedRevokeLimitOverride: ($) => {
      const reason = decodeStaffReason($.model.reason);

      if (Option.isNone(reason)) {
        return $.evolve({ validationError: "Provide a staff reason." });
      }

      return $.evolve({
        failure: null,
        lastAction: "revokeOverride",
        submitting: true,
        validationError: null,
      }).run(
        billingCustomerCommand(
          "revokeOverride",
          WorkspaceId.make($.props.customerId),
          reason.value,
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);

    return h.div.class("flex flex-col gap-3").children(
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        staffCommandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => StaffBillingCustomerMsg.ClickedRetryCommand({ commandId }),
          tr,
        }),
      Option.match(AsyncResult.value(h.queries.oversight), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.oversight)
            ? staffReadFailureAlert(h, h.queries.oversight, {
                fallbackKey: "Staff.errors.notBillingWorkspace",
                locale: h.props.locale,
                tr,
              })
            : uiSkeleton(h, "h-20 w-full"),
        onSome: (snap) =>
          Option.match(snap.state, {
            onNone: () =>
              uiEmptyState(h, {
                illustration: emptyBillingIllustration(h),
                title: "No billing account found",
              }),
            onSome: (s) =>
              uiCard(h).children(
                h.div
                  .class("flex flex-wrap items-center justify-between gap-2")
                  .children(
                    h.span.class("font-mono text-sm text-foreground").children(h.props.customerId),
                    h.div
                      .class("flex flex-wrap items-center gap-2")
                      .children(
                        uiBadge(h, s.plan, "secondary"),
                        uiBadge(h, s.freeTier ? "Free tier on" : "Payment required", "default"),
                        s.limitOverride && uiBadge(h, "Limit override on", "default"),
                      ),
                  ),
                s.lastLimitOverrideChange !== null &&
                  h.p
                    .class("mt-2 text-xs text-muted-foreground")
                    .children(
                      `Last limit override change (${s.lastLimitOverrideChange.limitOverride ? "granted" : "revoked"}): ${s.lastLimitOverrideChange.reason} · ${s.lastLimitOverrideChange.by} · ${DateTime.formatIso(s.lastLimitOverrideChange.at)}`,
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
                  s.limitOverride
                    ? uiButton(h, {
                        disabled: model.submitting,
                        onPress: StaffBillingCustomerMsg.ClickedRevokeLimitOverride(),
                        size: "sm",
                        variant: "outline",
                      }).children("Revoke limit override")
                    : uiButton(h, {
                        disabled: model.submitting,
                        onPress: StaffBillingCustomerMsg.ClickedGrantLimitOverride(),
                        size: "sm",
                        variant: "outline",
                      }).children("Grant limit override"),
                ),
                h.p
                  .class("mt-2 text-xs text-muted-foreground")
                  .children(
                    "Limit override lifts Peal limits (accounts, storage, messages, ads, automations, API rate). External-partner usage (X, Peal AI) still requires a payment method.",
                  ),
                h.p
                  .class("mt-1 text-xs text-muted-foreground")
                  .children(tr.t("Staff.actionReason.hint")),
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
    initialCustomerId: Schema.optionalKey(Schema.String),
    locale: LocaleSchema,
  }),
  queries: {
    overrides: {
      args: () => ({ key: "active" as const }),
      query: BillingStaffUI.LimitOverrides,
    },
    problems: {
      args: () => ({ key: "open" as const }),
      query: BillingStaffUI.CreditProblems,
    },
  },
}).make({
  init: ($) => {
    const initial = queryOf($.props.initialCustomerId) ?? null;

    return {
      activeCustomerId: initial,
      draftCustomerId: initial ?? "",
      failure: null,
      lastProblemKey: null,
      reason: "",
      refundId: "",
      submitting: false,
      validationError: null,
    };
  },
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
    ClickedInspectCustomer: ($, { customerId }) =>
      $.evolve({ activeCustomerId: customerId, draftCustomerId: customerId }),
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
      const next = queryOf($.model.draftCustomerId);

      return next === undefined ? $.model : $.evolve({ activeCustomerId: next });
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
        h.div.class("mb-2 flex flex-wrap items-center justify-between gap-2").children(
          h.h2.class("text-sm font-medium text-foreground").children("Active limit overrides"),
          uiLinkButton(h, {
            href: localizePath("/admin/rate-limits", h.props.locale),
            size: "xs",
            variant: "ghost",
          }).children("API rate overrides"),
        ),
        h.p
          .class("mb-3 text-xs text-muted-foreground")
          .children(
            "Paying workspaces with Peal limits waived. External-partner usage (X, Peal AI) still requires a payment method.",
          ),
        Option.match(AsyncResult.value(h.queries.overrides), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.overrides)
              ? staffReadFailureAlert(h, h.queries.overrides, {
                  locale: h.props.locale,
                  tr,
                })
              : uiSkeleton(h, "h-16 w-full"),
          onSome: (snap) => {
            const entries = Object.entries(
              Option.match(snap.state, {
                onNone: () => ({}),
                onSome: (s) => s.overrides,
              }),
            ).toSorted(
              ([, a], [, b]) => DateTime.toEpochMillis(b.at) - DateTime.toEpochMillis(a.at),
            );

            return entries.length === 0
              ? uiEmptyState(h, {
                  illustration: emptyBillingIllustration(h),
                  title: "No active limit overrides",
                })
              : uiListFrame(
                  h,
                  ...entries.map(([customerId, override]) =>
                    h.div
                      .key(customerId)
                      .class("flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs")
                      .children(
                        h.div
                          .class("flex flex-col gap-0.5")
                          .children(
                            h.span.class("font-mono text-foreground").children(customerId),
                            h.span
                              .class("text-muted-foreground")
                              .children(
                                `${override.reason} · ${override.by} · ${DateTime.formatIso(override.at)}`,
                              ),
                          ),
                        uiButton(h, {
                          onPress: StaffBillingMsg.ClickedInspectCustomer({ customerId }),
                          size: "xs",
                          variant: "outline",
                        }).children("Inspect"),
                      ),
                  ),
                );
          },
        }),
      ),
      uiCard(h).children(
        h.h2.class("mb-3 text-sm font-medium text-foreground").children("Open credit problems"),
        model.validationError !== null &&
          uiAlert(h, { description: model.validationError, variant: "destructive" }),
        model.failure !== null &&
          staffCommandFailureAlert(h, model.failure, {
            locale: h.props.locale,
            onRetry: (commandId) => StaffBillingMsg.ClickedRetryCommand({ commandId }),
            tr,
          }),
        h.div.class("mb-2 grid grid-cols-1 gap-2 sm:grid-cols-2").children(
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
        h.p.class("mb-3 text-xs text-muted-foreground").children(tr.t("Staff.actionReason.hint")),
        Option.match(AsyncResult.value(h.queries.problems), {
          onNone: () =>
            AsyncResult.isFailure(h.queries.problems)
              ? staffReadFailureAlert(h, h.queries.problems, {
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
              ? uiEmptyState(h, {
                  illustration: emptyBillingIllustration(h),
                  title: "No open credit problems",
                })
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
        staffCommandFailureAlert(h, model.failure, {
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
        h.p.class("mt-2 text-xs text-muted-foreground").children(tr.t("Staff.actionReason.hint")),
      ),
      Option.match(AsyncResult.value(h.queries.openRequests), {
        onNone: () =>
          AsyncResult.isFailure(h.queries.openRequests)
            ? staffReadFailureAlert(h, h.queries.openRequests, {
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
            ? uiEmptyState(h, {
                illustration: emptyBillingIllustration(h),
                title: "No open contract requests",
              })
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
