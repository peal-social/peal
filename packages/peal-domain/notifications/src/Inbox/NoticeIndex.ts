import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Kind } from "../Notice/Kind.ts";
import { NoticeId } from "../Notice/Notice.id.ts";

/** One notice as its reader's list shows it. */
export const Row = Schema.Struct({
  noticeId: NoticeId,
  workspaceId: WorkspaceId,
  kind: Kind,
  issuedAt: Schema.DateTimeUtc,
  /** Read by the person, or resolved by someone. */
  read: Schema.Boolean,
});
export type Row = typeof Row.Type;

/** A notice as it was asked for. */
export interface Issue {
  readonly noticeId: NoticeId;
  readonly workspaceId: WorkspaceId;
  readonly kind: Kind;
  readonly issuedAt: DateTime.Utc;
}

/** Where a page ends, newest first: the last notice's time, then its id. */
export interface PageEnd {
  readonly issuedAt: number;
  readonly noticeId: string;
}

export const cursorOf = (row: Row): string =>
  `${DateTime.toEpochMillis(row.issuedAt)}.${row.noticeId}`;

/** Where the next page starts; undefined for a string that is no cursor of this list. */
export const parseCursor = (cursor: string): PageEnd | undefined => {
  const dot = cursor.indexOf(".");
  const issuedAt = Number(cursor.slice(0, dot));
  return dot > 0 && Number.isInteger(issuedAt) && dot < cursor.length - 1
    ? { issuedAt, noticeId: cursor.slice(dot + 1) }
    : undefined;
};

/**
 * The notices' index outside the model: the `NoticeLedger` and `ReadLedger`
 * projections write it, the `List` and `Unread` queries and the workspace's
 * erasure read it. Every write is safe to make twice. Production backs it
 * with Postgres; stories with memory.
 */
