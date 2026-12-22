import type { SocialPlatform } from "@peal/shared/Platforms";
import { platformRules } from "@peal/shared/PostText";
import * as Schema from "effect/Schema";

const PreservedPostPart = Schema.Struct({
  altTextByMediaId: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  mediaIds: Schema.Array(Schema.String),
  text: Schema.String,
});
export type PreservedPostPart = typeof PreservedPostPart.Type;

/** Server content the composer cannot edit, carried from load to save so an edit never drops it. */
export const PreservedPostParts = Schema.Struct({
  /** Whole parts of non-X targets that have their own version, by `platform:accountId`. */
  overridePartsByTargetKey: Schema.optional(
    Schema.Record(Schema.String, Schema.Array(PreservedPostPart)),
  ),
  /** Shared parts 2 and later, as loaded. The composer edits the text of the first one only. */
  tail: Schema.Array(PreservedPostPart),
  /** X parts 2 and later. Present only when the X target has its own version. */
  xTail: Schema.optional(Schema.Array(PreservedPostPart)),
});
export type PreservedPostParts = typeof PreservedPostParts.Type;

interface PreservedSource {
  readonly parts: readonly PreservedPostPart[];
  readonly targets: ReadonlyArray<{
    readonly overrideParts?: readonly PreservedPostPart[];
    readonly platform: SocialPlatform;
    readonly socialAccountId?: string;
  }>;
}

const hasAttachments = (part: PreservedPostPart): boolean =>
  part.mediaIds.length > 0 || Object.keys(part.altTextByMediaId ?? {}).length > 0;

/** True when the composer alone cannot rebuild this tail from the self-reply text. */
const needsPreserving = (tail: readonly PreservedPostPart[]): boolean =>
  tail.length > 1 || tail.some(hasAttachments);

const sameMedia = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((id, idx) => id === right[idx]);

/**
 * The composer itself saves `[part 1]` on comment platforms to stop the self-reply from becoming a
 * first comment. That one is rebuilt on every save, so keeping it would pin the old text.
 */
const isComposerCommentOverride = (
  platform: SocialPlatform,
  override: readonly PreservedPostPart[],
  parts: readonly PreservedPostPart[],
): boolean => {
  const [only, ...rest] = override;
  const [primary] = parts;

  return (
    platformRules[platform].followUps?.kind === "comment" &&
    parts.length > 1 &&
    rest.length === 0 &&
    only !== undefined &&
    primary !== undefined &&
    only.text === primary.text &&
    sameMedia(only.mediaIds, primary.mediaIds)
  );
};

export const collectPreservedPostParts = (
  source: PreservedSource,
): PreservedPostParts | undefined => {
  const tail = source.parts.slice(1);
  const overrides: Record<string, readonly PreservedPostPart[]> = {};
  let xTail: readonly PreservedPostPart[] | undefined;

  for (const target of source.targets) {
    const override = target.overrideParts ?? [];
    if (override.length === 0) {
      continue;
    }
    if (target.platform === "x") {
      xTail ??= override.slice(1);
    } else if (!isComposerCommentOverride(target.platform, override, source.parts)) {
      overrides[`${target.platform}:${target.socialAccountId?.trim() ?? ""}`] = override;
    }
  }

  const hasOverrides = Object.keys(overrides).length > 0;
  if (!needsPreserving(tail) && !needsPreserving(xTail ?? []) && !hasOverrides) {
    return undefined;
  }

  return {
    ...(hasOverrides ? { overridePartsByTargetKey: overrides } : {}),
    tail,
    ...(xTail !== undefined ? { xTail } : {}),
  };
};

/** Rebuilds parts 2 and later: the edited self-reply text on the loaded part 2, then the rest as is. */
export const rebuildTail = (
  tail: readonly PreservedPostPart[] | undefined,
  followUpText: string,
): readonly PreservedPostPart[] => {
  const [second, ...rest] = tail ?? [];
  const text = followUpText.trim();

  return [...(text.length > 0 ? [{ mediaIds: [], ...second, text }] : []), ...rest];
};

