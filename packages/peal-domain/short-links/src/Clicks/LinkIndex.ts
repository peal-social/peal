import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type CalendarDay } from "peal-domain-shared/CalendarDay";
import { pageCursor } from "peal-domain-shared/PageCursor";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ShortCode } from "../Link/Link.id.ts";
import { Part } from "../Link/Part.ts";
import { type ClickRange, inRange } from "./ClickRange.ts";

/** One short link as the index keeps it. In production: today's `short-links.links` row. */
export const LinkRow = Schema.Struct({
  code: ShortCode,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  postId: PostId,
  targetId: PostTargetId,
  part: Part,
  destination: Schema.String,
  createdAt: Schema.DateTimeUtc,
  disabled: Schema.Boolean,
});
export type LinkRow = typeof LinkRow.Type;

/** One link of the list: the link, and its clicks over the days asked. */
export const ListedLink = Schema.Struct({ ...LinkRow.fields, clicks: Schema.Int });
export type ListedLink = typeof ListedLink.Type;

/** Where a page ends, newest first: the last link's create time, then its code. */
const PageEnd = Schema.Struct({ createdAt: Schema.Finite, code: ShortCode });
type PageEnd = typeof PageEnd.Type;
const PageCursor = pageCursor(PageEnd);

/** The `after` a page's last row gives the next page. */
export const cursorOf = (row: LinkRow): string =>
  PageCursor.encode({
    createdAt: DateTime.toEpochMillis(row.createdAt),
    code: row.code,
  });

/** Where the next page starts; none for a string that is no cursor of this order. */
export const parseCursor = Schema.decodeUnknownOption(PageCursor.codec);

/** Which of a workspace's links the list shows. */
export interface LinkFilter {
  readonly socialAccountId: Option.Option<SocialAccountId>;
  readonly postId: Option.Option<PostId>;
}

/**
 * The short-link index outside the model: the `LinkLedger` projection writes
 * it and the `List` query reads it. Production backs it with
 * today's Postgres tables; stories and tests with memory.
 */
export class LinkIndex extends Context.Service<
  LinkIndex,
  {
    /** Keeps the link, or leaves it as it is when the index has it. */
    readonly putLink: (row: LinkRow) => Effect.Effect<void>;
    readonly setDisabled: (code: ShortCode, disabled: boolean) => Effect.Effect<void>;
    /** Sets a link's count for a day; a lower count than the index holds is a replay, and ignored. */
    readonly putDay: (code: ShortCode, day: CalendarDay, clicks: number) => Effect.Effect<void>;
    /** One page of a workspace's links, newest first, each with its clicks over the range. */
    readonly list: (
      workspaceId: WorkspaceId,
      filter: LinkFilter,
      range: ClickRange,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<ListedLink>>;
  }
>()("ShortLinks/LinkIndex") {}

const newestFirst = (a: LinkRow, b: LinkRow): number => {
  const byTime = DateTime.toEpochMillis(b.createdAt) - DateTime.toEpochMillis(a.createdAt);
  if (byTime !== 0) return byTime;
  if (a.code < b.code) return 1;
  if (a.code > b.code) return -1;
  return 0;
};

const after =
  (end: PageEnd) =>
  (row: LinkRow): boolean => {
    const at = DateTime.toEpochMillis(row.createdAt);
    return at < end.createdAt || (at === end.createdAt && row.code < end.code);
  };

/** An index in memory, for stories and tests. */
export const memoryLinkIndex = () => {
  const links = new Map<ShortCode, LinkRow>();
  const days = new Map<ShortCode, Map<CalendarDay, number>>();
  return Layer.succeed(LinkIndex, {
    putLink: (row) =>
      Effect.sync(() => {
        if (!links.has(row.code)) links.set(row.code, row);
      }),
    setDisabled: (code, disabled) =>
      Effect.sync(() => {
        const row = links.get(code);
        if (row !== undefined) links.set(code, { ...row, disabled });
      }),
    putDay: (code, day, clicks) =>
      Effect.sync(() => {
        const counts = days.get(code) ?? new Map<CalendarDay, number>();
        counts.set(day, Math.max(counts.get(day) ?? 0, clicks));
        days.set(code, counts);
      }),
    list: (workspaceId, filter, range, page) =>
      Effect.sync(() => {
        const rows = [...links.values()]
          .filter(
            (row) =>
              row.workspaceId === workspaceId &&
              Option.match(filter.socialAccountId, {
                onNone: () => true,
                onSome: (id) => id === row.socialAccountId,
              }) &&
              Option.match(filter.postId, {
                onNone: () => true,
                onSome: (id) => id === row.postId,
              }),
          )
          .sort(newestFirst)
          .filter(Option.match(page.after, { onNone: () => () => true, onSome: after }));
        const entries = rows.slice(0, page.take).map((row) => {
          let clicks = 0;
          for (const [day, count] of days.get(row.code) ?? []) {
            if (inRange(day, range)) clicks += count;
          }
          return { ...row, clicks };
        });
        const last = entries.at(-1);
        return {
          entries,
          cursor: rows.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
  });
};

/** A fresh index in memory each time it is built. */
export const MemoryLinkIndex = Layer.suspend(memoryLinkIndex);
