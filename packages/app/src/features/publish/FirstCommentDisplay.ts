import { socialPlatformMeta } from "@peal/ui/app";
import type { SampleConnection, TargetFirstComment } from "../../state/WorkspaceData.ts";

interface FormattedFirstCommentLine {
  readonly formatted: string;
  readonly key: string;
  readonly label: string;
  readonly text: string;
}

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
  const countByPlatform = new Map<TargetFirstComment["platform"], number>();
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
 * Formats every distinct non-empty first comment for a post so reviewers never
 * miss per-target comments across different platforms or multiple accounts on
 * the same platform.
 */
export const formatFirstCommentLines = (input: {
  readonly connections?: readonly SampleConnection[] | undefined;
  readonly firstComment: string;
  readonly targetFirstComments?: readonly TargetFirstComment[] | undefined;
}): readonly FormattedFirstCommentLine[] => {
  const entries = (input.targetFirstComments ?? [])
    .map((entry) => ({
      firstComment: entry.firstComment.trim(),
      platform: entry.platform,
      socialAccountId: entry.socialAccountId.trim(),
    }))
    .filter((entry) => entry.firstComment.length > 0);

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

  const distinctTexts = new Set(entries.map((entry) => entry.firstComment));
  if (distinctTexts.size === 1) {
    const shared = entries[0]?.firstComment ?? "";
    return [
      {
        formatted: `First comment: ${shared}`,
        key: "shared",
        label: "First comment",
        text: shared,
      },
    ];
  }

  return formatDistinctTargetLines(entries, input.connections);
};
