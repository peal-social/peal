import { DateTime, Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { ContractRequestId } from "peal-domain-billing/Contract/ContractRequest.id";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { emptyBillingIllustration } from "peal-ui/effect/empty-illustrations";
import {
  uiAlert,
  uiBadge,
  uiButton,
  uiEmptyState,
  uiLinkButton,
  uiSkeleton,
} from "peal-ui/effect/primitives";
import { uiWidgetCard } from "peal-ui/effect/workspace/widget-card";
import { BillingStaffUI } from "#api/domain-ui.ts";
import { ShowToastCommand } from "#app-context.ts";
import { createTranslator } from "#i18n/translator.ts";
import { StaffLocaleSchema as LocaleSchema } from "#pages/staff/shell.ts";
import { localizePath } from "#routes.ts";
import { staffCommandFailureAlert, staffReadFailureAlert } from "#staff/errors.ts";
import {
  staffCardStatus,
  staffFieldRow,
  staffHint,
  staffPage,
  staffRow,
  staffRowTitleId,
  staffRows,
  staffSearchForm,
  staffTextField,
} from "#staff/layout.ts";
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
              uiWidgetCard(
                h,
                {
                  controls: [
                    staffCardStatus(
                      h,
                      uiBadge(h, s.plan, "secondary"),
                      uiBadge(h, s.freeTier ? "Free tier on" : "Payment required", "default"),
                      s.limitOverride && uiBadge(h, "Limit override on", "default"),
                    ),
                  ],
                  title: h.props.customerId,
                  titleMono: true,
                },
                s.lastLimitOverrideChange !== null &&
                  staffHint(
                    h,
                    `Last limit override change (${s.lastLimitOverrideChange.limitOverride ? "granted" : "revoked"}): ${s.lastLimitOverrideChange.reason} · ${s.lastLimitOverrideChange.by} · ${DateTime.formatIso(s.lastLimitOverrideChange.at)}`,
                  ),
                h.div.class("flex flex-wrap items-end gap-2").children(
                  staffTextField(h, {
                    className: "min-w-52 flex-1",
                    id: "staff-billing-reason",
                    label: "Reason",
                    onUpdate: (value) => StaffBillingCustomerMsg.ChangedReason({ value }),
                    value: model.reason,
                  }),
                  s.freeTier
                    ? uiButton(h, {
                        disabled: model.submitting,
                        onPress: StaffBillingCustomerMsg.ClickedRequirePayment(),
                        size: "default",
                        variant: "destructive",
                      }).children("Require payment method")
                    : uiButton(h, {
                        disabled: model.submitting,
                        onPress: StaffBillingCustomerMsg.ClickedRestoreFreeTier(),
                        size: "default",
                      }).children("Restore free tier"),
                  s.limitOverride
                    ? uiButton(h, {
                        disabled: model.submitting,
                        onPress: StaffBillingCustomerMsg.ClickedRevokeLimitOverride(),
                        size: "default",
                        variant: "outline",
                      }).children("Revoke limit override")
                    : uiButton(h, {
                        disabled: model.submitting,
                        onPress: StaffBillingCustomerMsg.ClickedGrantLimitOverride(),
                        size: "default",
                        variant: "outline",
                      }).children("Grant limit override"),
                ),
                h.div
                  .class("flex flex-col gap-1")
                  .children(
                    staffHint(
                      h,
                      "Limit override lifts Peal limits (accounts, storage, messages, ads, automations, API rate). External-partner usage (X, Peal AI) still requires a payment method.",
                    ),
                    staffHint(h, tr.t("Staff.actionReason.hint")),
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

    return staffPage(
      h,
      {},
      staffSearchForm(h, {
        id: "staff-customer-id",
        label: "Paying workspace ID",
        onSubmit: StaffBillingMsg.SubmittedLookup(),
        onUpdate: (value) => StaffBillingMsg.ChangedCustomerId({ value }),
        placeholder: "ws_...",
        submitLabel: tr.t("Staff.search.submit"),
        value: model.draftCustomerId,
      }),
      model.activeCustomerId !== null &&
        StaffBillingCustomerPanel(h, {
          key: `staff-billing-${model.activeCustomerId}`,
          props: { customerId: model.activeCustomerId, locale: h.props.locale },
        }),
      uiWidgetCard(
        h,
        {
          menu: uiLinkButton(h, {
            href: localizePath("/admin/rate-limits", h.props.locale),
            size: "xs",
            variant: "ghost",
          }).children("API rate overrides"),
          title: "Active limit overrides",
        },
        staffHint(
          h,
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
              : staffRows(
                  h,
                  { ariaLabel: "Active limit overrides", inCard: true },
                  ...entries.map(([customerId, override]) =>
                    staffRow(h, {
                      key: customerId,
                      sub: `${override.reason} · ${override.by} · ${DateTime.formatIso(override.at)}`,
                      title: customerId,
                      titleId: staffRowTitleId("staff-override", customerId),
                      titleIsId: true,
                      trailing: uiButton(h, {
                        onPress: StaffBillingMsg.ClickedInspectCustomer({ customerId }),
                        size: "xs",
                        variant: "outline",
                      })
                        .attr("aria-describedby", staffRowTitleId("staff-override", customerId))
                        .children("Inspect"),
                    }),
                  ),
                );
          },
        }),
      ),
      uiWidgetCard(
        h,
        { title: "Open credit problems" },
        model.validationError !== null &&
          uiAlert(h, { description: model.validationError, variant: "destructive" }),
        model.failure !== null &&
          staffCommandFailureAlert(h, model.failure, {
            locale: h.props.locale,
            onRetry: (commandId) => StaffBillingMsg.ClickedRetryCommand({ commandId }),
            tr,
          }),
        h.div.class("flex flex-col gap-1.5").children(
          staffFieldRow(
            h,
            2,
            staffTextField(h, {
              id: "staff-settle-reason",
              label: "Settlement reason",
              onUpdate: (value) => StaffBillingMsg.ChangedReason({ value }),
              value: model.reason,
            }),
            staffTextField(h, {
              id: "staff-settle-refund",
              label: "Refund ID (optional)",
              onUpdate: (value) => StaffBillingMsg.ChangedRefundId({ value }),
              value: model.refundId,
            }),
          ),
          staffHint(h, tr.t("Staff.actionReason.hint")),
        ),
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
              : staffRows(
                  h,
                  { ariaLabel: "Open credit problems", inCard: true },
                  ...entries.map(([key, problem]) =>
                    staffRow(h, {
                      key,
                      sub: `${problem.kind} · ${String(problem.amount)} ${problem.currency} · ${problem.reference}`,
                      title: key,
                      titleId: staffRowTitleId("staff-problem", key),
                      titleIsId: true,
                      trailing: uiButton(h, {
                        disabled: model.submitting,
                        onPress: StaffBillingMsg.ClickedSettle({ problemKey: key }),
                        size: "xs",
                        variant: "outline",
                      })
                        .attr("aria-describedby", staffRowTitleId("staff-problem", key))
                        .children("Settle"),
                    }),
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

    return staffPage(
      h,
      {},
      model.validationError !== null &&
        uiAlert(h, { description: model.validationError, variant: "destructive" }),
      model.failure !== null &&
        staffCommandFailureAlert(h, model.failure, {
          locale: h.props.locale,
          onRetry: (commandId) => StaffContractsMsg.ClickedRetryCommand({ commandId }),
          tr,
        }),
      h.div.class("flex flex-col gap-1.5").children(
        staffFieldRow(
          h,
          2,
          staffTextField(h, {
            id: "staff-contract-customer",
            label: "Paying workspace ID (for Apply)",
            onUpdate: (value) => StaffContractsMsg.ChangedCustomerId({ value }),
            value: model.customerId,
          }),
          staffTextField(h, {
            id: "staff-contract-reason",
            label: "Staff reason",
            onUpdate: (value) => StaffContractsMsg.ChangedReason({ value }),
            value: model.reason,
          }),
        ),
        staffHint(h, tr.t("Staff.actionReason.hint")),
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
            : staffRows(
                h,
                { ariaLabel: tr.t("Staff.nav.contractRequests") },
                ...entries.map(([id, req]) =>
                  staffRow(h, {
                    key: id,
                    sub: `Waiting: ${req.waiting} · Received ${DateTime.formatIso(req.receivedAt)}`,
                    title: `${req.kind} · ${id}`,
                    titleId: staffRowTitleId("staff-contract", id),
                    // Apply and Close keep their 8px apart.
                    trailing: h.div.class("flex items-center gap-2").children(
                      uiButton(h, {
                        disabled: model.submitting,
                        onPress: StaffContractsMsg.ClickedApply({ requestId: id }),
                        size: "xs",
                      })
                        .attr("aria-describedby", staffRowTitleId("staff-contract", id))
                        .children("Apply"),
                      uiButton(h, {
                        disabled: model.submitting,
                        onPress: StaffContractsMsg.ClickedClose({ requestId: id }),
                        size: "xs",
                        variant: "outline",
                      })
                        .attr("aria-describedby", staffRowTitleId("staff-contract", id))
                        .children("Close"),
                    ),
                  }),
                ),
              );
        },
      }),
    );
  },
});
