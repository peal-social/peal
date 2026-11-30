import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { ThreadId } from "./Thread.id.ts";

/** A thread as the comments sweep finds it: whose it is, and when it is due (null once it ended). */
export const DueRow = Schema.Struct({
  threadId: ThreadId,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  platform: Platform,
  nextReadAt: Schema.NullOr(Schema.DateTimeUtc),
});
export type DueRow = typeof DueRow.Type;

/**
 * When each thread is due, outside the model: the `Schedule` projection
 * writes it and the `Due` query reads it, for the server's comments sweep.
 * Production keeps it in Postgres; stories in memory. A row written again
 * converges on the last event's value; a thread ended or removed is never
 * due.
 */
export class ThreadIndex extends Context.Service<
  ThreadIndex,
  {
    readonly follow: (row: DueRow) => Effect.Effect<void>;
    readonly reschedule: (threadId: ThreadId, nextReadAt: DateTime.Utc | null) => Effect.Effect<void>;
    readonly remove: (threadId: ThreadId) => Effect.Effect<void>;
    /** The threads due at `before`, those that waited longest first, at most `limit`. */
    readonly due: (before: DateTime.Utc, limit: number) => Effect.Effect<ReadonlyArray<DueRow>>;
  }
>()("Peal/Inbox/ThreadIndex") {}

/** An index in memory, for stories and the local entry. */
export const memoryThreadIndex = () => {
  const rows = new Map<string, DueRow>();
  return Layer.succeed(ThreadIndex, {
    follow: (row) => Effect.sync(() => void rows.set(row.threadId, row)),
    reschedule: (threadId, nextReadAt) =>
      Effect.sync(() => {
        const row = rows.get(threadId);
        if (row !== undefined) rows.set(threadId, { ...row, nextReadAt });
      }),
    remove: (threadId) => Effect.sync(() => void rows.delete(threadId)),
    due: (before, limit) =>
      Effect.sync(() =>
        [...rows.values()]
          .filter((row) => row.nextReadAt !== null && DateTime.toEpochMillis(row.nextReadAt) <= DateTime.toEpochMillis(before))
          .sort((a, b) => DateTime.toEpochMillis(a.nextReadAt!) - DateTime.toEpochMillis(b.nextReadAt!))
          .slice(0, limit),
      ),
  });
};

export const MemoryThreadIndex = Layer.suspend(memoryThreadIndex);
