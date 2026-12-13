import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { digestOf, isWithinWindow } from "../Duplicates/Digest.ts";
import { sendAsCaller } from "../Post/Behalf.ts";
import type { Content } from "../Post/Content.ts";
import { SendPost } from "../Post/SendPost.command.ts";
import { sha256 } from "../Post/Sha256.ts";
import type { QueueId } from "../Queue/Slot.id.ts";
import type { TargetOptions } from "../Rules/TargetOptions.ts";
import { scheduleOf, type When } from "../Schedule/Schedule.ts";
import { type ImportedPost, readImport } from "./Rows.ts";

// From packages/peal-server/src/publishing/application/post-batches.ts on
// main: several posts in one request, each sent as one post is.

/** The most posts one batch sends. An import of a file sends up to `maxImportRows`. */
export const maxBatchPosts = 50;

/** More posts than one batch sends. */
export class BatchTooLarge extends Schema.TaggedError<
  BatchTooLarge,
  { readonly brand: unique symbol }
>()("BatchTooLarge", {
  maximum: Schema.Int,
}) {}

/** One post of a batch: what `SendPost` takes, but its ids, which the batch derives. */
export interface BatchItem {
  readonly content: Content;
  readonly targets: ReadonlyArray<{
    readonly socialAccountId: SocialAccountId;
    readonly options?: TargetOptions;
  }>;
  readonly when: When;
  readonly queueId: QueueId | null;
  readonly allowDuplicate: boolean;
  /** The item's own idempotency key, if the caller gave one; else the batch's key and the item's place. */
  readonly key: string | null;
}

/** The key an item is sent under: its own, or the batch's and its place, from 1. */
export const keyOf = (batchKey: string, index: number, item: BatchItem): string =>
  item.key ?? `${batchKey}#${index + 1}`;

/**
 * The id of the post an item makes, derived from the workspace and its key:
 * an item sent again, in this batch or another, names the post it made.
 */
export const postIdOf = (workspaceId: WorkspaceId, key: string): PostId =>
  PostId.make(`post-${sha256(`${workspaceId}\u0000${key}`).slice(0, 32)}`);

/** A post's target on one account: one per post and social account. */
export const targetIdOf = (postId: PostId, socialAccountId: SocialAccountId): PostTargetId =>
  PostTargetId.make(`${postId}/${socialAccountId}`);

/** The command id an item is sent under: the same key makes the same post, and answers it again. */
export const commandIdOf = (workspaceId: WorkspaceId, key: string): string =>
  `send:${workspaceId}:${key}`;

/** The `SendPost` an item of a batch is, with its derived ids. */
export const commandOf = (workspaceId: WorkspaceId, key: string, item: BatchItem): SendPost => {
  const postId = postIdOf(workspaceId, key);
  return SendPost.make({
    postId,
    workspaceId,
    content: item.content,
    targets: item.targets.map((target) => ({
      targetId: targetIdOf(postId, target.socialAccountId),
      socialAccountId: target.socialAccountId,
      ...(target.options === undefined ? {} : { options: target.options }),
    })),
    when: item.when,
    queueId: item.queueId,
    allowDuplicate: item.allowDuplicate,
  });
};

/** A row of an import, as a batch's item: a post of one part, with one text for all its social accounts. */
export const itemOf = (post: ImportedPost): BatchItem => ({
  content: {
    parts: [
      { text: post.text, media: post.media.map((id) => MediaAssetId.make(id)), delaySeconds: 0 },
    ],
  },
  targets: post.socialAccountIds.map((id) => ({ socialAccountId: SocialAccountId.make(id) })),
  when: post.when,
  queueId: null,
  allowDuplicate: post.allowDuplicate,
  key: post.key,
});

/**
 * Send several posts as the caller, in order, each as one post is sent
 * (`sendAsCaller`): never one decision for them all, so the plan's room goes
 * to the first ones and each is compared with the ones before it for the
 * same content on the same social account. One refused keeps no other from being
 * made, and nothing is undone. Sent again, each item answers the post its
 * key made. `limit` is `maxBatchPosts` for a request, `maxImportRows` for a
 * file.
 */
