import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** A business location whose reviews are read, and when next. */
export interface LocationRow {
  readonly socialAccountId: SocialAccountId;
  readonly workspaceId: WorkspaceId;
  readonly nextReadAt: DateTime.Utc;
}

/**
 * The reviews sweep's schedule, one row a location (a connected business
 * profile): the model leaves it to the server (hourly while a review
 * changed in the last week, six-hourly otherwise, Google's hold as long as
 * it says). `follow` adds a location, due at once, from the policy over the
 * social accounts model's connection of a Google Business Profile account
 * (to add with the wiring); `forget` drops one that left.
 */
export class ReviewLocations extends Context.Service<
  ReviewLocations,
  {
    readonly follow: (
      socialAccountId: SocialAccountId,
      workspaceId: WorkspaceId,
      at: DateTime.Utc,
    ) => Effect.Effect<void>;
    readonly reschedule: (
      socialAccountId: SocialAccountId,
      nextReadAt: DateTime.Utc,
    ) => Effect.Effect<void>;
    readonly forget: (socialAccountId: SocialAccountId) => Effect.Effect<void>;
    readonly due: (
      before: DateTime.Utc,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<LocationRow>>;
  }
>()("Peal/Inbox/ReviewLocations") {}

export const memoryReviewLocationsOf = (rows: Map<string, LocationRow>) =>
  Layer.succeed(ReviewLocations, {
    follow: (socialAccountId, workspaceId, at) =>
      Effect.sync(() => {
        if (!rows.has(socialAccountId))
          rows.set(socialAccountId, { socialAccountId, workspaceId, nextReadAt: at });
      }),
    reschedule: (socialAccountId, nextReadAt) =>
      Effect.sync(() => {
        const row = rows.get(socialAccountId);
        if (row !== undefined) rows.set(socialAccountId, { ...row, nextReadAt });
      }),
    forget: (socialAccountId) => Effect.sync(() => void rows.delete(socialAccountId)),
    due: (before, limit) =>
      Effect.sync(() =>
        [...rows.values()]
          .filter((row) => DateTime.toEpochMillis(row.nextReadAt) <= DateTime.toEpochMillis(before))
          .sort(
            (a, b) => DateTime.toEpochMillis(a.nextReadAt) - DateTime.toEpochMillis(b.nextReadAt),
          )
          .slice(0, limit),
      ),
  });

export const MemoryReviewLocations = Layer.suspend(() => memoryReviewLocationsOf(new Map()));
