import { Option, Schema } from "effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Command, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { KeyRound, ShieldAlert, Sparkles } from "lucide";
import { rateCard } from "peal-contract/rate-card";
import { CalendarMonth, periodId } from "peal-domain-billing/Period/Period.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { cx } from "peal-ui/effect/cx";
import { icon } from "peal-ui/effect/icon";
import { uiDialog } from "peal-ui/effect/overlays";
import { uiAlert, uiBadge, uiButton, uiInput, uiLinkButton } from "peal-ui/effect/primitives";
import { AssistantUI, BillingUI } from "#api/domain-ui.ts";
import { commandFailureAlert } from "#api/ui-errors.ts";
import { CurrentCalendarDayQuery, ShowToastCommand } from "#app-context.ts";
import {
  dollarsInputOfCents,
  exhaustCapPresetsCents,
  formatUsdCents,
  formatUsdExactCents,
  formatWholeCount,
  meterSummaryOf,
  nextResetIsoDateOf,
  peakAccountsOf,
} from "#billing/usage-summary.ts";
import { createTranslator } from "#i18n/translator.ts";
import { localizePath } from "#routes.ts";

/** Why billing refused an AI request or image generation. */
export const UsageRefusedReasonSchema = Schema.Literals([
  "paymentMethodRequired",
  "spendCapReached",
  "thresholdReached",
]);

export type UsageRefusedReason = typeof UsageRefusedReasonSchema.Type;

/** Which AI meter was exhausted. */
export const AssistantMeterSchema = Schema.Literals(["assistantRequests", "assistantImages"]);

export type AssistantMeter = typeof AssistantMeterSchema.Type;

/** Extracts a typed `UsageRefusedReason` from a server error payload when present. */
export const usageRefusalReasonOf = (raw: unknown): UsageRefusedReason | null => {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }

  const tag = "_tag" in raw && typeof raw._tag === "string" ? raw._tag : null;

  if (tag !== "UsageRefused") {
    return null;
  }

  const reason = "reason" in raw ? raw.reason : null;
  const decoded = Schema.decodeUnknownOption(UsageRefusedReasonSchema)(reason);

  return Option.getOrNull(decoded);
};

// ---------------------------------------------------------------------------
// Subtle Remaining-Quota Indicator for AI Assistant panels
// ---------------------------------------------------------------------------

const AssistantQuotaBadgeInner = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "AssistantQuotaBadgeInner",
  props: Schema.Struct({
    customerId: WorkspaceId,
    locale: Schema.Literals(["en", "fr"]),
    meter: AssistantMeterSchema,
    month: CalendarMonth,
    workspaceId: WorkspaceId,
  }),
  queries: {
    accountDays: {
      args: ({ props }) => ({ key: periodId(props.customerId, props.month) }),
      query: BillingUI.AccountDays,
    },
    providers: {
      args: ({ props }) => ({ key: props.workspaceId }),
      query: AssistantUI.Providers,
    },
    standing: {
      args: ({ props }) => ({ key: props.customerId }),
      query: BillingUI.Standing,
    },
    usage: {
      args: ({ props }) => ({ key: periodId(props.customerId, props.month) }),
      query: BillingUI.Usage,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const tr = createTranslator(h.props.locale);
    const providersState = Option.flatMap(
      AsyncResult.value(h.queries.providers),
      (snap) => snap.state,
    );
    const standingState = Option.flatMap(
      AsyncResult.value(h.queries.standing),
      (snap) => snap.state,
    );
    const usageState = Option.flatMap(AsyncResult.value(h.queries.usage), (snap) => snap.state);
    const accountDaysState = Option.flatMap(
      AsyncResult.value(h.queries.accountDays),
      (snap) => snap.state,
    );

    const targetUse = h.props.meter === "assistantImages" ? "image" : "text";
    const hasOwnProvider =
      Option.isSome(providersState) && providersState.value.choices[targetUse] !== undefined;

    if (hasOwnProvider) {
      return h.a
        .attr("href", localizePath(`/${h.props.workspaceId}/settings/assistant`, h.props.locale))
        .class(
          "inline-flex items-center gap-1 rounded-full border border-border bg-surface-2 px-2 py-0.5 text-ui-xs text-ink-secondary transition-colors hover:text-foreground",
        )
        .children(icon(h, KeyRound, "size-3"), tr.t("Assistant.quota.byokBadge"));
    }

    if (Option.isNone(standingState)) {
      return h.span.class("hidden");
    }

    const standing = standingState.value.standing;
    const hasPaymentMethod = standing !== "free";
    const usageHref = localizePath(`/${h.props.workspaceId}/usage`, h.props.locale);
    const billingHref = localizePath(`/${h.props.workspaceId}/billing`, h.props.locale);

    if (!hasPaymentMethod) {
      return h.a
        .attr("href", billingHref)
        .class(
          "inline-flex items-center gap-1 rounded-full border border-border bg-surface-2 px-2 py-0.5 text-ui-xs text-ink-tertiary transition-colors hover:text-foreground",
        )
        .children(tr.t("Assistant.quota.freeIndicator"));
    }

    const connected = standingState.value.connected;
    const peak = peakAccountsOf(
      connected,
      Option.isSome(accountDaysState) ? accountDaysState.value.peaks : undefined,
    );
    const meterCount = Option.isSome(usageState)
      ? usageState.value.meters[h.props.meter]
      : { billed: 0, charge: 0, used: 0 };
    const summary = meterSummaryOf({
      billed: meterCount.billed,
      chargeCents: meterCount.charge,
      hasPaymentMethod: true,
      meter: h.props.meter,
      peakAccounts: peak,
      used: meterCount.used,
    });
    const capCents =
      standingState.value.spendCaps.assistant ?? rateCard.meters.assistantRequests.ceiling ?? 0;

    const toneClass =
      summary.remaining === 0 && capCents === 0
        ? "border-destructive/40 bg-destructive/10 text-destructive"
        : summary.percent >= 80
          ? "border-warning/40 bg-warning/10 text-warning"
          : "border-border bg-surface-2 text-ink-secondary hover:text-foreground";

    return h.a
      .attr("href", usageHref)
      .class(
        cx(
          "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-ui-xs transition-colors",
          toneClass,
        ),
      )
      .children(
        tr.t(
          h.props.meter === "assistantImages"
            ? "Assistant.quota.imagesLeft"
            : "Assistant.quota.requestsLeft",
          {
            included: formatWholeCount(h.props.locale, summary.included),
            remaining: formatWholeCount(h.props.locale, summary.remaining),
          },
        ),
      );
  },
});

