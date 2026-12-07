import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { patchEntry } from "peal-domain-shared/MemoryIndex";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";

/**
 * A social account whose messages are on, as the messages sweep finds it:
 * whose it is, its platform, since when its messages are on (only messages
 * sent since are told as received), and when they are due.
 */
export const MailboxRow = Schema.Struct({
  socialAccountId: SocialAccountId,
  workspaceId: WorkspaceId,
  platform: Platform,
  since: Schema.DateTimeUtc,
  nextReadAt: Schema.DateTimeUtc,
});
export type MailboxRow = typeof MailboxRow.Type;

/**
 * When each social account's messages are due, outside the model: the
 * `MailboxSchedule` projection writes it and the `DueMailboxes` query reads
 * it, for the server's messages sweep. A social account whose messages are
 * off has no row.
 */
export class MailboxIndex extends Context.Service<
  MailboxIndex,
  {
    readonly put: (row: MailboxRow) => Effect.Effect<void>;
    readonly reschedule: (
      socialAccountId: SocialAccountId,
      nextReadAt: DateTime.Utc,
    ) => Effect.Effect<void>;
    readonly remove: (socialAccountId: SocialAccountId) => Effect.Effect<void>;
    /** The social accounts due at `before`, those that waited longest first, at most `limit`. */
    readonly due: (before: DateTime.Utc, limit: number) => Effect.Effect<ReadonlyArray<MailboxRow>>;
  }
>()("Peal/Inbox/MailboxIndex") {}

/** In-memory `reschedule`, `remove`, and `due` operations over a keyed schedule map. */
export const memoryScheduleOps = <Row extends { readonly nextReadAt: DateTime.Utc }>(
  rows: Map<string, Row>,
) => ({
  reschedule: (id: string, nextReadAt: DateTime.Utc) =>
    patchEntry(rows, id, (row) => ({ ...row, nextReadAt })),
  remove: (id: string) => Effect.sync(() => void rows.delete(id)),
  due: (before: DateTime.Utc, limit: number) =>
    Effect.sync(() =>
      [...rows.values()]
        .filter((row) => DateTime.toEpochMillis(row.nextReadAt) <= DateTime.toEpochMillis(before))
        .sort((a, b) => DateTime.toEpochMillis(a.nextReadAt) - DateTime.toEpochMillis(b.nextReadAt))
        .slice(0, limit),
    ),
});

/** An index in memory over `rows`, for stories and tests. */
export const memoryMailboxIndexOf = (rows: Map<string, MailboxRow>) =>
  Layer.succeed(MailboxIndex, {
    put: (row) => Effect.sync(() => void rows.set(row.socialAccountId, row)),
    ...memoryScheduleOps(rows),
  });
