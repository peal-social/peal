import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationId } from "../Automation/Automation.id.ts";
import { AutomationStep } from "../RuleSpec.ts";
import { RunId } from "../Run/Run.id.ts";
import { ApprovalStatus } from "./Approval.aggregate.ts";
import { ApprovalId } from "./Approval.id.ts";

/** Persisted approval request row including resume context for post-approval step continuation. */
export const ApprovalRow = Schema.Struct({
  approvalId: ApprovalId,
  workspaceId: WorkspaceId,
  automationId: AutomationId,
  runId: RunId,
  stepIndex: Schema.Int,
  actionType: Schema.String,
  title: Schema.String,
  summary: Schema.NullOr(Schema.String),
  status: ApprovalStatus,
  decidedBy: Schema.NullOr(Schema.String),
  decisionReason: Schema.NullOr(Schema.String),
  remainingSteps: Schema.Array(AutomationStep),
  facts: Schema.Record(Schema.String, Schema.Unknown),
  subjectId: Schema.NullOr(Schema.String),
  expiresAt: Schema.DateTimeUtc,
  decidedAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
});
export type ApprovalRow = typeof ApprovalRow.Type;

/** Operational store for human-in-the-loop approval requests and pending expiration sweeps. */
export class ApprovalStore extends Context.Service<
  ApprovalStore,
  {
    readonly insertApprovalIfAbsent: (row: ApprovalRow) => Effect.Effect<void>;
    readonly putApproval: (row: ApprovalRow) => Effect.Effect<void>;
    readonly getApproval: (approvalId: ApprovalId) => Effect.Effect<ApprovalRow | null>;
    readonly pageApprovals: (args: {
      readonly workspaceId: WorkspaceId;
      readonly automationId: AutomationId;
      readonly status: Option.Option<ApprovalStatus>;
      readonly after: Option.Option<string>;
      readonly take: number;
    }) => Effect.Effect<{
      readonly entries: ReadonlyArray<ApprovalRow>;
      readonly cursor: string | null;
    }>;
    readonly listExpiredPending: (
      now: DateTime.Utc,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<ApprovalRow>>;
    readonly ofWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<ApprovalRow>>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Automations/ApprovalStore") {}

/** In-memory `ApprovalStore` for stories, local dev, and unit tests. */
export const MemoryApprovalStore = Layer.sync(ApprovalStore, () => {
  const rows = new Map<string, ApprovalRow>();

  return ApprovalStore.of({
    insertApprovalIfAbsent: (row) =>
      Effect.sync(() => {
        if (!rows.has(row.approvalId)) {
          rows.set(row.approvalId, row);
        }
      }),
    putApproval: (row) =>
      Effect.sync(() => {
        const existing = rows.get(row.approvalId);
        if (existing === undefined) {
          rows.set(row.approvalId, row);
          return;
        }
        if (existing.status !== "pending" && existing.status !== row.status) {
          return;
        }
        rows.set(row.approvalId, {
          ...existing,
          status: row.status,
          decidedBy: row.decidedBy ?? existing.decidedBy,
          decisionReason: row.decisionReason ?? existing.decisionReason,
          decidedAt: existing.decidedAt ?? row.decidedAt,
        });
      }),
    getApproval: (approvalId) => Effect.sync(() => rows.get(approvalId) ?? null),
    pageApprovals: ({ workspaceId, automationId, status, after, take }) =>
      Effect.sync(() => {
        const filtered = [...rows.values()]
          .filter(
            (r) =>
              r.workspaceId === workspaceId &&
              r.automationId === automationId &&
              Option.match(status, { onNone: () => true, onSome: (s) => r.status === s }),
          )
          .toSorted((a, b) => {
            const cmp = DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt);
            return cmp !== 0 ? cmp : b.approvalId.localeCompare(a.approvalId);
          });
        const start = Option.match(after, {
          onNone: () => 0,
          onSome: (cursor) => {
            const idx = filtered.findIndex((r) => r.approvalId === cursor);
            return idx === -1 ? filtered.length : idx + 1;
          },
        });
        const slice = filtered.slice(start, start + take + 1);
        const entries = slice.slice(0, take);
        return {
          entries,
          cursor: slice.length > take ? (entries.at(-1)?.approvalId ?? null) : null,
        };
      }),
    listExpiredPending: (now, limit) =>
      Effect.sync(() => {
        const nowMs = DateTime.toEpochMillis(now);
        return [...rows.values()]
          .filter((r) => r.status === "pending" && DateTime.toEpochMillis(r.expiresAt) <= nowMs)
          .slice(0, limit);
      }),
    ofWorkspace: (workspaceId) =>
      Effect.sync(() => [...rows.values()].filter((r) => r.workspaceId === workspaceId)),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        for (const [k, v] of rows) {
          if (v.workspaceId === workspaceId) rows.delete(k);
        }
      }),
  });
});
