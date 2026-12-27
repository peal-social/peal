import type { SocialPlatform } from "@peal/shared/Platforms";
import { socialPlatformMeta } from "@peal/ui/app";
import type { SampleConnection, TargetFirstComment } from "../../state/WorkspaceData.ts";

type NamedAccount = Pick<SampleConnection, "handle" | "id" | "name">;

interface FormattedFirstCommentLine {
  readonly formatted: string;
  readonly key: string;
  readonly label: string;
  readonly text: string;
}

const normalizeTargetComments = (
  targetFirstComments: readonly TargetFirstComment[] | undefined,
): readonly TargetFirstComment[] =>
  (targetFirstComments ?? [])
    .map((entry) => ({
      firstComment: entry.firstComment.trim(),
      platform: entry.platform,
      socialAccountId: entry.socialAccountId.trim(),
    }))
    .filter((entry) => entry.firstComment.length > 0);

const countTargetAccountsByPlatform = (
  targetIdByKey: Readonly<Record<string, string>> | undefined,
): ReadonlyMap<string, number> => {
  const counts = new Map<string, number>();
  if (targetIdByKey === undefined) {
    return counts;
  }

  for (const key of Object.keys(targetIdByKey)) {
    const colonIdx = key.indexOf(":");
    if (colonIdx > 0) {
      const platform = key.slice(0, colonIdx);
      counts.set(platform, (counts.get(platform) ?? 0) + 1);
    }
  }

  return counts;
};

const resolveAccountDisambiguator = (
  entry: TargetFirstComment,
  connections: readonly NamedAccount[] | undefined,
  fallbackIndex: number,
): string => {
  const accountId = entry.socialAccountId.trim();
  const matched =
    accountId.length > 0
      ? connections?.find((connection) => connection.id === accountId)
      : undefined;
  const handle = matched?.handle.trim();
  if (handle !== undefined && handle.length > 0) {
    return handle;
  }

  const name = matched?.name.trim();
  if (name !== undefined && name.length > 0) {
    return name;
  }

  return accountId.length > 0 ? accountId : `#${String(fallbackIndex + 1)}`;
};

const formatDistinctTargetLines = (
  entries: readonly TargetFirstComment[],
  connections: readonly NamedAccount[] | undefined,
  targetAccountCounts: ReadonlyMap<string, number>,
): readonly FormattedFirstCommentLine[] => {
  const commentCountByPlatform = new Map<SocialPlatform, number>();
  for (const entry of entries) {
    commentCountByPlatform.set(
      entry.platform,
      (commentCountByPlatform.get(entry.platform) ?? 0) + 1,
    );
  }

  const seenLines = new Set<string>();
  const lines: FormattedFirstCommentLine[] = [];

  for (const [index, entry] of entries.entries()) {
    const platformLabel = socialPlatformMeta[entry.platform].label;
    const multipleOnPlatform =
      (commentCountByPlatform.get(entry.platform) ?? 0) > 1 ||
      (targetAccountCounts.get(entry.platform) ?? 0) > 1;
    const label = multipleOnPlatform
      ? `First comment (${platformLabel} · ${resolveAccountDisambiguator(entry, connections, index)})`
      : `First comment (${platformLabel})`;
    const formatted = `${label}: ${entry.firstComment}`;
    if (seenLines.has(formatted)) {
      continue;
    }
    seenLines.add(formatted);

    lines.push({
      formatted,
      key: `${entry.platform}:${entry.socialAccountId}:${String(index)}`,
      label,
      text: entry.firstComment,
    });
  }

  return lines;
};

/**
 * Returns true when `targetFirstComments` carries differing comments across targets
 * or applies only to a subset of the post's target platforms or accounts.
 */
export const hasDistinctOrSubsetTargetComments = (input: {
  readonly platforms?: readonly SocialPlatform[] | undefined;
  readonly targetFirstComments?: readonly TargetFirstComment[] | undefined;
  readonly targetIdByKey?: Readonly<Record<string, string>> | undefined;
}): boolean => {
  const entries = normalizeTargetComments(input.targetFirstComments);
  if (entries.length === 0) {
    return false;
  }

  const distinctTexts = new Set(entries.map((entry) => entry.firstComment));
  if (distinctTexts.size > 1) {
    return true;
  }

  const commentCountByPlatform = new Map<string, number>();
  for (const entry of entries) {
    commentCountByPlatform.set(
      entry.platform,
      (commentCountByPlatform.get(entry.platform) ?? 0) + 1,
    );
  }

  if ((input.platforms ?? []).some((platform) => !commentCountByPlatform.has(platform))) {
    return true;
  }

  const targetAccountCounts = countTargetAccountsByPlatform(input.targetIdByKey);
  for (const [platform, totalAccounts] of targetAccountCounts) {
    const commentedAccounts = commentCountByPlatform.get(platform) ?? 0;
    if (totalAccounts > commentedAccounts) {
      return true;
    }
  }

  return false;
};

/**
 * Formats every distinct non-empty first comment for a post so reviewers never
 * miss per-target comments across different platforms, subsets of targets, or
 * multiple accounts on the same platform.
 */
export const formatFirstCommentLines = (input: {
  readonly connections?: readonly NamedAccount[] | undefined;
  readonly firstComment: string;
  readonly platforms?: readonly SocialPlatform[] | undefined;
  readonly targetFirstComments?: readonly TargetFirstComment[] | undefined;
  readonly targetIdByKey?: Readonly<Record<string, string>> | undefined;
}): readonly FormattedFirstCommentLine[] => {
  const entries = normalizeTargetComments(input.targetFirstComments);

  if (entries.length === 0) {
    const trimmed = input.firstComment.trim();
    return trimmed.length === 0
      ? []
      : [
          {
            formatted: `First comment: ${trimmed}`,
            key: "single",
            label: "First comment",
            text: trimmed,
          },
        ];
  }

  if (hasDistinctOrSubsetTargetComments(input)) {
    return formatDistinctTargetLines(
      entries,
      input.connections,
      countTargetAccountsByPlatform(input.targetIdByKey),
    );
  }

  const shared = entries[0]?.firstComment ?? "";
  return [
    {
      formatted: `First comment: ${shared}`,
      key: "shared",
      label: "First comment",
      text: shared,
    },
  ];
};
