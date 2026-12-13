import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Author } from "../Comment/CommentStore.ts";
import { afterEnd, cursorOf, newestFirst, type PageEnd } from "../Page.ts";
import { MentionId } from "./Mention.id.ts";

/** Platforms that expose public brand mentions/tags in the inbox. */
export const MentionPlatform = Schema.Literals(["instagram", "facebook", "linkedin"]);
export type MentionPlatform = typeof MentionPlatform.Type;

/** Surface where the mention occurred. */
export const MentionKind = Schema.Literals(["media", "comment", "post", "share"]);
export type MentionKind = typeof MentionKind.Type;

/**
 * A public mention or tag of a connected social account (Instagram, Facebook
 * Page, or LinkedIn Organization Page), kept outside the event log.
 */
export const MentionFact = Schema.Struct({
  mentionId: MentionId,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  platform: MentionPlatform,
  platformMentionId: Schema.String,
  kind: MentionKind,
  mediaId: Schema.NullOr(Schema.String),
  commentId: Schema.NullOr(Schema.String),
  author: Schema.NullOr(Author),
  text: Schema.String,
  permalink: Schema.NullOr(Schema.String),
  mentionedAt: Schema.DateTimeUtc,
  receivedAt: Schema.DateTimeUtc,
  repliedAt: Schema.NullOr(Schema.DateTimeUtc),
  lastReplyId: Schema.NullOr(Schema.String),
});
export type MentionFact = typeof MentionFact.Type;

/** Filter for listing a workspace's mentions. */
export interface MentionFilter {
  readonly socialAccountId?: SocialAccountId;
  readonly mentionId?: MentionId;
  readonly platform?: MentionPlatform;
  readonly kind?: MentionKind;
  readonly replied?: boolean;
}

/**
 * Store of brand mentions and tags across connected social accounts, outside
 * the event log. Nothing here reaches a log, trace, event, or webhook payload.
 */
export class MentionStore extends Context.Service<
  MentionStore,
  {
    /** Upserts mentions and returns the newly seen rows (never previously stored). */
    readonly upsert: (mentions: ReadonlyArray<MentionFact>) => Effect.Effect<{
      readonly received: ReadonlyArray<MentionFact>;
    }>;
    readonly get: (mentionId: MentionId) => Effect.Effect<Option.Option<MentionFact>>;
    readonly markReplied: (
      mentionId: MentionId,
      replyId: string,
      at: DateTime.Utc,
    ) => Effect.Effect<void>;
    readonly page: (
      workspaceId: WorkspaceId,
      filter: MentionFilter,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<MentionFact>>;
    readonly forgetSocialAccount: (socialAccountId: SocialAccountId) => Effect.Effect<void>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Inbox/MentionStore") {}

/** In-memory mention store for stories and tests. */
export const memoryMentionStore = (rows: Map<string, MentionFact> = new Map()) => {
  const calls: Array<string> = [];
  const layer = Layer.succeed(MentionStore, {
    upsert: (mentions) =>
      Effect.sync(() => {
        const received: Array<MentionFact> = [];
        for (const mention of mentions) {
          const existing = rows.get(mention.mentionId);
          if (existing === undefined) {
            received.push(mention);
            rows.set(mention.mentionId, mention);
          } else {
            rows.set(mention.mentionId, {
              ...mention,
              receivedAt: existing.receivedAt,
              repliedAt: existing.repliedAt ?? mention.repliedAt,
              lastReplyId: existing.lastReplyId ?? mention.lastReplyId,
            });
          }
        }
        return { received };
      }),
    get: (mentionId) => Effect.sync(() => Option.fromUndefinedOr(rows.get(mentionId))),
    markReplied: (mentionId, replyId, at) =>
      Effect.sync(() => {
        const existing = rows.get(mentionId);
        if (existing !== undefined) {
          rows.set(mentionId, { ...existing, repliedAt: at, lastReplyId: replyId });
        }
      }),
    page: (workspaceId, filter, page) =>
      Effect.sync(() => {
        const all = rows
          .values()
          .filter((row) => {
            if (row.workspaceId !== workspaceId) return false;
            if (
              filter.socialAccountId !== undefined &&
              row.socialAccountId !== filter.socialAccountId
            )
              return false;
            if (filter.mentionId !== undefined && row.mentionId !== filter.mentionId) return false;
            if (filter.platform !== undefined && row.platform !== filter.platform) return false;
            if (filter.kind !== undefined && row.kind !== filter.kind) return false;
            if (filter.replied !== undefined && (row.repliedAt !== null) !== filter.replied)
              return false;
            return true;
          })
          .map((row) => ({ at: row.mentionedAt, id: row.mentionId, row }))
          .toArray()
          .sort(newestFirst)
          .filter((entry) =>
            Option.match(page.after, { onNone: () => true, onSome: (end) => afterEnd(end)(entry) }),
          );
        const entries = all.slice(0, page.take);
        const last = entries.at(-1);
        return {
          entries: entries.map((entry) => entry.row),
          cursor: all.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
    forgetSocialAccount: (socialAccountId) =>
      Effect.sync(() => {
        calls.push(`forgetSocialAccount:${socialAccountId}`);
        for (const [id, row] of rows) {
          if (row.socialAccountId === socialAccountId) rows.delete(id);
        }
      }),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        calls.push(`removeWorkspace:${workspaceId}`);
        for (const [id, row] of rows) {
          if (row.workspaceId === workspaceId) rows.delete(id);
        }
      }),
  });
  return { layer, rows, calls };
};
