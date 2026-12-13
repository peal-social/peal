import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type {
  StagedChange,
  StagedChangeKind,
  StagedChangeStatus,
} from "peal-contract/AdsSchemasB2";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

export interface StagedChangeRow {
  readonly id: string;
  readonly workspaceId: WorkspaceId;
  readonly adAccountId: string;
  readonly kind: StagedChangeKind;
  readonly targetId: string | null;
  readonly summary: string;
  readonly payload: StagedChange["payload"];
  readonly estimatedSpend: number | null;
  readonly currency: string | null;
  readonly status: StagedChangeStatus;
  readonly resultObjectId: string | null;
  readonly failureCode: string | null;
  readonly createdBy: string;
  readonly createdAt: DateTime.Utc;
  readonly updatedAt: DateTime.Utc;
  readonly confirmedAt: DateTime.Utc | null;
}

/**
 * Persistence store for staged ad changes (human-in-the-loop review for AI agents).
 * Stores no raw PII or network error strings — only structured payloads and coded failures.
 */
export class StagedChanges extends Context.Service<
  StagedChanges,
  {
    readonly put: (row: StagedChangeRow) => Effect.Effect<void>;
    readonly get: (
      workspaceId: WorkspaceId,
      changeId: string,
    ) => Effect.Effect<StagedChangeRow | null>;
    readonly list: (
      workspaceId: WorkspaceId,
      filter?: { readonly adAccountId?: string; readonly status?: StagedChangeStatus },
    ) => Effect.Effect<ReadonlyArray<StagedChangeRow>>;
    readonly update: (
      workspaceId: WorkspaceId,
      changeId: string,
      patch: Partial<
        Pick<
          StagedChangeRow,
          | "summary"
          | "payload"
          | "estimatedSpend"
          | "status"
          | "resultObjectId"
          | "failureCode"
          | "updatedAt"
          | "confirmedAt"
        >
      >,
    ) => Effect.Effect<StagedChangeRow | null>;
    readonly remove: (workspaceId: WorkspaceId, changeId: string) => Effect.Effect<boolean>;
  }
>()("Peal/Ads/StagedChanges") {}

export const MemoryStagedChanges = Layer.sync(StagedChanges, () => {
  const rows = new Map<string, StagedChangeRow>();
  return StagedChanges.of({
    put: (row) => Effect.sync(() => void rows.set(row.id, row)),
    get: (workspaceId, changeId) =>
      Effect.sync(() => {
        const found = rows.get(changeId);
        return found !== undefined && found.workspaceId === workspaceId ? found : null;
      }),
    list: (workspaceId, filter) =>
      Effect.sync(() =>
        [...rows.values()]
          .filter(
            (row) =>
              row.workspaceId === workspaceId &&
              (filter?.adAccountId === undefined || row.adAccountId === filter.adAccountId) &&
              (filter?.status === undefined || row.status === filter.status),
          )
          .toSorted(
            (a, b) => DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt),
          ),
      ),
    update: (workspaceId, changeId, patch) =>
      Effect.sync(() => {
        const found = rows.get(changeId);
        if (found === undefined || found.workspaceId !== workspaceId) return null;
        const updated: StagedChangeRow = { ...found, ...patch };
        rows.set(changeId, updated);
        return updated;
      }),
    remove: (workspaceId, changeId) =>
      Effect.sync(() => {
        const found = rows.get(changeId);
        if (found === undefined || found.workspaceId !== workspaceId) return false;
        rows.delete(changeId);
        return true;
      }),
  });
});
