import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { AdLeadStatus } from "peal-contract/AdsSchemasC2";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * Workspace-local CRM metadata for an ad lead (status & internal notes ONLY).
 * Raw lead PII (emails, phones, form answers) is NEVER stored here — it is
 * fetched live from the ad network on demand.
 */
export interface LeadMetadataRow {
  readonly workspaceId: WorkspaceId;
  readonly leadId: string;
  readonly adAccountId: string;
  readonly formId: string | null;
  readonly status: AdLeadStatus;
  readonly notes: string | null;
  readonly updatedAt: DateTime.Utc;
}

export class LeadMetadata extends Context.Service<
  LeadMetadata,
  {
    readonly get: (
      workspaceId: WorkspaceId,
      leadId: string,
    ) => Effect.Effect<LeadMetadataRow | null>;
    readonly getMany: (
      workspaceId: WorkspaceId,
      leadIds: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyMap<string, LeadMetadataRow>>;
    readonly upsert: (row: LeadMetadataRow) => Effect.Effect<void>;
    readonly remove: (workspaceId: WorkspaceId, leadId: string) => Effect.Effect<void>;
  }
>()("Peal/Ads/LeadMetadata") {}

export const MemoryLeadMetadata = Layer.sync(LeadMetadata, () => {
  const rows = new Map<string, LeadMetadataRow>();
  const key = (workspaceId: WorkspaceId, leadId: string) => `${workspaceId}:${leadId}`;
  return LeadMetadata.of({
    get: (workspaceId, leadId) => Effect.sync(() => rows.get(key(workspaceId, leadId)) ?? null),
    getMany: (workspaceId, leadIds) =>
      Effect.sync(() => {
        const out = new Map<string, LeadMetadataRow>();
        for (const id of leadIds) {
          const found = rows.get(key(workspaceId, id));
          if (found !== undefined) out.set(id, found);
        }
        return out;
      }),
    upsert: (row) => Effect.sync(() => void rows.set(key(row.workspaceId, row.leadId), row)),
    remove: (workspaceId, leadId) => Effect.sync(() => void rows.delete(key(workspaceId, leadId))),
  });
});
