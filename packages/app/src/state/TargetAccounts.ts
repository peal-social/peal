import type { SocialPlatform } from "@peal/shared/Platforms";
import * as Array from "effect/Array";
import { pipe } from "effect/Function";
import * as Record from "effect/Record";
import type { PreservedPostParts } from "./PreservedPostParts.ts";
import { overridePartsForTarget } from "./PreservedPostParts.ts";
import type { LoadedSettings } from "./TargetSettings.ts";
import { replacedOptions } from "./TargetSettings.ts";
import type { SampleConnection, TargetFirstComment } from "./WorkspaceData.ts";

const targetedAccountIds = (
  platform: SocialPlatform,
  targetIdByKey: Readonly<Record<string, string>> | undefined,
  targetFirstComments: readonly TargetFirstComment[] | undefined,
): readonly string[] => {
  const prefix = `${platform}:`;
  const idsWithTarget = pipe(
    Object.keys(targetIdByKey ?? {}),
    Array.filter((key) => key.startsWith(prefix)),
    Array.map((key) => key.slice(prefix.length)),
  );
  const idsWithFirstComment = pipe(
    targetFirstComments ?? [],
    Array.filter((entry) => entry.platform === platform),
    Array.map((entry) => entry.socialAccountId),
  );
  const ids = pipe(
    [...idsWithTarget, ...idsWithFirstComment],
    Array.map((id) => id.trim()),
    Array.filter((id) => id.length > 0),
  );

  return [...new Set(ids)];
};

/**
 * The accounts a post goes to on one network: its own ones that can publish or, when none of them
 * can, the first account connected there (`usedFallbackConnection`).
 */
export const resolveTargetAccountsForPlatform = (
  platform: SocialPlatform,
  connections: readonly Pick<SampleConnection, "id" | "platform">[],
  existingTargetIdByKey: Readonly<Record<string, string>> | undefined,
  targetFirstComments: readonly TargetFirstComment[] | undefined,
) => {
  const live = connections.filter((item) => item.platform === platform);
  const targetedIds = targetedAccountIds(platform, existingTargetIdByKey, targetFirstComments);
  const keptIds = targetedIds.filter((id) => live.some((item) => item.id === id));
  if (Array.isReadonlyArrayNonEmpty(keptIds)) {
    return { accountIds: keptIds, targetedIds, usedFallbackConnection: false };
  }

  const fallback = live[0];

  return {
    accountIds: fallback !== undefined ? [fallback.id] : [],
    targetedIds,
    usedFallbackConnection: fallback !== undefined,
  };
};

/** The ID of this account's target: the one the post already has, or a new one. */
export const targetIdFor = (
  platform: string,
  {
    accountId,
    existing,
  }: {
    readonly accountId: string;
    readonly existing?: Readonly<Record<string, string>> | undefined;
  },
): string => {
  const current = (existing?.[`${platform}:${accountId}`] ?? existing?.[platform])?.trim() ?? "";
  const safeAccountId = accountId.replaceAll(/[^A-Za-z0-9_-]/gu, "_");

  return current.length > 0 ? current : `tgt_${platform}_${safeAccountId}`.slice(0, 128);
};

/** The same accounts with target IDs of their own, for a copy of the post. */
export const copyTargetIds = (
  targetIdByKey: Readonly<Record<string, string>> | undefined,
): Readonly<Record<string, string>> | undefined => {
  const entries = Object.keys(targetIdByKey ?? {}).flatMap((key) => {
    const [platform = "", ...accountId] = key.split(":");

    return accountId.length > 0
      ? [[key, targetIdFor(platform, { accountId: accountId.join(":") })] as const]
      : [];
  });

  return Array.match(entries, {
    onEmpty: () => undefined,
    onNonEmpty: () => Object.fromEntries(entries),
  });
};

/**
 * The first comment of a post whose accounts don't share one, or `undefined`. On a fallback
 * connection, the new account takes the network's comment when there is only one.
 */
export const firstCommentForTarget = (
  platform: SocialPlatform,
  accountId: string,
  targetFirstComments: readonly TargetFirstComment[],
  usedFallbackConnection: boolean,
): string | undefined => {
  const entries = targetFirstComments.filter((entry) => entry.platform === platform);
  const matched =
    entries.find((entry) => entry.socialAccountId === accountId) ??
    entries.find((entry) => entry.socialAccountId.trim().length === 0);
  if (matched !== undefined) {
    return matched.firstComment.trim() || undefined;
  }

  const comments = new Set(entries.flatMap((entry) => entry.firstComment.trim() || []));
  const [only] = comments;

  return usedFallbackConnection && comments.size === 1 ? only : undefined;
};

