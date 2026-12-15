import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { BillingAccount } from "./BillingAccount.aggregate.ts";
import { BillingSync, BillingSyncLive } from "./BillingSync.policy.ts";
import { WorkspaceEntitlements, WorkspaceEntitlementsLive } from "./WorkspaceEntitlements.view.ts";

/** Flat USD billing tiers ($0 / $29 / $49 / $99 + self-hosted), 1-click cancel/card removal, and X API margin guardrail. */
export class Billing extends Domain.Model("Billing", {
  aggregates: [BillingAccount],
  policies: [BillingSync],
  views: [WorkspaceEntitlements],
}) {}

export const BillingHandlers = Layer.mergeAll(WorkspaceEntitlementsLive, BillingSyncLive);
