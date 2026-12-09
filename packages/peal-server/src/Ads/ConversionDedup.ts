import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/**
 * Deduplication store for server-side Conversions API events (`eventId`s only,
 * NEVER customer PII) plus ad-to-tracking-tag assignments.
 */
export class ConversionDedup extends Context.Service<
  ConversionDedup,
  {
    /**
     * Atomically records unseen `eventId`s and returns the subset that was NEW
     * (not yet forwarded for this workspace + adAccount + tag).
     */
    readonly claimNewEvents: (options: {
      readonly workspaceId: WorkspaceId;
      readonly adAccountId: string;
      readonly tagId: string;
      readonly eventIds: ReadonlyArray<string>;
      readonly recordedAt: DateTime.Utc;
    }) => Effect.Effect<ReadonlySet<string>>;
    /**
     * Forgets `eventId`s this request claimed but could not forward, so the
     * same events sent again are forwarded, not counted as duplicates.
     */
    readonly releaseEvents: (options: {
      readonly workspaceId: WorkspaceId;
      readonly adAccountId: string;
      readonly tagId: string;
      readonly eventIds: ReadonlyArray<string>;
    }) => Effect.Effect<void>;
    readonly getAdTrackingTags: (
      workspaceId: WorkspaceId,
      adAccountId: string,
      adId: string,
    ) => Effect.Effect<ReadonlyArray<string>>;
    readonly setAdTrackingTags: (options: {
      readonly workspaceId: WorkspaceId;
      readonly adAccountId: string;
      readonly adId: string;
      readonly tagIds: ReadonlyArray<string>;
      readonly updatedAt: DateTime.Utc;
    }) => Effect.Effect<void>;
  }
>()("Peal/Ads/ConversionDedup") {}

export const MemoryConversionDedup = Layer.sync(ConversionDedup, () => {
  const seen = new Set<string>();
  const adTags = new Map<string, ReadonlyArray<string>>();
  const dedupKey = (ws: WorkspaceId, acc: string, tag: string, evt: string) =>
    `${ws}\u0000${acc}\u0000${tag}\u0000${evt}`;
  const adKey = (ws: WorkspaceId, acc: string, adId: string) => `${ws}\u0000${acc}\u0000${adId}`;

  return ConversionDedup.of({
    claimNewEvents: ({ workspaceId, adAccountId, tagId, eventIds }) =>
      Effect.sync(() => {
        const fresh = new Set<string>();
        for (const eventId of eventIds) {
          const k = dedupKey(workspaceId, adAccountId, tagId, eventId);
          if (!seen.has(k)) {
            seen.add(k);
            fresh.add(eventId);
          }
        }
        return fresh;
      }),
    releaseEvents: ({ workspaceId, adAccountId, tagId, eventIds }) =>
      Effect.sync(() => {
        for (const eventId of eventIds)
          seen.delete(dedupKey(workspaceId, adAccountId, tagId, eventId));
      }),
    getAdTrackingTags: (workspaceId, adAccountId, adId) =>
      Effect.sync(() => [...(adTags.get(adKey(workspaceId, adAccountId, adId)) ?? [])]),
    setAdTrackingTags: ({ workspaceId, adAccountId, adId, tagIds }) =>
      Effect.sync(() => void adTags.set(adKey(workspaceId, adAccountId, adId), [...tagIds])),
  });
});