export class NoticeIndex extends Context.Service<
  NoticeIndex,
  {
    readonly issue: (notices: ReadonlyArray<Issue>) => Effect.Effect<void>;
    readonly address: (noticeId: NoticeId, userIds: ReadonlyArray<UserId>) => Effect.Effect<void>;
    readonly resolve: (noticeId: NoticeId) => Effect.Effect<void>;
    readonly read: (userId: UserId, noticeId: NoticeId) => Effect.Effect<void>;
    readonly readAll: (userId: UserId, upTo: DateTime.Utc) => Effect.Effect<void>;
    /** Removes every row of the person. */
    readonly forget: (userId: UserId) => Effect.Effect<void>;
    /** Removes a notice and its readers' rows. */
    readonly remove: (noticeId: NoticeId) => Effect.Effect<void>;
    /** One page of the person's notices, newest first, unread ones only if asked. */
    readonly page: (
      userId: UserId,
      unreadOnly: boolean,
      page: { readonly after: PageEnd | undefined; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<Row>>;
    readonly unread: (userId: UserId) => Effect.Effect<number>;
    /** Every notice of the workspace. */
    readonly ofWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<ReadonlyArray<NoticeId>>;
  }
>()("Peal/NoticeIndex") {}

interface Stored extends Issue {
  resolved: boolean;
}

/** A fresh index in memory each time the Layer is built, for stories and tests. */
export const MemoryNoticeIndex = Layer.suspend(() => memoryNoticeIndex());

/** An index in memory, for stories and tests. */
export const memoryNoticeIndex = () => {
  const notices = new Map<string, Stored>();
  const readers = new Map<string, { noticeId: NoticeId; userId: UserId; read: boolean }>();
  const inboxes = new Map<string, { readUpTo: DateTime.Utc | null; forgotten: boolean }>();
  const readMarks = new Map<string, Set<string>>();
  const rowsOf = (userId: UserId): ReadonlyArray<Row> =>
    [...readers.values()]
      .filter((reader) => reader.userId === userId)
      .flatMap((reader) => {
        const notice = notices.get(reader.noticeId);
        return notice === undefined
          ? []
          : [
              {
                noticeId: notice.noticeId,
                workspaceId: notice.workspaceId,
                kind: notice.kind,
                issuedAt: notice.issuedAt,
                read: reader.read || notice.resolved,
              },
            ];
      })
      .sort((a, b) => {
        const delta = DateTime.toEpochMillis(b.issuedAt) - DateTime.toEpochMillis(a.issuedAt);
        if (delta !== 0) return delta;
        if (a.noticeId < b.noticeId) return 1;
        if (a.noticeId > b.noticeId) return -1;
        return 0;
      });
  return Layer.succeed(NoticeIndex, {
    issue: (issued) =>
      Effect.sync(() => {
        for (const notice of issued)
          if (!notices.has(notice.noticeId))
            notices.set(notice.noticeId, { ...notice, resolved: false });
      }),
    address: (noticeId, userIds) =>
      Effect.sync(() => {
        const notice = notices.get(noticeId);
        if (notice === undefined) return;
        for (const userId of userIds) {
          const inbox = inboxes.get(userId);
          if (inbox?.forgotten) continue;
          const marks = readMarks.get(userId);
          const preRead = marks?.delete(noticeId) ?? false;
          if (marks !== undefined && marks.size === 0) readMarks.delete(userId);
          const coveredByReadAll =
            inbox !== undefined &&
            inbox.readUpTo !== null &&
            DateTime.isLessThanOrEqualTo(notice.issuedAt, inbox.readUpTo);
          const read = preRead || coveredByReadAll;
          const key = `${noticeId}/${userId}`;
          const existing = readers.get(key);
          if (existing === undefined) {
            readers.set(key, { noticeId, userId, read });
          } else if (read) {
            existing.read = true;
          }
        }
      }),
    resolve: (noticeId) =>
      Effect.sync(() => {
        const notice = notices.get(noticeId);
        if (notice !== undefined) notice.resolved = true;
      }),
    read: (userId, noticeId) =>
      Effect.sync(() => {
        if (inboxes.get(userId)?.forgotten) return;
        const row = readers.get(`${noticeId}/${userId}`);
        if (row !== undefined) {
          row.read = true;
          return;
        }
        let marks = readMarks.get(userId);
        if (marks === undefined) {
          marks = new Set();
          readMarks.set(userId, marks);
        }
        marks.add(noticeId);
      }),
    readAll: (userId, upTo) =>
      Effect.sync(() => {
        const inbox = inboxes.get(userId);
        if (inbox?.forgotten) return;
        const effective =
          inbox !== undefined &&
          inbox.readUpTo !== null &&
          DateTime.isGreaterThan(inbox.readUpTo, upTo)
            ? inbox.readUpTo
            : upTo;
        inboxes.set(userId, { readUpTo: effective, forgotten: false });
        for (const reader of readers.values()) {
          const notice = notices.get(reader.noticeId);
          if (
            reader.userId === userId &&
            notice !== undefined &&
            DateTime.isLessThanOrEqualTo(notice.issuedAt, effective)
          ) {
            reader.read = true;
          }
        }
      }),
    forget: (userId) =>
      Effect.sync(() => {
        inboxes.set(userId, { readUpTo: null, forgotten: true });
        for (const [key, reader] of readers) if (reader.userId === userId) readers.delete(key);
        readMarks.delete(userId);
      }),
    remove: (noticeId) =>
      Effect.sync(() => {
        notices.delete(noticeId);
        for (const [key, reader] of readers) if (reader.noticeId === noticeId) readers.delete(key);
        for (const [userId, marks] of readMarks) {
          marks.delete(noticeId);
          if (marks.size === 0) readMarks.delete(userId);
        }
      }),
    page: (userId, unreadOnly, page) =>
      Effect.sync(() => {
        const end = page.after;
        const rows = rowsOf(userId)
          .filter((row) => !unreadOnly || !row.read)
          .filter((row) => {
            if (end === undefined) return true;
            const at = DateTime.toEpochMillis(row.issuedAt);
            return at < end.issuedAt || (at === end.issuedAt && row.noticeId < end.noticeId);
          });
        const entries = rows.slice(0, page.take);
        const last = entries[entries.length - 1];
        return {
          entries,
          cursor: rows.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
    unread: (userId) => Effect.sync(() => rowsOf(userId).filter((row) => !row.read).length),
    ofWorkspace: (workspaceId) =>
      Effect.sync(() =>
        notices
          .values()
          .filter((notice) => notice.workspaceId === workspaceId)
          .map((notice) => notice.noticeId)
          .toArray(),
      ),
  });
};
