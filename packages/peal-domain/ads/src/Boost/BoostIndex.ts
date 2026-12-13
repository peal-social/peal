import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { pageCursor } from "peal-domain-shared/PageCursor";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AdAccountId } from "../AdAccount/AdAccount.id.ts";
import { Amount, Currency } from "../Money.ts";
import { BoostId } from "./Boost.id.ts";
import { StatusName } from "./BoostState.ts";

/**
 * One boost of a workspace, as the `BoostLedger` projection keeps it: what
 * the `Boosts` list answers. Amounts and ids only: never the targeting,
 * the beneficiary or the payer, which stay in the boost's own history.
 */
export const BoostRow = Schema.Struct({
  boostId: BoostId,
  workspaceId: WorkspaceId,
  adAccountId: AdAccountId,
  postId: PostId,
  status: StatusName,
  committed: Amount,
  currency: Currency,
  startsAt: Schema.DateTimeUtc,
  endsAt: Schema.DateTimeUtc,
  requestedAt: Schema.DateTimeUtc,
});
export type BoostRow = typeof BoostRow.Type;

/** What a later event changes on a boost's row. */
export interface BoostChange {
  readonly status: StatusName;
  readonly committed?: number;
}

/** Where a page ends, newest first: the last boost's request time, then its id. */
const PageEnd = Schema.Struct({ requestedAt: Schema.Finite, id: Schema.String });
export type PageEnd = typeof PageEnd.Type;
const PageCursor = pageCursor(PageEnd);

export const cursorOf = (row: BoostRow): string =>
  PageCursor.encode({
    requestedAt: DateTime.toEpochMillis(row.requestedAt),
    id: row.boostId,
  });

/** Where the next page starts; none for a string that is no cursor of this list. */
export const parseCursor = Schema.decodeUnknownOption(PageCursor.codec);

/**
 * The boosts outside the model: the `BoostLedger` projection writes it, the
 * `Boosts` query reads it. Postgres in the server (`ads.boosts`), memory in
 * stories. A workspace's erasure keeps these rows: they are records of
 * money spent, with no personal field.
 */
export class BoostIndex extends Context.Service<
  BoostIndex,
  {
    /** Keeps a boost once: a replay leaves the row as it is. */
    readonly insert: (row: BoostRow) => Effect.Effect<void>;
    /** Sets the status (and what it commits, when named) of a boost the index has. */
    readonly update: (boostId: BoostId, change: BoostChange) => Effect.Effect<void>;
    /** One page of a workspace's boosts, newest first, of one account and of one post when named. */
    readonly page: (
      workspaceId: WorkspaceId,
      adAccountId: Option.Option<AdAccountId>,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
      postId?: Option.Option<PostId>,
    ) => Effect.Effect<Domain.Query.Page<BoostRow>>;
  }
>()("Peal/Ads/BoostIndex") {}

const newestFirst = (a: BoostRow, b: BoostRow): number => {
  const byTime = DateTime.toEpochMillis(b.requestedAt) - DateTime.toEpochMillis(a.requestedAt);
  if (byTime !== 0) return byTime;
  if (a.boostId < b.boostId) return 1;
  if (a.boostId > b.boostId) return -1;
  return 0;
};

/** The index in one process's memory, fresh each time it is built. */
export const MemoryBoostIndex = Layer.sync(BoostIndex, () => {
  const rows = new Map<string, BoostRow>();
  return BoostIndex.of({
    insert: (row) =>
      Effect.sync(() => {
        if (!rows.has(row.boostId)) rows.set(row.boostId, row);
      }),
    update: (boostId, change) =>
      Effect.sync(() => {
        const row = rows.get(boostId);
        if (row === undefined) return;
        rows.set(boostId, {
          ...row,
          status: change.status,
          ...(change.committed === undefined ? {} : { committed: change.committed }),
        });
      }),
    page: (workspaceId, adAccountId, page, postId = Option.none()) =>
      Effect.sync(() => {
        const all = [...rows.values()]
          .filter((row) => row.workspaceId === workspaceId)
          .filter((row) => Option.isNone(adAccountId) || row.adAccountId === adAccountId.value)
          .filter((row) => Option.isNone(postId) || row.postId === postId.value)
          .filter((row) =>
            Option.match(page.after, {
              onNone: () => true,
              onSome: (end) => {
                const at = DateTime.toEpochMillis(row.requestedAt);
                return at < end.requestedAt || (at === end.requestedAt && row.boostId < end.id);
              },
            }),
          )
          .sort(newestFirst);
        const entries = all.slice(0, page.take);
        const last = entries.at(-1);
        return {
          entries,
          cursor: all.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
  });
});