export const AssistantQuotaIndicator = Html.component({
  message: UiSchema.TaggedEnum({}),
  model: Schema.Struct({}),
  name: "AssistantQuotaIndicator",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    meter: AssistantMeterSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    billed: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: BillingUI.Billed,
    },
    prices: {
      args: () => ({ input: {} }),
      query: BillingUI.Prices,
    },
    today: {
      args: () => ({}),
      query: CurrentCalendarDayQuery,
    },
  },
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const prices = AsyncResult.value(h.queries.prices);

    if (Option.isNone(prices) || prices.value._tag !== "Metered") {
      return h.span.class("hidden");
    }

    const wsId = WorkspaceId.make(h.props.workspaceId);
    const customerId = Option.match(AsyncResult.value(h.queries.billed), {
      onNone: () => wsId,
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => wsId,
          onSome: (s) => s.customerId ?? wsId,
        }),
    });
    const month = Option.match(AsyncResult.value(h.queries.today), {
      onNone: () => CalendarMonth.make("2026-12"),
      onSome: (day) => CalendarMonth.make(String(day).slice(0, 7)),
    });

    return AssistantQuotaBadgeInner(h, {
      key: `ai-quota-badge-${customerId}-${h.props.meter}-${month}`,
      props: {
        customerId,
        locale: h.props.locale,
        meter: h.props.meter,
        month,
        workspaceId: wsId,
      },
    });
  },
});

// ---------------------------------------------------------------------------
// Transparent AI Quota Exhausted Modal
// ---------------------------------------------------------------------------

const ExhaustedDialogMsg = UiSchema.TaggedEnum({
  CapFailed: { failure: BillingUI.SetSpendCap.error },
  CapSaved: {},
  ChangedCustomCap: { value: Schema.String },
  ClickedClose: {},
  ClickedPreset: { cents: Schema.Int },
  ClickedRetryCap: { commandId: Schema.String },
  SubmittedCap: {},
});

export const AiQuotaExhaustedEvent = UiSchema.TaggedEnum({
  CapSavedAndRetry: {},
  Closed: {},
});

