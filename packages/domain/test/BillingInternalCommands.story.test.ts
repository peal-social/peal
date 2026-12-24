import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import { ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { Billing, BillingHandlers } from "../src/billing/Billing.model.ts";
import { BillingAccount } from "../src/billing/BillingAccount.aggregate.ts";
import {
  BillingInitialized,
  ChangePlanTier,
  CloseBillingAccount,
  InitializeBilling,
  PlanTierChanged,
  RecordXPostUsage,
  ReleaseXPostUsage,
  ResetBillingPeriod,
  SetByoXAppConfigured,
  XPostUsageRecorded,
} from "../src/billing/BillingAccount.command.ts";
import { PaymentProvider } from "../src/billing/PaymentProvider.external.ts";
import { apiKeyMember, humanMember, mcpMember, system } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { Forbidden } from "../src/shared/Rejections.ts";

const story = Story.make(Billing, {
  layer: BillingHandlers,
  stub: [PaymentProvider],
});

const wsId = WorkspaceId.make("ws_billing_internal");
const userId = UserId.make("usr_billing_internal");
const billingRef = BillingAccount.ref(wsId);

const callers = [
  ["owner session", humanMember(wsId, userId, "owner")],
  ["editor session", humanMember(wsId, userId, "editor")],
  [
    "publish-scoped API key",
    apiKeyMember(wsId, userId, "owner", ApiKeyId.make("key_publish"), ["workspace:publish"]),
  ],
  [
    "publish-scoped MCP client",
    mcpMember(wsId, userId, "owner", "client_publish", ["workspace:publish"]),
  ],
] as const;

const paidPlan = {
  hasPaymentMethod: true,
  stripeCustomerId: "cus_internal",
  stripeSubscriptionId: "sub_internal",
  tier: "pro",
  workspaceId: wsId,
} as const;

const internalCommands = [
  [
    "record X post usage",
    new RecordXPostUsage({ hasLink: false, postCount: 500, workspaceId: wsId }),
  ],
  [
    "release X post usage",
    new ReleaseXPostUsage({ postCount: 1, usageMonth: "2026-12", workspaceId: wsId }),
  ],
  ["change billing tier", new ChangePlanTier({ ...paidPlan, tier: "scale" })],
  ["reset billing period", new ResetBillingPeriod({ workspaceId: wsId })],
  [
    "update BYO X App credential status",
    new SetByoXAppConfigured({ configured: true, workspaceId: wsId }),
  ],
  ["initialize billing", new InitializeBilling({ billingEnabled: true, workspaceId: wsId })],
  ["close billing account", new CloseBillingAccount({ workspaceId: wsId })],
] as const;

describe("Billing commands reserved for Peal's own workers", () => {
  for (const [caller, actor] of callers) {
    it.effect(`refuses every internal billing command from an ${caller}`, () =>
      story(
        Story.clock("2026-12-15T12:00:00Z"),
        Story.given(
          billingRef,
          new BillingInitialized({ billingEnabled: true, tier: "free", workspaceId: wsId }),
          new PlanTierChanged(paidPlan),
        ),
        Story.provide(CurrentActor, actor),
        ...internalCommands.flatMap(([action, command]) => [
          Story.when(command),
          Story.rejected(new Forbidden({ reason: `Only system workers may ${action}.` })),
        ]),
        Story.state(billingRef, (state) => {
          expect(state).toMatchObject({ tier: "pro", xMonthSpendCents: 0, xStandardPostsUsed: 0 });
        }),
      ),
    );
  }

  it.effect("still records X usage for the publish worker", () =>
    story(
      Story.clock("2026-12-15T12:00:00Z"),
      Story.given(
        billingRef,
        new BillingInitialized({ billingEnabled: true, tier: "free", workspaceId: wsId }),
        new PlanTierChanged(paidPlan),
      ),
      Story.provide(CurrentActor, system("post-dispatch-worker")),
      Story.when(new RecordXPostUsage({ hasLink: false, postCount: 3, workspaceId: wsId })),
      Story.then(
        billingRef,
        new XPostUsageRecorded({
          billedCents: 0,
          hasLink: false,
          monthSpendAfterCents: 0,
          standardPostsUsedAfter: 3,
          stripeCustomerId: "cus_internal",
          usageMonth: "2026-12",
          workspaceId: wsId,
        }),
      ),
    ),
  );

  it.effect(
    "gives back X posts that never went out, but only in the month that counted them",
    () => {
      const counted = (posts: number, month: string, isRecorded = true) =>
        Story.then(
          billingRef,
          new XPostUsageRecorded({
            billedCents: 0,
            hasLink: false,
            monthSpendAfterCents: 0,
            standardPostsUsedAfter: posts,
            ...(isRecorded ? { stripeCustomerId: "cus_internal" } : {}),
            usageMonth: month,
            workspaceId: wsId,
          }),
        );
      const release = (postCount: number) =>
        Story.when(new ReleaseXPostUsage({ postCount, usageMonth: "2026-12", workspaceId: wsId }));

      return story(
        Story.clock("2026-12-31T23:59:00Z"),
        Story.given(
          billingRef,
          new BillingInitialized({ billingEnabled: true, tier: "free", workspaceId: wsId }),
          new PlanTierChanged(paidPlan),
        ),
        Story.provide(CurrentActor, system("post-dispatch-worker")),
        Story.when(new RecordXPostUsage({ hasLink: false, postCount: 5, workspaceId: wsId })),
        counted(5, "2026-12"),
        release(2),
        counted(3, "2026-12", false),
        release(9),
        counted(0, "2026-12", false),
        Story.clock("2027-01-01T00:01:00Z"),
        Story.when(new RecordXPostUsage({ hasLink: false, postCount: 4, workspaceId: wsId })),
        counted(4, "2027-01"),
        release(3),
        Story.then(billingRef),
        Story.state(billingRef, (state) => {
          expect(state).toMatchObject({ usageMonth: "2027-01", xStandardPostsUsed: 4 });
        }),
      );
    },
  );
});
