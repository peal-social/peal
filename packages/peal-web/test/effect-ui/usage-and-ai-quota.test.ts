import { describe, expect, it } from "@effect/vitest";
import { Effect, Option } from "effect";
import { Component } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { rateCard } from "peal-contract/rate-card";
import { CalendarMonth } from "peal-domain-billing/Period/Period.id";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { BillingUI } from "#api/domain-ui.ts";
import { ShowToastCommand } from "#app-context.ts";
import {
  AiQuotaExhaustedDialogInner,
  AiQuotaExhaustedEvent,
  AssistantQuotaIndicator,
  usageRefusalReasonOf,
} from "#assistant/quota-exhausted-dialog.ts";
import {
  daysUntilResetOf,
  estimatedAccountChargeCents,
  meterSummaryOf,
  peakAccountsOf,
  storageAllowanceOf,
} from "#billing/usage-summary.ts";
import { BillingCustomerPanel } from "#pages/billing-notifications-studio.ts";
import { UsageCustomerPanel, UsagePage } from "#pages/usage.ts";

const wsId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");
const origin = "https://app.example.com";

const zeroMeter = { billed: 0, charge: 0, forgiven: 0, reports: 0, used: 0 };

describe("usage-summary helpers", () => {
  it("computes monotonic peak accounts, per-account AI allowances, 100-account cap, and reset days", () => {
    expect(peakAccountsOf(2, { "2026-12-01": 5, "2026-12-05": 3 })).toBe(5);
    expect(daysUntilResetOf("2026-12-20")).toBe(12);
    expect(daysUntilResetOf("2026-12-31")).toBe(1);
    expect(storageAllowanceOf(4, true)).toBe(4 * rateCard.storage.perAccount);
    expect(storageAllowanceOf(0, true)).toBe(rateCard.storage.minimum);
    expect(storageAllowanceOf(2, false)).toBe(rateCard.storage.withoutPaymentMethod);
    expect(estimatedAccountChargeCents(300)).toBe(3200);

    const reqSummary = meterSummaryOf({
      billed: 0,
      chargeCents: 0,
      hasPaymentMethod: true,
      meter: "assistantRequests",
      peakAccounts: 5,
      used: 120,
    });
    expect(reqSummary.included).toBe(500);
    expect(reqSummary.remaining).toBe(380);
    expect(reqSummary.percent).toBe(24);

    const cappedImgSummary = meterSummaryOf({
      billed: 0,
      chargeCents: 0,
      hasPaymentMethod: true,
      meter: "assistantImages",
      peakAccounts: 1000,
      used: 600,
    });
    expect(cappedImgSummary.included).toBe(600);
    expect(cappedImgSummary.remaining).toBe(0);
    expect(cappedImgSummary.percent).toBe(100);

    const freeSummary = meterSummaryOf({
      billed: 0,
      chargeCents: 0,
      hasPaymentMethod: false,
      meter: "assistantRequests",
      peakAccounts: 2,
      used: 0,
    });
    expect(freeSummary.included).toBe(0);
    expect(freeSummary.remaining).toBe(0);

    expect(usageRefusalReasonOf({ _tag: "UsageRefused", reason: "spendCapReached" })).toBe(
      "spendCapReached",
    );
    expect(usageRefusalReasonOf({ _tag: "UsageRefused", reason: "paymentMethodRequired" })).toBe(
      "paymentMethodRequired",
    );
    expect(usageRefusalReasonOf({ _tag: "Busy" })).toBeNull();
  });
});