export const AiQuotaExhaustedDialogInner = Html.component({
  events: AiQuotaExhaustedEvent,
  message: ExhaustedDialogMsg,
  model: Schema.Struct({
    customDollars: Schema.String,
    failure: Schema.NullOr(BillingUI.SetSpendCap.error),
    lastCapCents: Schema.NullOr(Schema.Int),
    saving: Schema.Boolean,
    selectedCents: Schema.Int,
  }),
  name: "AiQuotaExhaustedDialogInner",
  props: Schema.Struct({
    customerId: WorkspaceId,
    locale: Schema.Literals(["en", "fr"]),
    meter: AssistantMeterSchema,
    month: CalendarMonth,
    open: Schema.Boolean,
    reason: UsageRefusedReasonSchema,
    workspaceId: WorkspaceId,
  }),
  queries: {
    accountDays: {
      args: ({ props }) => ({ key: periodId(props.customerId, props.month) }),
      query: BillingUI.AccountDays,
    },
    standing: {
      args: ({ props }) => ({ key: props.customerId }),
      query: BillingUI.Standing,
    },
    usage: {
      args: ({ props }) => ({ key: periodId(props.customerId, props.month) }),
      query: BillingUI.Usage,
    },
  },
}).make({
  init: () => ({
    customDollars: dollarsInputOfCents(1000),
    failure: null,
    lastCapCents: null,
    saving: false,
    selectedCents: 1000,
  }),
  update: {
    CapFailed: ($, { failure }) => $.evolve({ failure, saving: false }),
    CapSaved: ($) => {
      const tr = createTranslator($.props.locale);

      return $.evolve({
        failure: null,
        lastCapCents: null,
        saving: false,
      })
        .emit(AiQuotaExhaustedEvent.CapSavedAndRetry())
        .run(
          ShowToastCommand.make({
            id: "ai-quota-cap-saved",
            title: tr.t("Assistant.exhausted.capSavedToast"),
            type: "success",
          }).pipe(Command.asNoop),
        );
    },
    ChangedCustomCap: ($, { value }) => {
      const parsed = Number.parseFloat(value.trim());
      const cents = Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : 0;

      return $.evolve({ customDollars: value, failure: null, selectedCents: cents });
    },
    ClickedClose: ($) => $.emit(AiQuotaExhaustedEvent.Closed()),
    ClickedPreset: ($, { cents }) =>
      $.evolve({
        customDollars: dollarsInputOfCents(cents),
        failure: null,
        selectedCents: cents,
      }),
    ClickedRetryCap: ($, { commandId }) => {
      if ($.model.saving || $.model.lastCapCents === null) {
        return $.model;
      }

      return $.evolve({ failure: null, saving: true }).run(
        BillingUI.SetSpendCap.make({
          commandId,
          input: {
            cents: $.model.lastCapCents,
            customerId: $.props.customerId,
            group: "assistant",
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ExhaustedDialogMsg.CapFailed({ failure }),
            onSuccess: () => ExhaustedDialogMsg.CapSaved(),
          }),
        ),
      );
    },
    SubmittedCap: ($) => {
      if ($.model.saving) {
        return $.model;
      }

      const parsed = Number.parseFloat($.model.customDollars.trim());

      if (!Number.isFinite(parsed) || parsed <= 0) {
        return $.model;
      }

      const cents = Math.round(parsed * 100);

      return $.evolve({ failure: null, lastCapCents: cents, saving: true }).run(
        BillingUI.SetSpendCap.make({
          input: {
            cents,
            customerId: $.props.customerId,
            group: "assistant",
          },
        }).pipe(
          Command.match({
            onFailure: (failure) => ExhaustedDialogMsg.CapFailed({ failure }),
            onSuccess: () => ExhaustedDialogMsg.CapSaved(),
          }),
        ),
      );
    },
  },
  view: (h, model) => {
    const tr = createTranslator(h.props.locale);
    const standingState = Option.flatMap(
      AsyncResult.value(h.queries.standing),
      (snap) => snap.state,
    );
    const usageState = Option.flatMap(AsyncResult.value(h.queries.usage), (snap) => snap.state);
    const accountDaysState = Option.flatMap(
      AsyncResult.value(h.queries.accountDays),
      (snap) => snap.state,
    );

    const standing = Option.isSome(standingState) ? standingState.value.standing : "free";
    const hasPaymentMethod = standing !== "free";
    const connected = Option.isSome(standingState) ? standingState.value.connected : 0;
    const peak = peakAccountsOf(
      connected,
      Option.isSome(accountDaysState) ? accountDaysState.value.peaks : undefined,
    );
    const meterCount = Option.isSome(usageState)
      ? usageState.value.meters[h.props.meter]
      : { billed: 0, charge: 0, used: 0 };
    const summary = meterSummaryOf({
      billed: meterCount.billed,
      chargeCents: meterCount.charge,
      hasPaymentMethod,
      meter: h.props.meter,
      peakAccounts: peak,
      used: meterCount.used,
    });

    const resetDate = nextResetIsoDateOf(h.props.month);
    const billingHref = localizePath(`/${h.props.workspaceId}/billing`, h.props.locale);
    const assistantSettingsHref = localizePath(
      `/${h.props.workspaceId}/settings/assistant`,
      h.props.locale,
    );
    const isPaymentRequired = h.props.reason === "paymentMethodRequired";
    const isThresholdReached = h.props.reason === "thresholdReached";

    const headline = isPaymentRequired
      ? tr.t("Assistant.exhausted.paymentTitle")
      : h.props.meter === "assistantImages"
        ? tr.t("Assistant.exhausted.imagesTitle", {
            included: formatWholeCount(h.props.locale, summary.included),
          })
        : tr.t("Assistant.exhausted.requestsTitle", {
            included: formatWholeCount(h.props.locale, summary.included),
          });

    const subtitle = isPaymentRequired
      ? tr.t("Assistant.exhausted.paymentDescription", {
          imagesPerAccount: rateCard.meters.assistantImages.allowance,
          requestsPerAccount: rateCard.meters.assistantRequests.allowance,
        })
      : tr.t("Assistant.exhausted.pausedDescription", { resetDate });

    const ratesNote = tr.t("Assistant.exhausted.ratesNote", {
      imagePrice: formatUsdExactCents(
        h.props.locale,
        rateCard.prices.usd.meters.assistantImages.cents,
      ),
      requestPrice: formatUsdExactCents(
        h.props.locale,
        rateCard.prices.usd.meters.assistantRequests.cents,
      ),
    });

    const parsedInput = Number.parseFloat(model.customDollars.trim());
    const canSubmitCap = Number.isFinite(parsedInput) && parsedInput > 0;

    return uiDialog(h, {
      closeLabel: tr.t("Assistant.close"),
      content: h.div.class("flex flex-col gap-4").children(
        model.failure !== null &&
          commandFailureAlert(h, model.failure, {
            locale: h.props.locale,
            onRetry: (commandId) => ExhaustedDialogMsg.ClickedRetryCap({ commandId }),
            tr,
            workspaceId: h.props.workspaceId,
          }),
        h.div
          .class("hairline rounded-card flex items-start gap-3 bg-surface-2/60 px-3.5 py-3")
          .children(
            icon(h, ShieldAlert, "mt-0.5 size-4 shrink-0 text-brand"),
            h.div
              .class("flex flex-col gap-1")
              .children(
                h.p.class("text-ui font-medium text-foreground").children(headline),
                h.p.class("text-ui-xs leading-relaxed text-ink-secondary").children(subtitle),
              ),
          ),

        // Option 1: Inline AI spend cap (when spendCapReached) or Billing link (when paymentMethodRequired/thresholdReached)
        !isPaymentRequired && !isThresholdReached
          ? h.form
              .on("submit", () => ExhaustedDialogMsg.SubmittedCap(), { preventDefault: true })
              .class("hairline rounded-card flex flex-col gap-3 bg-surface-1 p-3.5")
              .children(
                h.div
                  .class("flex items-center justify-between gap-2")
                  .children(
                    h.span
                      .class("text-ui font-medium text-foreground")
                      .children(tr.t("Assistant.exhausted.optionCapTitle")),
                    uiBadge(h, tr.t("Assistant.exhausted.optionCapBadge"), "brand"),
                  ),
                h.p.class("text-ui-xs leading-relaxed text-ink-tertiary").children(ratesNote),
                h.div.class("flex flex-wrap items-center gap-1.5").children(
                  ...exhaustCapPresetsCents.map((presetCents) =>
                    uiButton(h, {
                      disabled: model.saving,
                      onPress: ExhaustedDialogMsg.ClickedPreset({ cents: presetCents }),
                      size: "xs",
                      variant: model.selectedCents === presetCents ? "brand" : "outline",
                    })
                      .key(`exhaust-preset-${String(presetCents)}`)
                      .children(formatUsdCents(h.props.locale, presetCents)),
                  ),
                  h.div.class("w-24 shrink-0").children(
                    uiInput(h, {
                      ariaLabel: tr.t("Assistant.exhausted.customCapLabel"),
                      onUpdate: (value) => ExhaustedDialogMsg.ChangedCustomCap({ value }),
                      placeholder: "10",
                      size: "xs",
                      type: "number",
                      value: model.customDollars,
                    }),
                  ),
                ),
                h.div.class("flex items-center justify-end").children(
                  uiButton(h, {
                    disabled: model.saving || !canSubmitCap,
                    size: "sm",
                    type: "submit",
                    variant: "brand",
                  }).children(
                    icon(h, Sparkles, "size-3.5"),
                    model.saving
                      ? tr.t("Assistant.exhausted.savingCap")
                      : tr.t("Assistant.exhausted.saveAndRetry"),
                  ),
                ),
              )
          : uiAlert(h, {
              description: isThresholdReached
                ? tr.t("Assistant.exhausted.thresholdDescription")
                : tr.t("Assistant.exhausted.paymentCtaDescription"),
              variant: "default",
            }),

        // Option 2: Connect your own API key (BYOK — $0 Peal cost)
        h.div
          .class(
            "hairline rounded-card flex flex-wrap items-center justify-between gap-3 bg-surface-1 px-3.5 py-3 sm:flex-nowrap",
          )
          .children(
            h.div
              .class("flex min-w-0 flex-col gap-0.5")
              .children(
                h.span
                  .class("text-ui font-medium text-foreground")
                  .children(tr.t("Assistant.exhausted.optionByokTitle")),
                h.span
                  .class("text-ui-xs text-ink-tertiary")
                  .children(tr.t("Billing.byok.description")),
              ),
            h.div.class("shrink-0").children(
              uiLinkButton(h, {
                href: assistantSettingsHref,
                size: "xs",
                variant: "outline",
              }).children(
                icon(h, KeyRound, "size-3.5"),
                tr.t("Assistant.exhausted.optionByokAction"),
              ),
            ),
          ),
      ),
      description: tr.t("Assistant.exhausted.dialogSubtitle"),
      footer: h.div.class("flex flex-wrap items-center justify-end gap-2").children(
        uiButton(h, {
          onPress: ExhaustedDialogMsg.ClickedClose(),
          size: "sm",
          variant: "ghost",
        }).children(tr.t("Assistant.close")),
        (isPaymentRequired || isThresholdReached) &&
          uiLinkButton(h, {
            href: billingHref,
            size: "sm",
            variant: "brand",
          }).children(
            isPaymentRequired
              ? tr.t("Assistant.exhausted.addPaymentMethod")
              : tr.t("Billing.current.manage"),
          ),
      ),
      key: `ai-quota-exhausted-${h.props.meter}-${h.props.reason}`,
      onClose: () => ExhaustedDialogMsg.ClickedClose(),
      open: h.props.open,
      title: tr.t("Assistant.exhausted.dialogTitle"),
    });
  },
});

