import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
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
        const removeRule = () =>
          store.removeRule(key.id).pipe(Effect.andThen(index.remove(autoId)));
        const setRuleStatus = (status: "active" | "paused", version: number) =>
          store.getRule(key.id).pipe(
            Effect.flatMap((existing) =>
              existing === null
                ? Effect.void
                : store
                    .putRule({
                      ...existing,
                      status,
                      version,
                      updatedAt: envelope.at,
                    })
                    .pipe(
                      Effect.andThen(
                        index.put({
                          automationId: autoId,
                          workspaceId: existing.workspaceId,
                          kind: "ad_rule",
                          name: existing.name,
                          description: existing.description,
                          status,
                          version,
                          eventType: null,
                          scheduleInterval: existing.spec.every,
                          spec: null,
                          createdAt: existing.createdAt,
                          updatedAt: envelope.at,
                        }),
                      ),
                    ),
            ),
          );
        yield* Match.valueTags(event, {
          AdRuleCreated: (created) =>
            store
              .putRule({
                ruleId: key.id,
                workspaceId: created.workspaceId,
                adAccountId: created.spec.adAccountId,
                level: created.spec.level,
                name: created.spec.name,
                description: created.spec.description ?? null,
                status: created.status,
                version: created.version,
                spec: created.spec,
                createdAt: envelope.at,
                updatedAt: envelope.at,
              })
              .pipe(
                Effect.andThen(
                  index.put({
                    automationId: autoId,
                    workspaceId: created.workspaceId,
                    kind: "ad_rule",
                    name: created.spec.name,
                    description: created.spec.description ?? null,
                    status: created.status,
                    version: created.version,
                    eventType: null,
                    scheduleInterval: created.spec.every,
                    spec: null,
                    createdAt: envelope.at,
                    updatedAt: envelope.at,
                  }),
                ),
              ),
          AdRuleUpdated: (updated) =>
            store.getRule(key.id).pipe(
              Effect.flatMap((existing) =>
                existing === null
                  ? Effect.void
                  : store
                      .putRule({
                        ...existing,
                        adAccountId: updated.spec.adAccountId,
                        level: updated.spec.level,
                        name: updated.spec.name,
                        description: updated.spec.description ?? null,
                        version: updated.version,
                        spec: updated.spec,
                        updatedAt: envelope.at,
                      })
                      .pipe(
                        Effect.andThen(
                          index.put({
                            automationId: autoId,
                            workspaceId: existing.workspaceId,
                            kind: "ad_rule",
                            name: updated.spec.name,
                            description: updated.spec.description ?? null,
                            status: existing.status,
                            version: updated.version,
                            eventType: null,
                            scheduleInterval: updated.spec.every,
                            spec: null,
                            createdAt: existing.createdAt,
                            updatedAt: envelope.at,
                          }),
                        ),
                      ),
              ),
            ),
          AdRuleActivated: (activated) => setRuleStatus("active", activated.version),
          AdRulePaused: (paused) => setRuleStatus("paused", paused.version),
          AdRuleDeleted: removeRule,
          AdRuleErased: removeRule,
        });
      }
    });
  }),
);
