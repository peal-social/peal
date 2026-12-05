import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationKind } from "../RuleSpec.ts";
import { TemplateId } from "./Template.id.ts";

/** Category grouping reusable automation templates. */
export const TemplateCategory = Schema.Literals([
  "alerts",
  "growth",
  "messaging",
  "ads",
  "compliance",
]);
export type TemplateCategory = typeof TemplateCategory.Type;

/** Reusable automation template definition (built-in or workspace-scoped). */
export const TemplateRow = Schema.Struct({
  templateId: TemplateId,
  workspaceId: Schema.NullOr(WorkspaceId),
  builtIn: Schema.Boolean,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  category: TemplateCategory,
  kind: AutomationKind,
  spec: Schema.Record(Schema.String, Schema.Unknown),
  tags: Schema.Array(Schema.String),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type TemplateRow = typeof TemplateRow.Type;

const builtInTimestamp = DateTime.makeUnsafe("2026-01-01T00:00:00Z");

/** Six built-in Peal automation templates ready for one-click multi-target install. */
export const builtInTemplates: ReadonlyArray<TemplateRow> = [
  {
    templateId: TemplateId.make("tpl_builtin_failed_post_alert"),
    workspaceId: null,
    builtIn: true,
    name: "Failed Post Alert",
    description: "Send an immediate email or Slack notification whenever a scheduled post fails.",
    category: "alerts",
    kind: "event",
    tags: ["publishing", "reliability"],
    spec: {
      name: "Alert on failed post",
      kind: "event",
      trigger: { type: "event", event: "post.failed" },
      steps: [
        {
          type: "notify.send",
          channel: "email",
          target: "{{targetEmail}}",
          title: "Post failed on {{post.platform}}",
          message: "Post {{post.id}} failed: {{post.reason}}",
        },
      ],
    },
    createdAt: builtInTimestamp,
    updatedAt: builtInTimestamp,
  },
  {
    templateId: TemplateId.make("tpl_builtin_viral_post_boost"),
    workspaceId: null,
    builtIn: true,
    name: "Viral Post Approval & Boost",
    description:
      "Hourly check for high-engagement posts published within 24h; requests human approval before boosting.",
    category: "growth",
    kind: "schedule",
    tags: ["ads", "approval", "growth"],
    spec: {
      name: "Viral post boost with approval",
      kind: "schedule",
      trigger: {
        type: "schedule",
        every: "1h",
        subjects: { each: "post", publishedWithin: "24h" },
        filter: [{ fact: "metrics.engagementRate", operator: "gte", value: 5 }],
      },
      steps: [
        {
          type: "approval.request",
          title: "Approve viral post boost",
          summary: "Post {{post.id}} hit {{metrics.engagementRate}}% engagement.",
          expiresIn: "24h",
        },
        {
          type: "ads.boost_post",
          adAccountId: "{{adAccountId}}",
          budgetAmount: 5000,
          budgetKind: "total",
          currency: "USD",
          durationDays: 3,
        },
      ],
      maxChangesPerDay: 3,
    },
    createdAt: builtInTimestamp,
    updatedAt: builtInTimestamp,
  },
  {
    templateId: TemplateId.make("tpl_builtin_welcome_drip"),
    workspaceId: null,
    builtIn: true,
    name: "3-Step Contact Welcome Drip",
    description:
      "Timed welcome sequence (0m, 1d, 3d) that stops automatically when the contact replies.",
    category: "messaging",
    kind: "sequence",
    tags: ["onboarding", "drip"],
    spec: {
      name: "Welcome drip",
      stopOn: ["reply"],
      steps: [
        { after: "0m", channel: "dm", text: "Welcome! Reply anytime if you have questions." },
        { after: "1d", channel: "dm", text: "Here is our quick-start guide to get set up." },
        { after: "3d", channel: "dm", text: "Checking in — would you like a quick walkthrough?" },
      ],
    },
    createdAt: builtInTimestamp,
    updatedAt: builtInTimestamp,
  },
  {
    templateId: TemplateId.make("tpl_builtin_keyword_concierge"),
    workspaceId: null,
    builtIn: true,
    name: "Inbound Keyword Concierge Workflow",
    description:
      "Greets contacts mentioning pricing, waits for a reply, tags them, and hands off to an agent.",
    category: "messaging",
    kind: "workflow",
    tags: ["chat", "concierge", "handoff"],
    spec: {
      name: "Pricing concierge",
      graph: {
        trigger: { type: "inbound_message", keywords: ["pricing", "plan"] },
        nodes: [
          { id: "n1", type: "trigger" },
          { id: "n2", type: "send_message", config: { text: "Hi! Which plan are you exploring?" } },
          { id: "n3", type: "wait_for_reply", config: { saveAs: "interest", timeout: "24h" } },
          { id: "n4", type: "add_tag", config: { tag: "pricing-lead" } },
          { id: "n5", type: "handoff", config: { note: "Interested in: {{interest}}" } },
          { id: "n6", type: "end" },
        ],
        edges: [
          { id: "e1", source: "n1", target: "n2" },
          { id: "e2", source: "n2", target: "n3" },
          { id: "e3", source: "n3", target: "n4", branch: "reply" },
          { id: "e4", source: "n3", target: "n6", branch: "timeout" },
          { id: "e5", source: "n4", target: "n5" },
          { id: "e6", source: "n5", target: "n6" },
        ],
        cooldownHours: 24,
      },
    },
    createdAt: builtInTimestamp,
    updatedAt: builtInTimestamp,
  },
  {
    templateId: TemplateId.make("tpl_builtin_high_cpa_guardrail"),
    workspaceId: null,
    builtIn: true,
    name: "High CPA Campaign Guardrail",
    description: "Hourly ad rule pausing campaigns whose 7-day CPA exceeds target threshold.",
    category: "ads",
    kind: "ad_rule",
    tags: ["ads", "guardrail", "cpa"],
    spec: {
      name: "Pause high CPA campaigns",
      adAccountId: "{{adAccountId}}",
      level: "campaign",
      every: "1h",
      lookback: "7d",
      filter: [{ fact: "ad.cpa", operator: "gt", value: 5000 }],
      action: { type: "pause" },
      cooldown: "24h",
      maxChangesPerDay: 5,
    },
    createdAt: builtInTimestamp,
    updatedAt: builtInTimestamp,
  },
  {
    templateId: TemplateId.make("tpl_builtin_roas_scaler"),
    workspaceId: null,
    builtIn: true,
    name: "High ROAS Daily Budget Scaler",
    description:
      "Daily ad rule raising budgets +15% on high-ROAS campaigns within daily raise limits.",
    category: "ads",
    kind: "ad_rule",
    tags: ["ads", "scaling", "roas"],
    spec: {
      name: "Scale high ROAS campaigns",
      adAccountId: "{{adAccountId}}",
      level: "campaign",
      every: "24h",
      lookback: "7d",
      filter: [{ fact: "ad.roas", operator: "gte", value: 3.0 }],
      action: { type: "rebudget", mode: "percent", delta: 15 },
      cooldown: "24h",
      maxChangesPerDay: 3,
    },
    createdAt: builtInTimestamp,
    updatedAt: builtInTimestamp,
  },
];

/** Recursively replace `{{key}}` placeholders inside a template spec using per-target override values. */
export const materializeTemplateSpec = (
  value: unknown,
  overrides: Readonly<Record<string, unknown>>,
): unknown => {
  if (typeof value === "string") {
    // Exact full-string placeholder preserves non-string override types (e.g. numbers/arrays)
    const exact = /^\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}$/u.exec(value);
    if (exact?.[1] !== undefined && Object.hasOwn(overrides, exact[1])) {
      return overrides[exact[1]];
    }
    return value.replaceAll(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/gu, (match, key: string) => {
      if (!Object.hasOwn(overrides, key)) return match;
      const v = overrides[key];
      if (typeof v === "string") return v;
      if (typeof v === "number" || typeof v === "boolean") return String(v);
      return match;
    });
  }
  if (Array.isArray(value)) {
    return value.map((item) => materializeTemplateSpec(item, overrides));
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = materializeTemplateSpec(v, overrides);
    }
    return out;
  }
  return value;
};

