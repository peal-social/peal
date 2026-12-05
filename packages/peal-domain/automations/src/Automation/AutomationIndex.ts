import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AutomationKind, AutomationSpec } from "../RuleSpec.ts";
import { AutomationId } from "./Automation.id.ts";

/** Indexed summary row for unified `/api/v1/automations` listing and dispatcher lookup. */
export const AutomationRow = Schema.Struct({
  automationId: AutomationId,
  workspaceId: WorkspaceId,
  kind: AutomationKind,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  status: Schema.Literals(["draft", "active", "paused"]),
  version: Schema.Int,
  eventType: Schema.NullOr(Schema.String),
  scheduleInterval: Schema.NullOr(Schema.String),
  spec: Schema.NullOr(AutomationSpec),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type AutomationRow = typeof AutomationRow.Type;

export interface AutomationPage {
  readonly entries: ReadonlyArray<AutomationRow>;
  readonly cursor: string | null;
}

/** Read-model index for automations, sequences, workflows, and ad rules surfaced together. */
export class AutomationIndex extends Context.Service<
  AutomationIndex,
  {
    readonly put: (row: AutomationRow) => Effect.Effect<void>;
    readonly remove: (automationId: AutomationId) => Effect.Effect<void>;
    readonly get: (automationId: AutomationId) => Effect.Effect<AutomationRow | null>;
    readonly page: (args: {
      readonly workspaceId: WorkspaceId;
      readonly kind: Option.Option<AutomationKind>;
      readonly status: Option.Option<"draft" | "active" | "paused">;
      readonly after: Option.Option<string>;
      readonly take: number;
    }) => Effect.Effect<AutomationPage>;
    readonly listActiveByEvent: (
      workspaceId: WorkspaceId,
      eventType: string,
    ) => Effect.Effect<ReadonlyArray<AutomationRow>>;
    readonly listActiveScheduled: () => Effect.Effect<ReadonlyArray<AutomationRow>>;
    readonly ofWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<AutomationRow>>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Automations/AutomationIndex") {}

/** In-memory `AutomationIndex` for tests, stories, and local development. */
export const MemoryAutomationIndex = Layer.sync(AutomationIndex, () => {
  const rows = new Map<string, AutomationRow>();
  const sortNewest = (a: AutomationRow, b: AutomationRow) => {
    const diff = DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt);
    return diff !== 0 ? diff : b.automationId.localeCompare(a.automationId);
  };
  return AutomationIndex.of({
    put: (row) => Effect.sync(() => void rows.set(row.automationId, row)),
    remove: (automationId) => Effect.sync(() => void rows.delete(automationId)),
    get: (automationId) => Effect.sync(() => rows.get(automationId) ?? null),
    page: ({ workspaceId, kind, status, after, take }) =>
      Effect.sync(() => {
        const filtered = [...rows.values()]
          .filter(
            (row) =>
              row.workspaceId === workspaceId &&
              (Option.isNone(kind) || row.kind === kind.value) &&
              (Option.isNone(status) || row.status === status.value),
          )
          .toSorted(sortNewest);
        const start = Option.match(after, {
          onNone: () => 0,
          onSome: (cursor) => {
            const idx = filtered.findIndex((row) => row.automationId === cursor);
            return idx === -1 ? filtered.length : idx + 1;
          },
        });
        const slice = filtered.slice(start, start + take + 1);
        const entries = slice.slice(0, take);
        return {
          entries,
          cursor: slice.length > take ? (entries.at(-1)?.automationId ?? null) : null,
        };
      }),
    listActiveByEvent: (workspaceId, eventType) =>
      Effect.sync(() =>
        [...rows.values()]
          .filter(
            (row) =>
              row.workspaceId === workspaceId &&
              row.status === "active" &&
              row.kind === "event" &&
              row.eventType === eventType,
          )
          .toSorted(sortNewest),
      ),
    listActiveScheduled: () =>
      Effect.sync(() =>
        [...rows.values()]
          .filter((row) => row.status === "active" && row.kind === "schedule")
          .toSorted(sortNewest),
      ),
    ofWorkspace: (workspaceId) =>
      Effect.sync(() =>
        [...rows.values()].filter((row) => row.workspaceId === workspaceId).toSorted(sortNewest),
      ),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        for (const [id, row] of rows) {
          if (row.workspaceId === workspaceId) rows.delete(id);
        }
      }),
  });
});