export const sendBatch = Effect.fn(function* (
  workspaceId: WorkspaceId,
  batchKey: string,
  items: ReadonlyArray<BatchItem>,
  limit: number = maxBatchPosts,
) {
  if (items.length > limit) return yield* BatchTooLarge.make({ maximum: limit });
  const outcomes = [];
  for (const [index, item] of items.entries()) {
    const key = keyOf(batchKey, index, item);
    const command = commandOf(workspaceId, key, item);
    outcomes.push({
      postId: command.postId,
      outcome: yield* sendAsCaller(workspaceId, command, commandIdOf(workspaceId, key)),
    });
  }

  return outcomes;
});

/**
 * An item that sends the same content as an earlier one of the same batch
 * to one of its social accounts, less than the duplicate window from it:
 * the item's place and the earlier one's, from 0, and the social accounts
 * both name. An item that allows duplicates, or whose time is a queue's or
 * already past, is compared with none. The posts the workspace already has
 * are the check's (`Validation`): this compares a file's rows with each
 * other, which no post knows yet.
 */
export const repeatsWithin = (
  items: ReadonlyArray<BatchItem>,
  now: DateTime.Utc,
): ReadonlyArray<{
  readonly index: number;
  readonly earlier: number;
  readonly socialAccountIds: ReadonlyArray<SocialAccountId>;
}> => {
  const timed = items.map((item) => {
    const schedule = item.when._tag === "NextSlot" ? undefined : scheduleOf(item.when, now);
    return schedule === undefined ? undefined : { at: schedule.at, digest: digestOf(item.content) };
  });
  return items.flatMap((item, index) => {
    const mine = timed[index];
    if (mine === undefined || item.allowDuplicate) return [];
    for (let earlier = 0; earlier < index; earlier += 1) {
      const theirs = timed[earlier];
      if (
        theirs === undefined ||
        theirs.digest !== mine.digest ||
        !isWithinWindow(theirs.at, mine.at)
      )
        continue;
      const shared = item.targets
        .map((target) => target.socialAccountId)
        .filter(
          (id) => items[earlier]?.targets.some((target) => target.socialAccountId === id) === true,
        );
      if (shared.length > 0) return [{ index, earlier, socialAccountIds: shared }];
    }
    return [];
  });
};

/** One row of a file, as the client imports it: unreadable, or the post it sends and how. */
export type PlannedRow =
  | {
      readonly _tag: "Unreadable";
      readonly row: number;
      readonly problems: ReadonlyArray<{
        readonly column: string;
        readonly problem: "invalid" | "missing";
      }>;
      readonly cellCount: { readonly expected: number; readonly found: number } | null;
    }
  | {
      readonly _tag: "Read";
      readonly row: number;
      readonly item: BatchItem;
      readonly command: SendPost;
      readonly commandId: string;
    };

/**
 * A file's posts, as a client imports them: each row read (`readImport`),
 * and for each one read, its item, the key it is sent under (its own, or
 * the import's key and its row), the `SendPost` that key makes and the
 * command id it is sent under, so a file sent twice makes each post once.
 * A dry run checks each command with `Validation` and the items against
 * each other with `repeatsWithin`; the import sends each command, in
 * order, only once every row passed. A file that cannot be read at all
 * fails with why (`ImportFault`).
 */
export const planOf = (workspaceId: WorkspaceId, importKey: string, file: string) =>
  Result.map(readImport(file), (rows) =>
    rows.map((row, index): PlannedRow => {
      if (Result.isFailure(row.post) || row.cellCount !== null) {
        return {
          _tag: "Unreadable",
          row: row.row,
          problems: Result.isFailure(row.post) ? row.post.failure : [],
          cellCount: row.cellCount,
        };
      }
      const item = itemOf(row.post.success);
      const key = keyOf(importKey, index, item);
      return {
        _tag: "Read",
        row: row.row,
        item,
        command: commandOf(workspaceId, key, item),
        commandId: commandIdOf(workspaceId, key),
      };
    }),
  );