/** Operational store for reusable workspace automation templates (merged with built-ins). */
export class TemplateStore extends Context.Service<
  TemplateStore,
  {
    readonly putTemplate: (row: TemplateRow) => Effect.Effect<void>;
    readonly getTemplate: (
      workspaceId: WorkspaceId,
      templateId: TemplateId,
    ) => Effect.Effect<TemplateRow | null>;
    readonly removeTemplate: (
      workspaceId: WorkspaceId,
      templateId: TemplateId,
    ) => Effect.Effect<boolean>;
    readonly pageTemplates: (args: {
      readonly workspaceId: WorkspaceId;
      readonly kind: Option.Option<AutomationKind>;
      readonly category: Option.Option<TemplateCategory>;
      readonly includeBuiltIn: boolean;
      readonly after: Option.Option<string>;
      readonly take: number;
    }) => Effect.Effect<{
      readonly entries: ReadonlyArray<TemplateRow>;
      readonly cursor: string | null;
    }>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Automations/TemplateStore") {}

/** In-memory `TemplateStore` for stories, local dev, and unit tests. */
export const MemoryTemplateStore = Layer.sync(TemplateStore, () => {
  const custom = new Map<string, TemplateRow>();
  const builtInMap = new Map<string, TemplateRow>(builtInTemplates.map((t) => [t.templateId, t]));

  return TemplateStore.of({
    putTemplate: (row) =>
      Effect.sync(() => {
        custom.set(row.templateId, row);
      }),
    getTemplate: (workspaceId, templateId) =>
      Effect.sync(() => {
        const bi = builtInMap.get(templateId);
        if (bi !== undefined) return bi;
        const found = custom.get(templateId);
        if (found === undefined || found.workspaceId !== workspaceId) return null;
        return found;
      }),
    removeTemplate: (workspaceId, templateId) =>
      Effect.sync(() => {
        const found = custom.get(templateId);
        if (found === undefined || found.workspaceId !== workspaceId) return false;
        custom.delete(templateId);
        return true;
      }),
    pageTemplates: ({ workspaceId, kind, category, includeBuiltIn, after, take }) =>
      Effect.sync(() => {
        const wsRows = [...custom.values()].filter((t) => t.workspaceId === workspaceId);
        const combined = includeBuiltIn ? [...wsRows, ...builtInTemplates] : wsRows;
        const filtered = combined
          .filter(
            (t) =>
              Option.match(kind, { onNone: () => true, onSome: (k) => t.kind === k }) &&
              Option.match(category, { onNone: () => true, onSome: (c) => t.category === c }),
          )
          .toSorted((a, b) => {
            if (a.builtIn !== b.builtIn) return a.builtIn ? 1 : -1;
            const cmp = DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt);
            return cmp !== 0 ? cmp : b.templateId.localeCompare(a.templateId);
          });
        const start = Option.match(after, {
          onNone: () => 0,
          onSome: (cursor) => {
            const idx = filtered.findIndex((t) => t.templateId === cursor);
            return idx === -1 ? filtered.length : idx + 1;
          },
        });
        const slice = filtered.slice(start, start + take + 1);
        const entries = slice.slice(0, take);
        return {
          entries,
          cursor: slice.length > take ? (entries.at(-1)?.templateId ?? null) : null,
        };
      }),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        for (const [k, v] of custom) {
          if (v.workspaceId === workspaceId) custom.delete(k);
        }
      }),
  });
});
