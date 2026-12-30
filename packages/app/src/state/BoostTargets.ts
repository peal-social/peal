import { parseMetaBoostTargetRef } from "@peal/shared/Ads";
import * as Array from "effect/Array";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SampleConnection } from "./WorkspaceData.ts";

/** Where a post is live on Facebook or Instagram, which is all Meta can boost. */
export const PublishedMetaTarget = Schema.Struct({
  platform: Schema.Literals(["facebook", "instagram"]),
  /** Meta's id of the Page or account. `null` until the account connects again. */
  platformAccountId: Schema.NullOr(Schema.String),
  /** Meta's id of the post. `null` for a post that went out before Peal kept it. */
  platformPostId: Schema.NullOr(Schema.String),
  socialAccountId: Schema.String,
});
export type PublishedMetaTarget = typeof PublishedMetaTarget.Type;

interface DeliveredTarget {
  readonly platform: string;
  readonly platformPostId?: string | null | undefined;
  readonly socialAccountId?: string | undefined;
  readonly status?: string | undefined;
}

/** Joins what the network answered for each target with the id of the account it went to. */
export const publishedMetaTargetsOf = (
  targets: readonly DeliveredTarget[],
  connections: readonly Pick<SampleConnection, "externalAccountId" | "id">[],
): readonly PublishedMetaTarget[] =>
  targets.flatMap(({ platform, platformPostId, socialAccountId, status }) => {
    if (
      status !== "published" ||
      socialAccountId === undefined ||
      (platform !== "facebook" && platform !== "instagram")
    ) {
      return [];
    }

    const connection = connections.find(({ id }) => id === socialAccountId);
    // A Facebook post's id starts with its Page's, so an account connected long ago still works.
    const maybeNamed = parseMetaBoostTargetRef(platformPostId ?? "");
    const pageId = Option.getOrNull(Option.map(maybeNamed, (named) => named.platformAccountId));

    return [
      {
        platform,
        platformAccountId: connection?.externalAccountId ?? pageId,
        platformPostId: platformPostId ?? null,
        socialAccountId,
      },
    ];
  });

/** A target Meta can find: both of its ids are known. */
export interface BoostableTarget extends PublishedMetaTarget {
  readonly platformAccountId: string;
  readonly platformPostId: string;
}

const isBoostable = (target: PublishedMetaTarget): target is BoostableTarget =>
  target.platformAccountId !== null && target.platformPostId !== null;

export const boostableTargetsOf = (
  targets: readonly PublishedMetaTarget[] | undefined,
): readonly BoostableTarget[] => (targets ?? []).filter(isBoostable);

/** Why Meta can't boost a post, or `null` when it can. */
export const boostBlockerOf = (
  targets: readonly PublishedMetaTarget[] | undefined,
): string | null => {
  if (Array.isReadonlyArrayNonEmpty(boostableTargetsOf(targets))) {
    return null;
  }

  if ((targets ?? []).some(({ platformPostId }) => platformPostId !== null)) {
    return "Reconnect this post's account under Settings > Connections, then boost it.";
  }

  return (targets ?? []).length > 0
    ? "Peal doesn't have this post's Meta ID, so it can't boost it. Boost it in Meta Ads Manager."
    : "Publish this post to Facebook or Instagram first to boost it.";
};
