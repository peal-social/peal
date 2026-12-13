import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import {
  type Listed,
  type PageEnd,
  PostIndex,
  type PostRow,
} from "peal-domain-publishing/Post/PostIndex";
import type { UserId } from "peal-domain-shared/User.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";

/** The week a digest tells, in UTC: the seven days `from` to `to`, and the seven after, to `until`. */
export interface Range {
  readonly from: DateTime.Utc;
  readonly to: DateTime.Utc;
  readonly until: DateTime.Utc;
}

/** A post a digest names: its time and the start of its text. */
export interface Named {
  readonly at: DateTime.Utc;
  readonly excerpt: string;
}

/** What a digest tells of one workspace's posts. */
export interface Figures {
  readonly counts: {
    readonly wentOut: number;
    readonly failed: number;
    readonly unconfirmed: number;
    readonly scheduled: number;
    readonly awaitingApproval: number;
  };
  /** The first of those that went out in the week, by time. */
  readonly wentOut: ReadonlyArray<Named>;
  /** The first of those planned in the week after, by time. */
  readonly planned: ReadonlyArray<Named>;
}

/** Engagement with the week's posts, as analytics last counted it. */
export interface Engagement {
  readonly engagement: number;
  readonly impressions: Option.Option<number>;
}

/**
 * What a person's weekly digest is written from, read across the other
 * models when it goes out:
 *
 * - `workspacesOf`: every workspace the person is a member of now, from
 *   the access model's `WorkspacesOf` query on its internal Api.
 * - `weekOf`: a workspace's posts in the week, from publishing's index.
 *   Counts only: the start of a post's text is in its `Details`, which
 *   publishing serves to a member's session only, so no post is named.
 * - `engagementOf`: the week's engagement, from analytics, not hosted yet:
 *   none.
 */
export class DigestSources extends Context.Service<
  DigestSources,
  {
    readonly workspacesOf: (userId: UserId) => Effect.Effect<ReadonlyArray<WorkspaceId>>;
    readonly weekOf: (workspaceId: WorkspaceId, range: Range) => Effect.Effect<Figures>;
    readonly engagementOf: (
      workspaceId: WorkspaceId,
      range: Range,
    ) => Effect.Effect<Option.Option<Engagement>>;
  }
>()("Peal/Notifications/DigestSources") {}

const within = (at: DateTime.Utc | null, from: DateTime.Utc, to: DateTime.Utc) =>
  at !== null && DateTime.isGreaterThanOrEqualTo(at, from) && DateTime.isLessThan(at, to);

/** How many posts of one status a digest reads at most, a page of a hundred at a time. */
const readAtMost = 5_000;

/**
 * A workspace's week from publishing's {@link PostIndex}: the posts that
 * finished in the week by how they ended, and those scheduled or waiting
 * for an approval in the week after. The index lists by creation, newest
 * first, so each status is read through, up to `readAtMost`.
 */
export const weekFromIndex =
  (index: Context.Service.Shape<typeof PostIndex>) => (workspaceId: WorkspaceId, range: Range) =>
    Effect.gen(function* () {
      const rowsOf = (status: Listed) =>
        Effect.gen(function* () {
          const rows: Array<PostRow> = [];
          let after: Option.Option<PageEnd> = Option.none();
          while (rows.length < readAtMost) {
            const page = yield* index.page(workspaceId, { status }, { after, take: 100 });
            rows.push(...page.entries);
            const last = page.entries.at(-1);
            if (page.cursor === null || last === undefined) break;
            after = Option.some({
              sort: "createdDesc",
              at: DateTime.toEpochMillis(last.createdAt),
              id: last.postId,
            });
          }

          return rows;
        });
      const finished = (yield* rowsOf("finished")).filter((row) =>
        within(row.scheduledAt, range.from, range.to),
      );
      const ahead = (status: Listed) =>
        Effect.map(rowsOf(status), (rows) =>
          rows.filter((row) => within(row.scheduledAt, range.to, range.until)),
        );
      const scheduled = yield* ahead("scheduled");
      const awaiting = yield* ahead("pendingApproval");

      const ended = (results: ReadonlyArray<string>) =>
        finished.filter((row) => row.result !== null && results.includes(row.result)).length;
      return {
        counts: {
          wentOut: ended(["published", "partiallyPublished"]),
          failed: ended(["failed"]),
          unconfirmed: ended(["unconfirmed"]),
          scheduled: scheduled.length,
          awaitingApproval: awaiting.length,
        },
        wentOut: [],
        planned: [],
      };
    });

/** {@link DigestSources} from what the hosted models serve today (see the class). */
export const DigestSourcesLive = Layer.effect(
  DigestSources,
  Effect.gen(function* () {
    const index = yield* PostIndex;
    const access = yield* AccessInternalApi.Client;

    return DigestSources.of({
      workspacesOf: (userId) =>
        access.WorkspacesOf({ userId }).pipe(
          Effect.map(({ workspaces }) => workspaces.map((workspace) => workspace.workspaceId)),
          Effect.orDie,
        ),
      weekOf: weekFromIndex(index),
      engagementOf: () => Effect.succeedNone,
    });
  }),
);
