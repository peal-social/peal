import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AdRuleActivityId, AdRuleId } from "./AdRule.id.ts";
import { AdObjectLevel, AdRuleActionType, AdRuleSpec } from "./AdRuleSpec.ts";

/** Persisted snapshot of an ad object's state before/after an automated action (enables undo). */
export const AdStateSnapshotSchema = Schema.Struct({
  status: Schema.Literals(["active", "paused"]),
  budgetAmount: Schema.NullOr(Schema.Number),
});
export type AdStateSnapshot = typeof AdStateSnapshotSchema.Type;

/** Indexed automated ad rule row. */
export const AdRuleRow = Schema.Struct({
  ruleId: AdRuleId,
  workspaceId: WorkspaceId,
  adAccountId: Schema.String,
  level: AdObjectLevel,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  status: Schema.Literals(["draft", "active", "paused"]),
  version: Schema.Int,
  spec: AdRuleSpec,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type AdRuleRow = typeof AdRuleRow.Type;

/** One audit/undoable activity log entry produced by an automated ad rule. */
export const AdRuleActivityRow = Schema.Struct({
  activityId: AdRuleActivityId,
  workspaceId: WorkspaceId,
  ruleId: AdRuleId,
  adAccountId: Schema.String,
  objectId: Schema.String,
  level: AdObjectLevel,
  action: AdRuleActionType,
  status: Schema.Literals(["applied", "blocked", "failed", "undone"]),
  previousState: Schema.NullOr(AdStateSnapshotSchema),
  appliedState: Schema.NullOr(AdStateSnapshotSchema),
  /** Positive budget raise amount in minor units for daily raise tracking (0 otherwise). */
  budgetRaiseAmount: Schema.Int,
  /** Positive budget raise percentage for daily raise tracking (0 otherwise). */
  budgetRaisePercent: Schema.Number,
  reason: Schema.NullOr(Schema.String),
  executedAt: Schema.DateTimeUtc,
  undoneAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type AdRuleActivityRow = typeof AdRuleActivityRow.Type;

/** Operational store for automated ad rules and undoable ad rule activity. */
export class AdRuleStore extends Context.Service<
  AdRuleStore,
  {
    readonly putRule: (row: AdRuleRow) => Effect.Effect<void>;
    readonly getRule: (ruleId: AdRuleId) => Effect.Effect<AdRuleRow | null>;
    readonly removeRule: (ruleId: AdRuleId) => Effect.Effect<void>;
    readonly pageRules: (args: {
      readonly workspaceId: WorkspaceId;
      readonly status: Option.Option<"draft" | "active" | "paused">;
      readonly adAccountId: Option.Option<string>;
      readonly level: Option.Option<AdObjectLevel>;
      readonly after: Option.Option<string>;
      readonly take: number;
    }) => Effect.Effect<{
      readonly entries: ReadonlyArray<AdRuleRow>;
      readonly cursor: string | null;
    }>;
    readonly listActiveRules: () => Effect.Effect<ReadonlyArray<AdRuleRow>>;
    readonly ofWorkspaceRules: (
      workspaceId: WorkspaceId,
    ) => Effect.Effect<ReadonlyArray<AdRuleRow>>;

    readonly putActivity: (row: AdRuleActivityRow) => Effect.Effect<void>;
    readonly getActivity: (activityId: AdRuleActivityId) => Effect.Effect<AdRuleActivityRow | null>;
    readonly pageActivity: (args: {
      readonly workspaceId: WorkspaceId;
      readonly ruleId: Option.Option<AdRuleId>;
      readonly adAccountId: Option.Option<string>;
      readonly after: Option.Option<string>;
      readonly take: number;
    }) => Effect.Effect<{
      readonly entries: ReadonlyArray<AdRuleActivityRow>;
      readonly cursor: string | null;
    }>;
    readonly sumDailyRaises: (args: {
      readonly workspaceId: WorkspaceId;
      readonly adAccountId: string;
      readonly dayUtc: string;
    }) => Effect.Effect<{ readonly totalAmount: number; readonly totalPercent: number }>;

    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Automations/AdRuleStore") {}

/** In-memory `AdRuleStore` for stories, local dev, and unit tests. */
export const MemoryAdRuleStore = Layer.sync(AdRuleStore, () => {
  const rules = new Map<string, AdRuleRow>();
  const activities = new Map<string, AdRuleActivityRow>();

  return AdRuleStore.of({
    putRule: (row) =>
      Effect.sync(() => {
        rules.set(row.ruleId, row);
      }),
    getRule: (ruleId) => Effect.sync(() => rules.get(ruleId) ?? null),
    removeRule: (ruleId) =>
      Effect.sync(() => {
        rules.delete(ruleId);
      }),
    pageRules: ({ workspaceId, status, adAccountId, level, after, take }) =>
      Effect.sync(() => {
        const filtered = [...rules.values()]
          .filter(
            (r) =>
              r.workspaceId === workspaceId &&
              Option.match(status, { onNone: () => true, onSome: (s) => r.status === s }) &&
              Option.match(adAccountId, {
                onNone: () => true,
                onSome: (id) => r.adAccountId === id,
              }) &&
              Option.match(level, { onNone: () => true, onSome: (l) => r.level === l }),
          )
          .toSorted((a, b) => {
            const cmp = DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt);
            return cmp !== 0 ? cmp : b.ruleId.localeCompare(a.ruleId);
          });
        const start = Option.match(after, {
          onNone: () => 0,
          onSome: (cursor) => {
            const idx = filtered.findIndex((r) => r.ruleId === cursor);
            return idx === -1 ? filtered.length : idx + 1;
          },
        });
        const slice = filtered.slice(start, start + take + 1);
        const entries = slice.slice(0, take);
        return {
          entries,
          cursor: slice.length > take ? (entries.at(-1)?.ruleId ?? null) : null,
        };
      }),
    listActiveRules: () =>
      Effect.sync(() => [...rules.values()].filter((r) => r.status === "active")),
    ofWorkspaceRules: (workspaceId) =>
      Effect.sync(() => [...rules.values()].filter((r) => r.workspaceId === workspaceId)),

    putActivity: (row) =>
      Effect.sync(() => {
        activities.set(row.activityId, row);
      }),
    getActivity: (activityId) => Effect.sync(() => activities.get(activityId) ?? null),
    pageActivity: ({ workspaceId, ruleId, adAccountId, after, take }) =>
      Effect.sync(() => {
        const filtered = [...activities.values()]
          .filter(
            (a) =>
              a.workspaceId === workspaceId &&
              Option.match(ruleId, { onNone: () => true, onSome: (id) => a.ruleId === id }) &&
              Option.match(adAccountId, {
                onNone: () => true,
                onSome: (id) => a.adAccountId === id,
              }),
          )
          .toSorted((a, b) => {
            const cmp = DateTime.toEpochMillis(b.executedAt) - DateTime.toEpochMillis(a.executedAt);
            return cmp !== 0 ? cmp : b.activityId.localeCompare(a.activityId);
          });
        const start = Option.match(after, {
          onNone: () => 0,
          onSome: (cursor) => {
            const idx = filtered.findIndex((a) => a.activityId === cursor);
            return idx === -1 ? filtered.length : idx + 1;
          },
        });
        const slice = filtered.slice(start, start + take + 1);
        const entries = slice.slice(0, take);
        return {
          entries,
          cursor: slice.length > take ? (entries.at(-1)?.activityId ?? null) : null,
        };
      }),
    sumDailyRaises: ({ workspaceId, adAccountId, dayUtc }) =>
      Effect.sync(() => {
        let totalAmount = 0;
        let totalPercent = 0;
        for (const a of activities.values()) {
          if (
            a.workspaceId === workspaceId &&
            a.adAccountId === adAccountId &&
            a.status === "applied" &&
            DateTime.formatIsoDateUtc(a.executedAt) === dayUtc
          ) {
            totalAmount += a.budgetRaiseAmount;
            totalPercent += a.budgetRaisePercent;
          }
        }
        return { totalAmount, totalPercent };
      }),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        for (const [k, v] of rules) {
          if (v.workspaceId === workspaceId) rules.delete(k);
        }
        for (const [k, v] of activities) {
          if (v.workspaceId === workspaceId) activities.delete(k);
        }
      }),
  });
});