/** What a draft holds for each account, by `platform:accountId`. */
interface AccountContent {
  readonly loadedSettings?: LoadedSettings | undefined;
  readonly preservedParts?: PreservedPostParts | undefined;
  readonly targetFirstComments?: readonly TargetFirstComment[] | undefined;
  readonly targetIdByKey?: Readonly<Record<string, string>> | undefined;
}

/** The accounts of one network after a save. */
interface SavedAccounts {
  /** True for an account the post went to, and for every account of another network. */
  readonly isSaved: (key: string) => boolean;
  readonly platform: SocialPlatform;
  /** The account that replaced all the ones the post had. */
  readonly replacementId: string | undefined;
  /** The accounts the post had before. */
  readonly targetedIds: readonly string[];
}

const settingsAfterSave = (
  { loadedSettings }: AccountContent,
  { platform, replacementId, targetedIds }: SavedAccounts,
) => {
  if (loadedSettings === undefined || replacementId === undefined) {
    return {};
  }
  const options = replacedOptions(platform, loadedSettings, targetedIds);

  // The settings of an account that left stay: the composer may still show them.
  return options !== undefined
    ? {
        loadedSettings: {
          ...loadedSettings,
          optionsByKey: {
            ...loadedSettings.optionsByKey,
            [`${platform}:${replacementId}`]: options,
          },
        },
      }
    : {};
};

const ownVersionsAfterSave = (
  { preservedParts }: AccountContent,
  { isSaved, platform, replacementId }: SavedAccounts,
) => {
  if (preservedParts?.overridePartsByTargetKey === undefined) {
    return {};
  }
  const parts =
    replacementId !== undefined
      ? overridePartsForTarget(preservedParts, platform, replacementId, true)
      : undefined;

  return {
    preservedParts: {
      ...preservedParts,
      overridePartsByTargetKey: {
        ...Record.filter(preservedParts.overridePartsByTargetKey, (_parts, key) => isSaved(key)),
        ...(parts !== undefined ? { [`${platform}:${replacementId ?? ""}`]: parts } : {}),
      },
    },
  };
};

const commentsAfterSave = (
  { targetFirstComments }: AccountContent,
  { isSaved, platform, replacementId }: SavedAccounts,
) => {
  if (targetFirstComments === undefined) {
    return {};
  }
  if (replacementId === undefined) {
    return {
      // A comment without an account is for all of them.
      targetFirstComments: targetFirstComments.filter(
        ({ platform: network, socialAccountId }) =>
          socialAccountId.trim().length === 0 || isSaved(`${network}:${socialAccountId.trim()}`),
      ),
    };
  }
  const firstComment = firstCommentForTarget(platform, replacementId, targetFirstComments, true);

  return {
    targetFirstComments: [
      ...targetFirstComments.filter((entry) => entry.platform !== platform),
      ...(firstComment !== undefined
        ? [{ firstComment, platform, socialAccountId: replacementId }]
        : []),
    ],
  };
};

const withAccountsOfPlatform = <Draft extends AccountContent>(
  draft: Draft,
  platform: SocialPlatform,
  savedTargetIds: Readonly<Record<string, string>>,
): Draft => {
  const { accountIds, targetedIds, usedFallbackConnection } = resolveTargetAccountsForPlatform(
    platform,
    Object.keys(savedTargetIds).map((key) => ({ id: key.slice(platform.length + 1), platform })),
    draft.targetIdByKey,
    draft.targetFirstComments,
  );
  const isSaved = (key: string) => !key.startsWith(`${platform}:`) || key in savedTargetIds;
  const accounts = {
    isSaved,
    platform,
    replacementId: usedFallbackConnection ? accountIds[0] : undefined,
    targetedIds,
  };

  return {
    ...draft,
    ...settingsAfterSave(draft, accounts),
    ...ownVersionsAfterSave(draft, accounts),
    ...commentsAfterSave(draft, accounts),
    targetIdByKey: {
      ...Record.filter(draft.targetIdByKey ?? {}, (_targetId, key) => isSaved(key)),
      ...savedTargetIds,
    },
  };
};

/**
 * The draft once its post is saved for the accounts in `savedTargetIdByKey`. What it held for an
 * account that was replaced now belongs to the replacement, so the next save starts from there.
 */
export const withSavedAccounts = <Draft extends AccountContent>(
  draft: Draft,
  platforms: readonly SocialPlatform[],
  savedTargetIdByKey: Readonly<Record<string, string>>,
): Draft =>
  platforms.reduce((current, platform) => {
    const targetIds = Record.filter(savedTargetIdByKey, (_id, key) =>
      key.startsWith(`${platform}:`),
    );

    return Object.keys(targetIds).length > 0
      ? withAccountsOfPlatform(current, platform, targetIds)
      : current;
  }, draft);