/** The parts an override platform publishes instead of the composer's text, or `undefined`. */
export const overridePartsForTarget = (
  preserved: PreservedPostParts | undefined,
  platform: SocialPlatform,
  accountId?: string,
): readonly PreservedPostPart[] | undefined => {
  const byKey = preserved?.overridePartsByTargetKey ?? {};
  if (accountId !== undefined) {
    return byKey[`${platform}:${accountId}`];
  }

  const [only, ...others] = Object.entries(byKey).filter(([key]) => key.startsWith(`${platform}:`));

  return others.length === 0 ? only?.[1] : undefined;
};

interface PlatformOwnVersionEntry {
  readonly accountId: string;
  readonly parts: readonly PreservedPostPart[];
}

interface PlatformVersionSummary {
  /** Every preserved own-version entry published for `platform`. */
  readonly ownVersions: readonly PlatformOwnVersionEntry[];
  /** True when at least one targeted account on `platform` still publishes the shared composer content. */
  readonly usesSharedContent: boolean;
}

const collectExplicitAccountIds = (
  platform: SocialPlatform,
  targetIdByKey: Readonly<Record<string, string>> | undefined,
  targetFirstComments:
    | ReadonlyArray<{ readonly platform: SocialPlatform; readonly socialAccountId: string }>
    | undefined,
): readonly string[] => {
  const prefix = `${platform}:`;
  const ids: string[] = [];
  const add = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.length > 0 && !ids.includes(trimmed)) {
      ids.push(trimmed);
    }
  };

  for (const key of Object.keys(targetIdByKey ?? {})) {
    if (key.startsWith(prefix)) {
      add(key.slice(prefix.length));
    }
  }
  for (const entry of targetFirstComments ?? []) {
    if (entry.platform === platform) {
      add(entry.socialAccountId);
    }
  }

  return ids;
};

const summarizeTargetedAccounts = (
  targetedIds: readonly string[],
  prefix: string,
  byKey: Readonly<Record<string, readonly PreservedPostPart[]>>,
): PlatformVersionSummary => {
  const ownVersions: PlatformOwnVersionEntry[] = [];
  let usesSharedContent = false;

  for (const accountId of targetedIds) {
    const parts = byKey[`${prefix}${accountId}`];
    if (parts !== undefined) {
      ownVersions.push({ accountId, parts });
    } else {
      usesSharedContent = true;
    }
  }

  return { ownVersions, usesSharedContent };
};

/**
 * Returns every preserved own-version entry that applies to `platform` and whether any targeted
 * account on `platform` still publishes the shared composer content.
 */
export const platformVersionSummary = (input: {
  readonly connections?:
    | ReadonlyArray<{ readonly id: string; readonly platform: SocialPlatform }>
    | undefined;
  readonly platform: SocialPlatform;
  readonly preserved: PreservedPostParts | undefined;
  readonly targetFirstComments?:
    | ReadonlyArray<{ readonly platform: SocialPlatform; readonly socialAccountId: string }>
    | undefined;
  readonly targetIdByKey?: Readonly<Record<string, string>> | undefined;
}): PlatformVersionSummary => {
  const prefix = `${input.platform}:`;
  const byKey = input.preserved?.overridePartsByTargetKey ?? {};
  const allOwnVersions: PlatformOwnVersionEntry[] = Object.entries(byKey).flatMap(([key, parts]) =>
    key.startsWith(prefix) ? [{ accountId: key.slice(prefix.length), parts }] : [],
  );
  if (allOwnVersions.length === 0) {
    return { ownVersions: [], usesSharedContent: true };
  }

  const explicitIds = collectExplicitAccountIds(
    input.platform,
    input.targetIdByKey,
    input.targetFirstComments,
  );

  if (input.connections !== undefined) {
    const liveIds = new Set(
      input.connections.flatMap((conn) => (conn.platform === input.platform ? [conn.id] : [])),
    );
    const liveTargetedIds = explicitIds.filter((id) => liveIds.has(id));
    if (liveTargetedIds.length > 0) {
      return summarizeTargetedAccounts(liveTargetedIds, prefix, byKey);
    }

    return {
      ownVersions: allOwnVersions.length === 1 ? allOwnVersions : [],
      usesSharedContent: allOwnVersions.length !== 1,
    };
  }

  if (explicitIds.length > 0) {
    return summarizeTargetedAccounts(explicitIds, prefix, byKey);
  }

  return {
    ownVersions: allOwnVersions,
    usesSharedContent: allOwnVersions.length > 1,
  };
};