describe("BillingCustomerPanel AI spend cap & BYOK controls", () => {
  it.effect(
    "submits SetSpendCap for assistant when clicking a quick preset and links to Usage and BYOK",
    () =>
      Effect.gen(function* () {
        const panel = yield* HtmlScene.make(BillingCustomerPanel, {
          customerId: wsId,
          locale: "en",
          month: CalendarMonth.make("2026-12"),
          origin,
          workspaceId: wsId,
        });

        panel
          .loaded("standing", {
            cursor: 1,
            state: Option.some({
              connected: 5,
              freeTier: true,
              paid: true,
              plan: "payAsYouGo" as const,
              spendCaps: { assistant: null, x: 2500 },
              standing: "payAsYouGo" as const,
              subscriptions: {},
              workspaces: 1,
            }),
          } as never)
          .loaded("usage", {
            cursor: 1,
            state: Option.some({ charge: 0 }),
          } as never)
          .loaded("requests", {
            cursor: 1,
            state: Option.some({ requests: {} }),
          } as never);

        panel
          .expect(HtmlLocator.role("link", { name: /Usage/i }))
          .toHaveAttribute("href", `/${wsId}/usage`)
          .expect(HtmlLocator.role("link", { name: /Provider settings/i }))
          .toHaveAttribute("href", `/${wsId}/settings/assistant`);

        // Click $25 preset under AI monthly spend cap.
        panel.click(Locator.attr("data-cap-preset", "assistant-2500"));

        const cmd = panel.current.pending.find(
          (entry) => entry.command.name === BillingUI.SetSpendCap.key,
        );
        expect(cmd).toBeDefined();
        expect(cmd?.command.args).toMatchObject({
          input: {
            cents: 2500,
            customerId: wsId,
            group: "assistant",
          },
        });

        panel
          .resolve(BillingUI.SetSpendCap, { _tag: "CommandDone" } as never)
          .resolve(ShowToastCommand, Component.noop);
      }),
  );
});

describe("UsagePage and UsageCustomerPanel", () => {
  it.effect(
    "renders current UTC period meters, monotonic peak allowances, and omits French consumer cancel links",
    () =>
      Effect.gen(function* () {
        const page = yield* HtmlScene.make(UsagePage, {
          locale: "en",
          workspaceId: wsId,
        });

        page
          .loaded("billed", { cursor: 1, state: Option.none() } as never)
          .loaded("today", CalendarDay.make("2026-12-20"))
          .loaded("prices", { _tag: "Metered", card: {} } as never);

        // French consumer cancel/withdraw links stay strictly on BillingPage, never on UsagePage.
        page.expect(HtmlLocator.role("link", { name: "Cancel your contract" })).toBeAbsent();

        const panel = yield* HtmlScene.make(UsageCustomerPanel, {
          customerId: wsId,
          locale: "en",
          month: CalendarMonth.make("2026-12"),
          today: "2026-12-20",
          workspaceId: wsId,
        });

        panel
          .loaded("standing", {
            cursor: 1,
            state: Option.some({
              connected: 3,
              freeTier: true,
              paid: true,
              plan: "payAsYouGo" as const,
              spendCaps: { assistant: 0, x: 2500 },
              standing: "payAsYouGo" as const,
              subscriptions: {},
              workspaces: 1,
            }),
          } as never)
          .loaded("accountDays", {
            cursor: 1,
            state: Option.some({
              accountDays: 95,
              billed: 95,
              peaks: { "2026-12-01": 5, "2026-12-20": 3 },
            }),
          } as never)
          .loaded("usage", {
            cursor: 1,
            state: Option.some({
              charge: 0,
              closed: false,
              meters: {
                assistantImages: { ...zeroMeter, used: 12 },
                assistantRequests: { ...zeroMeter, used: 240 },
                automationRuns: { ...zeroMeter, used: 310 },
                managedAds: { ...zeroMeter, used: 14 },
                outboundMessages: { ...zeroMeter, used: 1200 },
                posts: { ...zeroMeter, used: 50 },
                xApi: { ...zeroMeter, charge: 450, used: 4500 },
              },
              opened: true,
            }),
          } as never)
          .loaded("media", {
            cursor: 1,
            state: Option.some({ bytes: 2_500_000_000 }),
          } as never);

        // Peak of 5 => 500 AI requests and 30 AI images included (even though connected dropped to 3).
        panel
          .expect(Locator.text("240 of 500"))
          .toExist()
          .expect(Locator.text("12 of 30"))
          .toExist()
          .expect(Locator.text("310 of 2,000"))
          .toExist()
          .expect(Locator.text("1,200 of 10,000"))
          .toExist()
          .expect(Locator.text("14 of 500"))
          .toExist()
          .expect(Locator.text("Resets on the 1st (UTC)"))
          .toExist()
          .expect(Locator.text("$4.50 of $25.00"))
          .toExist();
      }),
  );
});

