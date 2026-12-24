import type { SocialPlatform } from "@peal/shared/Platforms";
import type { SampleConnection, TargetFirstComment } from "./WorkspaceData.ts";

const targetedAccountIds = (
  platform: SocialPlatform,
  targetIdByKey: Readonly<Record<string, string>> | undefined,
  targetFirstComments: readonly TargetFirstComment[] | undefined,
): readonly string[] => {
  const prefix = `${platform}:`;
  const ids = [
    ...Object.keys(targetIdByKey ?? {}).flatMap((key) =>
      key.startsWith(prefix) ? [key.slice(prefix.length)] : [],
    ),
    ...(targetFirstComments ?? []).flatMap((entry) =>
      entry.platform === platform ? [entry.socialAccountId] : [],
    ),
  ].flatMap((id) => (id.trim().length > 0 ? [id.trim()] : []));

  return [...new Set(ids)];
};

/**
 * The accounts a post goes to on one network: its own ones that can publish or, when none of them
 * can, the first account connected there (`usedFallbackConnection`).
 */
export const resolveTargetAccountsForPlatform = (
  platform: SocialPlatform,
  connections: readonly SampleConnection[],
  existingTargetIdByKey: Readonly<Record<string, string>> | undefined,
  targetFirstComments: readonly TargetFirstComment[] | undefined,
) => {
  const live = connections.filter((item) => item.platform === platform);
  const targetedIds = targetedAccountIds(platform, existingTargetIdByKey, targetFirstComments);
  const keptIds = targetedIds.filter((id) => live.some((item) => item.id === id));
  if (keptIds.length > 0) {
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
  accountId: string,
  existing?: Readonly<Record<string, string>>,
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

    return accountId.length > 0 ? [[key, targetIdFor(platform, accountId.join(":"))] as const] : [];
  });

  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
};
