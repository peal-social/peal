import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { AutomationId } from "../Automation/Automation.id.ts";
import { AutomationIndex } from "../Automation/AutomationIndex.ts";
import { AdRule } from "./AdRule.aggregate.ts";
import {
  AdRuleActivated,
  AdRuleCreated,
  AdRuleDeleted,
  AdRuleErased,
  AdRulePaused,
  AdRuleUpdated,
} from "./AdRule.commands.ts";
import { AdRuleStore } from "./AdRuleStore.ts";

/**
 * Projection mirroring `AdRule` aggregate events into both `AdRuleStore`
 * and the unified `AutomationIndex` (`kind: "ad_rule"`) so ad rules appear in
 * both `/api/v1/ads/rules` and `/api/v1/automations?kind=ad_rule`.
 */
export class AdRuleLedger extends Domain.Projection(
  "AdRuleLedger",
  {
    from: [AdRule],
    key: AdRule,
    on: [AdRuleCreated, AdRuleUpdated, AdRuleActivated, AdRulePaused, AdRuleDeleted, AdRuleErased],
  },
  {
    description:
      "Maintains queryable automated ad rules store and surfaces ad rules in /api/v1/automations?kind=ad_rule.",
  },
) {}

export const AdRuleLedgerLive = AdRuleLedger.toLayer(
  Effect.gen(function* () {
    const store = yield* AdRuleStore;
    const index = yield* AutomationIndex;

    return Effect.fn(function* (batch) {
      for (const { key, event, envelope } of batch) {
        const autoId = AutomationId.make(key.id);
        switch (event._tag) {
          case "AdRuleCreated":
            yield* store.putRule({
              ruleId: key.id,
              workspaceId: event.workspaceId,
              adAccountId: event.spec.adAccountId,
              level: event.spec.level,
              name: event.spec.name,
              description: event.spec.description ?? null,
              status: event.status,
              version: event.version,
              spec: event.spec,
              createdAt: envelope.at,
              updatedAt: envelope.at,
            });
            yield* index.put({
              automationId: autoId,
              workspaceId: event.workspaceId,
              kind: "ad_rule",
              name: event.spec.name,
              description: event.spec.description ?? null,
              status: event.status,
              version: event.version,
              eventType: null,
              scheduleInterval: event.spec.every,
              spec: null,
              createdAt: envelope.at,
              updatedAt: envelope.at,
            });
            break;
          case "AdRuleUpdated": {
            const existing = yield* store.getRule(key.id);
            if (existing === null) break;
            yield* store.putRule({
              ...existing,
              adAccountId: event.spec.adAccountId,
              level: event.spec.level,
              name: event.spec.name,
              description: event.spec.description ?? null,
              version: event.version,
              spec: event.spec,
              updatedAt: envelope.at,
            });
            yield* index.put({
              automationId: autoId,
              workspaceId: existing.workspaceId,
              kind: "ad_rule",
              name: event.spec.name,
              description: event.spec.description ?? null,
              status: existing.status,
              version: event.version,
              eventType: null,
              scheduleInterval: event.spec.every,
              spec: null,
              createdAt: existing.createdAt,
              updatedAt: envelope.at,
            });
            break;
          }
          case "AdRuleActivated": {
            const existing = yield* store.getRule(key.id);
            if (existing === null) break;
            yield* store.putRule({
              ...existing,
              status: "active",
              version: event.version,
              updatedAt: envelope.at,
            });
            yield* index.put({
              automationId: autoId,
              workspaceId: existing.workspaceId,
              kind: "ad_rule",
              name: existing.name,
              description: existing.description,
              status: "active",
              version: event.version,
              eventType: null,
              scheduleInterval: existing.spec.every,
              spec: null,
              createdAt: existing.createdAt,
              updatedAt: envelope.at,
            });
            break;
          }
          case "AdRulePaused": {
            const existing = yield* store.getRule(key.id);
            if (existing === null) break;
            yield* store.putRule({
              ...existing,
              status: "paused",
              version: event.version,
              updatedAt: envelope.at,
            });
            yield* index.put({
              automationId: autoId,
              workspaceId: existing.workspaceId,
              kind: "ad_rule",
              name: existing.name,
              description: existing.description,
              status: "paused",
              version: event.version,
              eventType: null,
              scheduleInterval: existing.spec.every,
              spec: null,
              createdAt: existing.createdAt,
              updatedAt: envelope.at,
            });
            break;
          }
          case "AdRuleDeleted":
          case "AdRuleErased":
            yield* store.removeRule(key.id);
            yield* index.remove(autoId);
            break;
        }
      }
    });
  }),
);
