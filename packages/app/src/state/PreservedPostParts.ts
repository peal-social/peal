import type { SocialPlatform } from "@peal/shared/Platforms";
import { platformRules } from "@peal/shared/PostText";
import * as Array from "effect/Array";
import { pipe } from "effect/Function";
import * as Schema from "effect/Schema";

const PreservedPostPart = Schema.Struct({
  altTextByMediaId: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  mediaIds: Schema.Array(Schema.String),
  text: Schema.String,
});
export type PreservedPostPart = typeof PreservedPostPart.Type;

/** Server content the composer cannot edit, carried from load to save so an edit never drops it. */
export const PreservedPostParts = Schema.Struct({
  /**
   * Whole parts of targets that have their own version, by `platform:accountId`. X appears here only
   * when the post targets several X accounts, for those that differ from the composer's X version.
   */
  overridePartsByTargetKey: Schema.optional(
    Schema.Record(Schema.String, Schema.Array(PreservedPostPart)),
  ),
  /** Shared parts 2 and later, as loaded. The composer edits the text of the first one only. */
  tail: Schema.Array(PreservedPostPart),
  /** Parts 2 and later of the X version the composer edits. Absent when that is the shared thread. */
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
  left.length === right.length && left.every((id, index) => id === right[index]);

const sameAltText = (left: PreservedPostPart, right: PreservedPostPart): boolean => {
  const leftEntries = Object.entries(left.altTextByMediaId ?? {});
  const rightAltText = right.altTextByMediaId ?? {};

  return (
    leftEntries.length === Object.keys(rightAltText).length &&
    leftEntries.every(([mediaId, altText]) => rightAltText[mediaId] === altText)
  );
};

const sameAttachments = (left: PreservedPostPart, right: PreservedPostPart): boolean =>
  sameMedia(left.mediaIds, right.mediaIds) && sameAltText(left, right);

const sameParts = (
  left: readonly PreservedPostPart[],
  right: readonly PreservedPostPart[],
): boolean =>
  left.length === right.length &&
  left.every((part, index) => {
    const other = right[index];

    return other !== undefined && part.text === other.text && sameAttachments(part, other);
  });

/** True when the composer's X fields and shared media picker rebuild `version` exactly. */
const composerCanRebuildXVersion = (
  version: readonly PreservedPostPart[],
  sharedFirst: PreservedPostPart | undefined,
): boolean => {
  const [first, second] = version;

  return (
    first !== undefined &&
    sharedFirst !== undefined &&
    first.text.trim().length > 0 &&
    sameAttachments(first, sharedFirst) &&
    (second === undefined || (second.text.length > 0 && second.text === second.text.trim()))
  );
};

/**
 * The X version the composer's X fields edit, or `undefined` when they start from the shared thread.
 *
 * With several X accounts, one that uses the shared thread always wins, so the fields never change
 * an account that has its own version. Every other X version is preserved whole, by account.
 */
export const composerXVersion = (
  source: PreservedSource,
): readonly PreservedPostPart[] | undefined => {
  const versions = pipe(
    source.targets,
    Array.filter((target) => target.platform === "x"),
    Array.map((target) => target.overrideParts ?? []),
  );
  if (versions.length <= 1) {
    const [only] = versions;

    return only !== undefined && only.length > 0 ? only : undefined;
  }
  if (versions.some((version) => version.length === 0)) {
    return undefined;
  }

  return versions.find((version) => composerCanRebuildXVersion(version, source.parts[0]));
};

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
  const xVersion = composerXVersion(source);
  const xTail = xVersion?.slice(1);
  const overrides: Record<string, readonly PreservedPostPart[]> = {};

  for (const target of source.targets) {
    const override = target.overrideParts ?? [];
    if (override.length === 0) {
      continue;
    }
    const editedInComposer =
      target.platform === "x"
        ? xVersion !== undefined && sameParts(override, xVersion)
        : isComposerCommentOverride(target.platform, override, source.parts);
    if (!editedInComposer) {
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

/**
 * The parts this account publishes instead of the composer's content, or `undefined`.
 *
 * On a fallback connection (none of the post's accounts is connected any more), the platform's only
 * version moves to the new account. Not for X: a lone X entry means another X account used the
 * composer's content.
 */
export const overridePartsForTarget = (
  preserved: PreservedPostParts | undefined,
  platform: SocialPlatform,
  accountId: string,
  usedFallbackConnection: boolean,
): readonly PreservedPostPart[] | undefined => {
  const byKey = preserved?.overridePartsByTargetKey ?? {};
  const exact = byKey[`${platform}:${accountId}`];
  if (exact !== undefined || !usedFallbackConnection || platform === "x") {
    return exact;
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
  /** Targeted accounts known to publish the composer's content. */
  readonly sharedAccountIds: readonly string[];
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
  const sharedAccountIds: string[] = [];

  for (const accountId of targetedIds) {
    const parts = byKey[`${prefix}${accountId}`];
    if (parts !== undefined) {
      ownVersions.push({ accountId, parts });
    } else {
      sharedAccountIds.push(accountId);
    }
  }

  return {
    ownVersions,
    sharedAccountIds,
    usesSharedContent: Array.isReadonlyArrayNonEmpty(sharedAccountIds),
  };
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
  const explicitIds = collectExplicitAccountIds(
    input.platform,
    input.targetIdByKey,
    input.targetFirstComments,
  );

  if (input.connections !== undefined) {
    const liveIds = pipe(
      input.connections,
      Array.filter((connection) => connection.platform === input.platform),
      Array.map((connection) => connection.id),
    );
    const liveTargetedIds = explicitIds.filter((id) => liveIds.includes(id));
    if (Array.isReadonlyArrayNonEmpty(liveTargetedIds)) {
      return summarizeTargetedAccounts(liveTargetedIds, prefix, byKey);
    }

    // Same account the save path falls back to (`resolveTargetAccountsForPlatform`).
    const [fallbackId] = liveIds;
    const accountId = fallbackId ?? "";
    const parts = overridePartsForTarget(input.preserved, input.platform, accountId, true);
    if (parts !== undefined) {
      return {
        ownVersions: [{ accountId, parts }],
        sharedAccountIds: [],
        usesSharedContent: false,
      };
    }

    return {
      ownVersions: [],
      sharedAccountIds: fallbackId !== undefined ? [fallbackId] : [],
      usesSharedContent: true,
    };
  }

  if (explicitIds.length > 0) {
    return summarizeTargetedAccounts(explicitIds, prefix, byKey);
  }

  const ownVersions: PlatformOwnVersionEntry[] = pipe(
    Object.entries(byKey),
    Array.filter(([key]) => key.startsWith(prefix)),
    Array.map(([key, parts]) => ({ accountId: key.slice(prefix.length), parts })),
  );

  return {
    ownVersions,
    sharedAccountIds: [],
    usesSharedContent: input.platform === "x" || ownVersions.length !== 1,
  };
};