describe("AiQuotaExhaustedDialogInner and AssistantQuotaIndicator", () => {
  it.effect(
    "opens transparent exhaustion modal on spendCapReached, saves cap inline, and links to BYOK",
    () =>
      Effect.gen(function* () {
        const dialog = yield* HtmlScene.make(AiQuotaExhaustedDialogInner, {
          customerId: wsId,
          locale: "en",
          meter: "assistantImages",
          month: CalendarMonth.make("2026-12"),
          open: true,
          reason: "spendCapReached",
          workspaceId: wsId,
        });

        dialog
          .loaded("standing", {
            cursor: 1,
            state: Option.some({
              connected: 5,
              freeTier: true,
              paid: true,
              plan: "payAsYouGo" as const,
              spendCaps: { assistant: 0, x: 2500 },
              standing: "payAsYouGo" as const,
              subscriptions: {},
              workspaces: 1,
            }),
          } as never)
          .loaded("accountDays", {
            cursor: 1,
            state: Option.some({
              accountDays: 95,
              billed: 95,
              peaks: { "2026-12-01": 5 },
            }),
          } as never)
          .loaded("usage", {
            cursor: 1,
            state: Option.some({
              charge: 0,
              closed: false,
              meters: {
                assistantImages: { ...zeroMeter, used: 30 },
                assistantRequests: { ...zeroMeter, used: 100 },
                automationRuns: zeroMeter,
                managedAds: zeroMeter,
                outboundMessages: zeroMeter,
                posts: zeroMeter,
                xApi: zeroMeter,
              },
              opened: true,
            }),
          } as never);

        dialog
          .expect(Locator.text("Monthly AI allowance reached"))
          .toExist()
          .expect(
            Locator.text(
              "You’ve used all 30 included AI images this month — nothing extra charged",
            ),
          )
          .toExist()
          .expect(Locator.text("Set a monthly AI spend cap"))
          .toExist()
          .expect(Locator.text("Connect your own API key (BYOK)"))
          .toExist()
          .expect(HtmlLocator.role("link", { name: /Configure BYOK/i }))
          .toHaveAttribute("href", `/${wsId}/settings/assistant`);

        // Select $25 preset and submit the inline spend cap form.
        dialog.click(HtmlLocator.role("button", { name: "$25" }));
        dialog.submit(Locator.tag("form"));

        const cmd = dialog.current.pending.find(
          (entry) => entry.command.name === BillingUI.SetSpendCap.key,
        );
        expect(cmd).toBeDefined();
        expect(cmd?.command.args).toMatchObject({
          input: {
            cents: 2500,
            customerId: wsId,
            group: "assistant",
          },
        });

        dialog
          .resolve(BillingUI.SetSpendCap, { _tag: "CommandDone" } as never)
          .emitted(AiQuotaExhaustedEvent.CapSavedAndRetry())
          .resolve(ShowToastCommand, Component.noop);
      }),
  );

  it.effect("renders AssistantQuotaIndicator without throwing on Unmetered servers", () =>
    Effect.gen(function* () {
      const badge = yield* HtmlScene.make(AssistantQuotaIndicator, {
        locale: "en",
        meter: "assistantRequests",
        workspaceId: wsId,
      });

      badge
        .loaded("billed", { cursor: 1, state: Option.none() } as never)
        .loaded("today", CalendarDay.make("2026-12-20"))
        .loaded("prices", { _tag: "Unmetered" } as never);

      badge.expect(HtmlLocator.role("link")).toBeAbsent();
    }),
  );
});