export const AiQuotaExhaustedDialog = Html.component({
  events: AiQuotaExhaustedEvent,
  message: UiSchema.TaggedEnum({
    ForwardedCapSavedAndRetry: {},
    ForwardedClose: {},
  }),
  model: Schema.Struct({}),
  name: "AiQuotaExhaustedDialog",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    meter: AssistantMeterSchema,
    open: Schema.Boolean,
    reason: UsageRefusedReasonSchema,
    workspaceId: Schema.String,
  }),
  queries: {
    billed: {
      args: ({ props }) => ({ key: WorkspaceId.make(props.workspaceId) }),
      query: BillingUI.Billed,
    },
    today: {
      args: () => ({}),
      query: CurrentCalendarDayQuery,
    },
  },
}).make({
  init: () => ({}),
  update: {
    ForwardedCapSavedAndRetry: ($) => $.emit(AiQuotaExhaustedEvent.CapSavedAndRetry()),
    ForwardedClose: ($) => $.emit(AiQuotaExhaustedEvent.Closed()),
  },
  view: (h) => {
    if (!h.props.open) {
      return h.span.class("hidden");
    }

    const wsId = WorkspaceId.make(h.props.workspaceId);
    const customerId = Option.match(AsyncResult.value(h.queries.billed), {
      onNone: () => wsId,
      onSome: (snap) =>
        Option.match(snap.state, {
          onNone: () => wsId,
          onSome: (s) => s.customerId ?? wsId,
        }),
    });
    const month = Option.match(AsyncResult.value(h.queries.today), {
      onNone: () => CalendarMonth.make("2026-12"),
      onSome: (day) => CalendarMonth.make(String(day).slice(0, 7)),
    });

    return AiQuotaExhaustedDialogInner(h, {
      key: `ai-quota-exhausted-inner-${customerId}-${h.props.meter}-${month}`,
      onEmit: (event) =>
        event._tag === "CapSavedAndRetry"
          ? { _tag: "ForwardedCapSavedAndRetry" as const }
          : { _tag: "ForwardedClose" as const },
      props: {
        customerId,
        locale: h.props.locale,
        meter: h.props.meter,
        month,
        open: h.props.open,
        reason: h.props.reason,
        workspaceId: wsId,
      },
    });
  },
});
