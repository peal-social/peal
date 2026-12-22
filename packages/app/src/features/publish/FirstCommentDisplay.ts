import type { SocialPlatform } from "@peal/shared/Platforms";
import { socialPlatformMeta } from "@peal/ui/app";
import type { SampleConnection, TargetFirstComment } from "../../state/WorkspaceData.ts";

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

const resolveAccountDisambiguator = (
  entry: TargetFirstComment,
  connections: readonly SampleConnection[] | undefined,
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
  connections: readonly SampleConnection[] | undefined,
): readonly FormattedFirstCommentLine[] => {
  const countByPlatform = new Map<SocialPlatform, number>();
  for (const entry of entries) {
    countByPlatform.set(entry.platform, (countByPlatform.get(entry.platform) ?? 0) + 1);
  }

  const seenLines = new Set<string>();
  const lines: FormattedFirstCommentLine[] = [];

  for (const [idx, entry] of entries.entries()) {
    const platformLabel = socialPlatformMeta[entry.platform].label;
    const duplicatePlatform = (countByPlatform.get(entry.platform) ?? 0) > 1;
    const label = duplicatePlatform
      ? `First comment (${platformLabel} · ${resolveAccountDisambiguator(entry, connections, idx)})`
      : `First comment (${platformLabel})`;
    const formatted = `${label}: ${entry.firstComment}`;
    if (seenLines.has(formatted)) {
      continue;
    }
    seenLines.add(formatted);

    lines.push({
      formatted,
      key: `${entry.platform}:${entry.socialAccountId}:${String(idx)}`,
      label,
      text: entry.firstComment,
    });
  }

  return lines;
};

/**
 * Returns true when `targetFirstComments` carries differing comments across targets
 * or applies only to a subset of the post's target platforms.
 */
export const hasDistinctOrSubsetTargetComments = (input: {
  readonly platforms?: readonly SocialPlatform[] | undefined;
  readonly targetFirstComments?: readonly TargetFirstComment[] | undefined;
}): boolean => {
  const entries = normalizeTargetComments(input.targetFirstComments);
  if (entries.length === 0) {
    return false;
  }

  const distinctTexts = new Set(entries.map((entry) => entry.firstComment));
  if (distinctTexts.size > 1) {
    return true;
  }

  const commentPlatforms = new Set(entries.map((entry) => entry.platform));
  return (input.platforms ?? []).some((platform) => !commentPlatforms.has(platform));
};

/**
 * Formats every distinct non-empty first comment for a post so reviewers never
 * miss per-target comments across different platforms, subsets of targets, or
 * multiple accounts on the same platform.
 */
export const formatFirstCommentLines = (input: {
  readonly connections?: readonly SampleConnection[] | undefined;
  readonly firstComment: string;
  readonly platforms?: readonly SocialPlatform[] | undefined;
  readonly targetFirstComments?: readonly TargetFirstComment[] | undefined;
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
    return formatDistinctTargetLines(entries, input.connections);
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
