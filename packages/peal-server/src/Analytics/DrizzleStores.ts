import { and, asc, count, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  type PostMetrics,
  PostSource,
  type SocialAccountMetrics,
} from "peal-domain-analytics/Metrics";
import { Platform } from "peal-domain-analytics/Platform";
import { capDays, keptForDays } from "peal-domain-analytics/Retention";
import {
  cursorOf,
  DayRow,
  type DeltaWatermark,
  emptyDeltaWatermark,
  encodeDeltaCursor,
  maxDeltaPageSize,
  maxPage,
  parseCursor,
  PostRow,
  type Snapshot,
  Snapshots,
  SocialAccountDayRow,
  totalsOf,
  type Totals,
} from "peal-domain-analytics/Snapshots";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { dateAt } from "../Dates.ts";
import { sharedDrizzle } from "../SharedDrizzle.ts";
import { ReadClaims } from "./ReadClaims.ts";
import { days, erasedWorkspaces, posts, reads, snapshots, socialAccounts } from "./schema.ts";

const decodePost = Schema.decodeUnknownEffect(PostRow);
const decodeDay = Schema.decodeUnknownEffect(DayRow);
const decodeDayRow = Schema.decodeUnknownEffect(SocialAccountDayRow);
const decodeAccountId = (value: unknown) =>
  Schema.decodeUnknownEffect(SocialAccountId)(value).pipe(Effect.orDie);
const decodeWorkspaceId = (value: unknown) =>
  Schema.decodeUnknownEffect(WorkspaceId)(value).pipe(Effect.orDie);
const decodeTargetId = (value: unknown) =>
  Schema.decodeUnknownEffect(PostTargetId)(value).pipe(Effect.orDie);
const decodePlatform = (value: unknown) =>
  Schema.decodeUnknownEffect(Platform)(value).pipe(Effect.orDie);
const decodeSource = (value: unknown) =>
  Schema.decodeUnknownEffect(PostSource)(value).pipe(Effect.orDie);

const dayMillis = 24 * 60 * 60_000;
const toDate = (at: DateTime.Utc) => DateTime.toDateUtc(at);
const utcOf = (at: Date | string | number) => DateTime.makeUnsafe(at);
const startOf = (day: string) => DateTime.toDateUtc(DateTime.makeUnsafe(`${day}T00:00:00Z`));
const endOf = (day: string) =>
  DateTime.toDateUtc(
    DateTime.makeUnsafe(
      DateTime.toEpochMillis(DateTime.makeUnsafe(`${day}T00:00:00Z`)) + dayMillis,
    ),
  );
/** A count as a SQL parameter typed integer, so a null stays an integer null. */
const int = (value: number | null) => sql`${value}::integer`;

/** How many rows a purge deletes in one statement: a day's posts take several. */
const purgeBatch = 5000;

interface Counted {
  readonly likes: number | null;
  readonly comments: number | null;
  readonly shares: number | null;
  readonly quotes: number | null;
  readonly impressions: number | null;
  readonly clicks: number | null;
  readonly reach: number | null;
  readonly saves: number | null;
  readonly views: number | null;
}

/** A row's counts as metrics: none until a refresh counted it, which always gives likes, comments and shares. */
const metricsOf = (row: Counted): PostMetrics | null =>
  row.likes === null || row.comments === null || row.shares === null
    ? null
    : {
        likes: row.likes,
        comments: row.comments,
        shares: row.shares,
        quotes: row.quotes,
        impressions: row.impressions,
        clicks: row.clicks,
        reach: row.reach,
        saves: row.saves,
        views: row.views,
      };

type PostSelect = typeof posts.$inferSelect;

const postRowOf = (row: PostSelect) =>
  decodePost({
    targetId: row.targetId,
    postId: row.postId,
    workspaceId: row.workspaceId,
    socialAccountId: row.socialAccountId,
    platform: row.platform,
    platformPostId: row.platformPostId,
    permalink: row.permalink,
    publishedAt: utcOf(row.publishedAt),
    source: row.source,
    untracked: row.untracked,
    refreshedAt: row.refreshedAt === null ? null : utcOf(row.refreshedAt),
    latest: metricsOf(row),
  }).pipe(Effect.orDie);

const sumGiven = (values: ReadonlyArray<number | null>): number | null =>
  values.some((value) => value !== null)
    ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0)
    : null;

/** Totals summed in SQL, per social account: a sum Postgres gives as text, or null when no post gives it. */
interface SummedRow {
  readonly socialAccountId: string;
  readonly posts: number;
  readonly likes: string | null;
  readonly comments: string | null;
  readonly shares: string | null;
  readonly quotes: string | null;
  readonly impressions: string | null;
  readonly clicks: string | null;
  readonly reach: string | null;
  readonly saves: string | null;
  readonly views: string | null;
}

const numberOf = (value: string | null) => (value === null ? null : Number(value));

const totalsFrom = (row: SummedRow | undefined): Totals =>
  row === undefined
    ? totalsOf([])
    : {
        posts: row.posts,
        likes: numberOf(row.likes) ?? 0,
        comments: numberOf(row.comments) ?? 0,
        shares: numberOf(row.shares) ?? 0,
        quotes: numberOf(row.quotes),
        impressions: numberOf(row.impressions),
        clicks: numberOf(row.clicks),
        reach: numberOf(row.reach),
        saves: numberOf(row.saves),
        views: numberOf(row.views),
      };

const addTotals = (all: ReadonlyArray<Totals>): Totals => ({
  posts: all.reduce((sum, t) => sum + t.posts, 0),
  likes: all.reduce((sum, t) => sum + t.likes, 0),
  comments: all.reduce((sum, t) => sum + t.comments, 0),
  shares: all.reduce((sum, t) => sum + t.shares, 0),
  quotes: sumGiven(all.map((t) => t.quotes)),
  impressions: sumGiven(all.map((t) => t.impressions)),
  clicks: sumGiven(all.map((t) => t.clicks)),
  reach: sumGiven(all.map((t) => t.reach)),
  saves: sumGiven(all.map((t) => t.saves)),
  views: sumGiven(all.map((t) => t.views)),
});

/**
 * Each platform's retention, as the purge reads it: its cap where it has
 * one, then every other platform at the default. Built from the model's
 * `capDays` and `keptForDays`, so the store never types a period.
 */
const retentionGroups: ReadonlyArray<{
  readonly where: (column: SQL | typeof posts.platform) => SQL;
  readonly days: number;
}> = [
  ...Object.entries(capDays).map(([platform, days]) => ({
    where: (column: SQL | typeof posts.platform) => sql`${column} = ${platform}`,
    days: days ?? keptForDays,
  })),
  {
    where: (column: SQL | typeof posts.platform) =>
      sql`${column} NOT IN (${sql.join(
        Object.keys(capDays).map((platform) => sql`${platform}`),
        sql`, `,
      )})`,
    days: keptForDays,
  },
];

/**
 * The `Snapshots` store on Postgres (the `analytics` schema), with Drizzle.
 * A reading and its snapshot are one statement; every write is safe to run
 * again; nothing is written for a post removed or a workspace erased.
 */
export const DrizzleSnapshots = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    Snapshots,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      const execute = <T extends Record<string, unknown>>(query: SQL) =>
        run(db.execute<T>(query, "objects"));
      const notErased = (workspaceId: string) =>
        sql`NOT EXISTS (SELECT 1 FROM ${erasedWorkspaces} WHERE ${erasedWorkspaces.workspaceId} = ${workspaceId})`;

      /** Runs a statement that deletes a batch and counts it (`n`), until a batch comes back short; how many went. */
      const deleteInBatches = (statement: SQL) =>
        Effect.gen(function* () {
          let total = 0;
          for (;;) {
            const gone = yield* execute<{ readonly n: number }>(statement);
            const n = Number(gone[0]?.n ?? 0);
            total += n;
            if (n < purgeBatch) return total;
          }
        });

      return Snapshots.of({
        putPost: (row) =>
          execute(sql`
            INSERT INTO ${posts} (target_id, post_id, workspace_id, social_account_id, platform, platform_post_id, permalink, published_at, source)
            SELECT ${row.targetId}, ${row.postId}, ${row.workspaceId}, ${row.socialAccountId}, ${row.platform},
                   ${row.platformPostId}, ${row.permalink}, ${toDate(row.publishedAt)}::timestamptz, ${row.source ?? "peal"}
            WHERE ${notErased(row.workspaceId)}
            ON CONFLICT (target_id) DO NOTHING`).pipe(Effect.asVoid),
        untrackPost: (targetId, reason) =>
          run(
            db
              .update(posts)
              .set({ untracked: reason })
              .where(
                and(
                  eq(posts.targetId, targetId),
                  sql`${posts.untracked} IS DISTINCT FROM 'removed'`,
                ),
              ),
          ).pipe(Effect.asVoid),
        movePost: (targetId, socialAccountId) =>
          run(db.update(posts).set({ socialAccountId }).where(eq(posts.targetId, targetId))).pipe(
            Effect.asVoid,
          ),
        releasePost: (targetId) =>
          run(db.update(posts).set({ held: false }).where(eq(posts.targetId, targetId))).pipe(
            Effect.asVoid,
          ),
        forgetPost: (targetId) =>
          run(db.delete(posts).where(eq(posts.targetId, targetId))).pipe(Effect.asVoid),
        // One statement: the post's latest metrics when this turn is its latest, and the turn's snapshot,
        // only where the post is still there and not removed.
        savePost: (targetId, at, metrics) => {
          const when = sql`${toDate(at)}::timestamptz`;
          const newer = sql`(refreshed_at IS NULL OR refreshed_at <= ${when})`;
          const column = (name: string, value: number | null) =>
            sql`${sql.raw(name)} = CASE WHEN ${newer} THEN ${int(value)} ELSE ${sql.raw(name)} END`;
          const values = [
            int(metrics.likes),
            int(metrics.comments),
            int(metrics.shares),
            int(metrics.quotes),
            int(metrics.impressions),
            int(metrics.clicks),
            int(metrics.reach),
            int(metrics.saves),
            int(metrics.views),
          ];
          return execute(sql`
            WITH kept AS (
              UPDATE ${posts} SET
                ${column("likes", metrics.likes)}, ${column("comments", metrics.comments)}, ${column("shares", metrics.shares)},
                ${column("quotes", metrics.quotes)}, ${column("impressions", metrics.impressions)}, ${column("clicks", metrics.clicks)},
                ${column("reach", metrics.reach)}, ${column("saves", metrics.saves)}, ${column("views", metrics.views)},
                refreshed_at = CASE WHEN ${newer} THEN ${when} ELSE refreshed_at END
              WHERE target_id = ${targetId} AND untracked IS DISTINCT FROM 'removed'
              RETURNING target_id
            )
            INSERT INTO ${snapshots} (target_id, at, likes, comments, shares, quotes, impressions, clicks, reach, saves, views)
            SELECT target_id, ${when}, ${sql.join(values, sql`, `)} FROM kept
            ON CONFLICT (target_id, at) DO UPDATE SET
              likes = excluded.likes, comments = excluded.comments, shares = excluded.shares, quotes = excluded.quotes,
              impressions = excluded.impressions, clicks = excluded.clicks, reach = excluded.reach, saves = excluded.saves,
              views = excluded.views`).pipe(Effect.asVoid);
        },
        thinPost: (targetId) =>
          execute(sql`
            DELETE FROM ${snapshots} AS s
            WHERE s.target_id = ${targetId}
              AND s.at < (
                SELECT max(m.at) FROM ${snapshots} AS m
                WHERE m.target_id = s.target_id
                  AND (m.at AT TIME ZONE 'UTC')::date = (s.at AT TIME ZONE 'UTC')::date
              )`).pipe(Effect.asVoid),
        putSocialAccount: (row) =>
          execute(sql`
            INSERT INTO ${socialAccounts} (social_account_id, workspace_id, platform)
            SELECT ${row.socialAccountId}, ${row.workspaceId}, ${row.platform}
            WHERE ${notErased(row.workspaceId)}
            ON CONFLICT (social_account_id) DO NOTHING`).pipe(Effect.asVoid),
        leaveSocialAccount: (socialAccountId) =>
          run(
            db
              .update(socialAccounts)
              .set({ left: true })
              .where(eq(socialAccounts.socialAccountId, socialAccountId)),
          ).pipe(Effect.asVoid),
        // Each step may run again: `from` is deleted last, after its days and posts are `to`'s.
        moveSocialAccount: (from, to) =>
          Effect.gen(function* () {
            yield* execute(sql`
              INSERT INTO ${socialAccounts} (social_account_id, workspace_id, platform, refreshed_at, followers, following, posts, counted)
              SELECT ${to}, workspace_id, platform, refreshed_at, followers, following, posts, counted
              FROM ${socialAccounts} WHERE social_account_id = ${from}
              ON CONFLICT (social_account_id) DO UPDATE SET
                refreshed_at = COALESCE(${socialAccounts}.refreshed_at, excluded.refreshed_at),
                followers = CASE WHEN ${socialAccounts}.counted THEN ${socialAccounts}.followers ELSE excluded.followers END,
                following = CASE WHEN ${socialAccounts}.counted THEN ${socialAccounts}.following ELSE excluded.following END,
                posts = CASE WHEN ${socialAccounts}.counted THEN ${socialAccounts}.posts ELSE excluded.posts END,
                counted = ${socialAccounts}.counted OR excluded.counted`);
            yield* execute(sql`
              INSERT INTO ${days} (social_account_id, day, followers, following, posts, views, reach)
              SELECT ${to}, day, followers, following, posts, views, reach FROM ${days} WHERE social_account_id = ${from}
              ON CONFLICT (social_account_id, day) DO NOTHING`);
            yield* run(
              db.update(posts).set({ socialAccountId: to }).where(eq(posts.socialAccountId, from)),
            );
            yield* run(db.delete(socialAccounts).where(eq(socialAccounts.socialAccountId, from)));
          }),
        forgetSocialAccount: (socialAccountId) =>
          Effect.gen(function* () {
            yield* run(db.delete(posts).where(eq(posts.socialAccountId, socialAccountId)));
            yield* run(
              db.delete(socialAccounts).where(eq(socialAccounts.socialAccountId, socialAccountId)),
            );
          }),
        saveSocialAccount: (socialAccountId, at, metrics: SocialAccountMetrics) =>
          Effect.gen(function* () {
            const { followers, following, posts: count } = metrics.counters;
            const today = calendarDayOf(at);
            // The counters, and the day they were read on, only for an account still in its workspace.
            yield* execute(sql`
              WITH present AS (
                UPDATE ${socialAccounts} SET refreshed_at = ${toDate(at)}::timestamptz,
                  followers = ${int(followers)}, following = ${int(following)}, posts = ${int(count)}, counted = true
                WHERE social_account_id = ${socialAccountId} AND NOT "left"
                RETURNING social_account_id
              )
              INSERT INTO ${days} (social_account_id, day, followers, following, posts)
              SELECT social_account_id, ${today}, ${int(followers)}, ${int(following)}, ${int(count)} FROM present
              ON CONFLICT (social_account_id, day) DO UPDATE SET
                followers = excluded.followers, following = excluded.following, posts = excluded.posts`);
            if (metrics.days.length === 0) return;
            const dated = sql.join(
              metrics.days.map(
                (each) => sql`(${each.day}::text, ${int(each.views)}, ${int(each.reach)})`,
              ),
              sql`, `,
            );
            yield* execute(sql`
              INSERT INTO ${days} (social_account_id, day, views, reach)
              SELECT ${socialAccountId}, v.day, v.views, v.reach FROM (VALUES ${dated}) AS v(day, views, reach)
              WHERE EXISTS (SELECT 1 FROM ${socialAccounts} WHERE social_account_id = ${socialAccountId} AND NOT "left")
              ON CONFLICT (social_account_id, day) DO UPDATE SET views = excluded.views, reach = excluded.reach`);
          }),
        eraseWorkspace: (workspaceId) =>
          Effect.gen(function* () {
            yield* run(db.insert(erasedWorkspaces).values({ workspaceId }).onConflictDoNothing());
            yield* run(db.delete(posts).where(eq(posts.workspaceId, workspaceId)));
            yield* run(
              db.delete(socialAccounts).where(eq(socialAccounts.workspaceId, workspaceId)),
            );
          }),
        purge: (now) =>
          Effect.gen(function* () {
            let removedPosts = 0;
            let removedDays = 0;
            for (const group of retentionGroups) {
              const cutoff = DateTime.toEpochMillis(now) - group.days * dayMillis;
              removedPosts += yield* deleteInBatches(sql`
                WITH gone AS (
                  DELETE FROM ${posts} WHERE target_id IN (
                    SELECT target_id FROM ${posts}
                    WHERE ${group.where(sql`platform`)} AND published_at <= ${dateAt(cutoff)}::timestamptz
                    LIMIT ${purgeBatch}
                  ) RETURNING 1
                ) SELECT count(*)::integer AS n FROM gone`);
              removedDays += yield* deleteInBatches(sql`
                WITH gone AS (
                  DELETE FROM ${days} WHERE (social_account_id, day) IN (
                    SELECT d.social_account_id, d.day FROM ${days} AS d JOIN ${socialAccounts} AS a USING (social_account_id)
                    WHERE ${group.where(sql`a.platform`)} AND d.day <= ${calendarDayOf(DateTime.makeUnsafe(cutoff))}
                    LIMIT ${purgeBatch}
                  ) RETURNING 1
                ) SELECT count(*)::integer AS n FROM gone`);
            }
            return { posts: removedPosts, days: removedDays };
          }),
        postsOf: (socialAccountId) =>
          run(
            db
              .select({ targetId: posts.targetId })
              .from(posts)
              .where(and(eq(posts.socialAccountId, socialAccountId), eq(posts.held, true))),
          ).pipe(
            Effect.flatMap((rows) =>
              Effect.forEach(rows, (row) => decodeTargetId(row.targetId), { concurrency: 1 }),
            ),
          ),
        postsIn: (workspaceId) =>
          run(
            db
              .select({ targetId: posts.targetId })
              .from(posts)
              .where(and(eq(posts.workspaceId, workspaceId), eq(posts.held, true))),
          ).pipe(
            Effect.flatMap((rows) =>
              Effect.forEach(rows, (row) => decodeTargetId(row.targetId), { concurrency: 1 }),
            ),
          ),
        socialAccountsIn: (workspaceId) =>
          run(
            db
              .select({ socialAccountId: socialAccounts.socialAccountId })
              .from(socialAccounts)
              .where(eq(socialAccounts.workspaceId, workspaceId)),
          ).pipe(
            Effect.flatMap((rows) =>
              Effect.forEach(rows, (row) => decodeAccountId(row.socialAccountId), {
                concurrency: 1,
              }),
            ),
          ),
        activeSocialAccounts: (workspaceId) =>
          run(
            db
              .select({
                socialAccountId: socialAccounts.socialAccountId,
                workspaceId: socialAccounts.workspaceId,
                platform: socialAccounts.platform,
              })
              .from(socialAccounts)
              .where(
                workspaceId === undefined
                  ? eq(socialAccounts.left, false)
                  : and(
                      eq(socialAccounts.workspaceId, workspaceId),
                      eq(socialAccounts.left, false),
                    ),
              ),
          ).pipe(
            Effect.flatMap((rows) =>
              Effect.forEach(
                rows,
                (row) =>
                  Effect.all(
                    {
                      socialAccountId: decodeAccountId(row.socialAccountId),
                      workspaceId: decodeWorkspaceId(row.workspaceId),
                      platform: decodePlatform(row.platform),
                    },
                    { concurrency: 1 },
                  ),
                { concurrency: 1 },
              ),
            ),
          ),
        post: (workspaceId, targetId) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(posts)
                .where(and(eq(posts.targetId, targetId), eq(posts.workspaceId, workspaceId))),
            );
            const row = rows[0];
            if (row === undefined) return Option.none();
            const series = yield* run(
              db
                .select()
                .from(snapshots)
                .where(eq(snapshots.targetId, targetId))
                .orderBy(asc(snapshots.at)),
            );
            const kept = yield* postRowOf(row);
            const taken: Array<Snapshot> = [];
            for (const each of series) {
              const metrics = metricsOf(each);
              if (metrics !== null) taken.push({ at: utcOf(each.at), metrics });
            }
            return Option.some({ ...kept, snapshots: taken });
          }),
        postByPostId: (workspaceId, postId, socialAccountId) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(posts)
                .where(
                  and(
                    eq(posts.workspaceId, workspaceId),
                    eq(posts.postId, postId),
                    ...(socialAccountId === null
                      ? []
                      : [eq(posts.socialAccountId, socialAccountId)]),
                  ),
                )
                .orderBy(asc(posts.publishedAt), asc(posts.targetId))
                .limit(1),
            );
            const row = rows[0];
            if (row === undefined) return Option.none();
            const series = yield* run(
              db
                .select()
                .from(snapshots)
                .where(eq(snapshots.targetId, row.targetId))
                .orderBy(asc(snapshots.at)),
            );
            const kept = yield* postRowOf(row);
            const taken: Array<Snapshot> = [];
            for (const each of series) {
              const metrics = metricsOf(each);
              if (metrics !== null) taken.push({ at: utcOf(each.at), metrics });
            }
            return Option.some({ ...kept, snapshots: taken });
          }),
        findByPlatformPost: (socialAccountId, platformPostId) =>
          run(
            db
              .select({ targetId: posts.targetId, source: posts.source })
              .from(posts)
              .where(
                and(
                  eq(posts.socialAccountId, socialAccountId),
                  eq(posts.platformPostId, platformPostId),
                ),
              )
              .limit(1),
          ).pipe(
            Effect.flatMap((rows) => {
              const found = rows[0];
              if (found === undefined) return Effect.succeedNone;
              return Effect.all([decodeTargetId(found.targetId), decodeSource(found.source)], {
                concurrency: 1,
              }).pipe(Effect.map(([targetId, source]) => Option.some({ targetId, source })));
            }),
          ),
        likesOf: (socialAccountId, platformPostId) =>
          run(
            db
              .select({ likes: posts.likes })
              .from(posts)
              .where(
                and(
                  eq(posts.socialAccountId, socialAccountId),
                  eq(posts.platformPostId, platformPostId),
                  isNotNull(posts.likes),
                ),
              )
              .limit(1),
          ).pipe(Effect.map((rows) => Option.fromNullishOr(rows[0]?.likes))),
        published: (workspaceId, { socialAccountId, range }, { after, take }) =>
          Effect.gen(function* () {
            const size = Math.min(take, maxPage);
            const from = after === null ? undefined : parseCursor(after);
            const rows = yield* run(
              db
                .select()
                .from(posts)
                .where(
                  and(
                    eq(posts.workspaceId, workspaceId),
                    ...(socialAccountId === null
                      ? []
                      : [eq(posts.socialAccountId, socialAccountId)]),
                    sql`${posts.publishedAt} >= ${startOf(range.from)}::timestamptz`,
                    sql`${posts.publishedAt} < ${endOf(range.to)}::timestamptz`,
                    ...(from === undefined
                      ? []
                      : [
                          sql`(${posts.publishedAt}, ${posts.targetId}) > (${dateAt(from.at)}::timestamptz, ${from.targetId})`,
                        ]),
                  ),
                )
                .orderBy(asc(posts.publishedAt), asc(posts.targetId))
                .limit(size + 1),
            );
            const page = yield* Effect.forEach(rows.slice(0, size), postRowOf, { concurrency: 1 });
            const last = page.at(-1);
            return {
              posts: page,
              cursor: rows.length > size && last !== undefined ? cursorOf(last) : null,
            };
          }),
        days: (workspaceId, range) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select({
                  socialAccountId: days.socialAccountId,
                  platform: socialAccounts.platform,
                  day: days.day,
                  followers: days.followers,
                  following: days.following,
                  posts: days.posts,
                  views: days.views,
                  reach: days.reach,
                })
                .from(days)
                .innerJoin(socialAccounts, eq(socialAccounts.socialAccountId, days.socialAccountId))
                .where(
                  and(
                    eq(socialAccounts.workspaceId, workspaceId),
                    eq(socialAccounts.left, false),
                    sql`${days.day} >= ${range.from}`,
                    sql`${days.day} <= ${range.to}`,
                  ),
                )
                .orderBy(asc(days.socialAccountId), asc(days.day)),
            );
            return yield* Effect.forEach(
              rows,
              (row) =>
                decodeDayRow({
                  socialAccountId: row.socialAccountId,
                  platform: row.platform,
                  followers: row.followers,
                  following: row.following,
                  posts: row.posts,
                  day: row.day,
                  views: row.views,
                  reach: row.reach,
                }).pipe(Effect.orDie),
              { concurrency: 1 },
            );
          }),
        socialAccount: (workspaceId, socialAccountId, range) =>
          Effect.gen(function* () {
            const found = yield* run(
              db
                .select()
                .from(socialAccounts)
                .where(
                  and(
                    eq(socialAccounts.socialAccountId, socialAccountId),
                    eq(socialAccounts.workspaceId, workspaceId),
                    eq(socialAccounts.left, false),
                  ),
                ),
            );
            const account = found[0];
            if (account === undefined) return Option.none();
            const rows = yield* run(
              db
                .select()
                .from(days)
                .where(
                  and(
                    eq(days.socialAccountId, socialAccountId),
                    sql`${days.day} >= ${range.from}`,
                    sql`${days.day} <= ${range.to}`,
                  ),
                )
                .orderBy(asc(days.day)),
            );
            const kept = yield* Effect.forEach(
              rows,
              (row) =>
                decodeDay({
                  followers: row.followers,
                  following: row.following,
                  posts: row.posts,
                  day: row.day,
                  views: row.views,
                  reach: row.reach,
                }).pipe(Effect.orDie),
              { concurrency: 1 },
            );
            return Option.some({
              socialAccountId,
              workspaceId,
              platform: yield* decodePlatform(account.platform),
              refreshedAt: account.refreshedAt === null ? null : utcOf(account.refreshedAt),
              counters: account.counted
                ? {
                    followers: account.followers,
                    following: account.following,
                    posts: account.posts,
                  }
                : null,
              days: kept,
            });
          }),
        summary: (workspaceId: WorkspaceId, range) =>
          Effect.gen(function* () {
            const present = yield* run(
              db
                .select()
                .from(socialAccounts)
                .where(
                  and(eq(socialAccounts.workspaceId, workspaceId), eq(socialAccounts.left, false)),
                )
                .orderBy(asc(socialAccounts.socialAccountId)),
            );
            const sums = yield* execute<SummedRow & Record<string, unknown>>(sql`
              SELECT social_account_id AS "socialAccountId", count(*)::integer AS posts,
                sum(likes)::text AS likes, sum(comments)::text AS comments, sum(shares)::text AS shares,
                sum(quotes)::text AS quotes, sum(impressions)::text AS impressions, sum(clicks)::text AS clicks,
                sum(reach)::text AS reach, sum(saves)::text AS saves, sum(views)::text AS views
              FROM ${posts}
              WHERE workspace_id = ${workspaceId} AND likes IS NOT NULL
                AND published_at >= ${startOf(range.from)}::timestamptz AND published_at < ${endOf(range.to)}::timestamptz
              GROUP BY social_account_id`);
            const byAccount = new Map(sums.map((row) => [row.socialAccountId, row]));
            const lines = yield* Effect.forEach(
              present,
              (account) =>
                Effect.all(
                  [decodeAccountId(account.socialAccountId), decodePlatform(account.platform)],
                  { concurrency: 1 },
                ).pipe(
                  Effect.map(([socialAccountId, platform]) => ({
                    socialAccountId,
                    platform,
                    followers: account.counted ? account.followers : null,
                    totals: totalsFrom(byAccount.get(account.socialAccountId)),
                  })),
                ),
              { concurrency: 1 },
            );
            return { socialAccounts: lines, totals: addTotals(lines.map((line) => line.totals)) };
          }),
        delta: (workspaceId, { after, take, platform, socialAccountId }) =>
          Effect.gen(function* () {
            const mark = after ?? emptyDeltaWatermark;
            const size = Math.min(Math.max(1, take), maxDeltaPageSize);
            const postConditions: Array<SQL> = [
              eq(posts.workspaceId, workspaceId),
              isNotNull(posts.refreshedAt),
            ];
            if (platform !== null) postConditions.push(eq(posts.platform, platform));
            if (socialAccountId !== null)
              postConditions.push(eq(posts.socialAccountId, socialAccountId));
            if (mark.pAt > 0 || mark.pId !== "") {
              const markDate = dateAt(mark.pAt);
              postConditions.push(
                sql`(${posts.refreshedAt}, ${posts.targetId}) > (${markDate}::timestamptz, ${mark.pId})`,
              );
            }
            const rawPosts = yield* run(
              db
                .select()
                .from(posts)
                .where(and(...postConditions))
                .orderBy(asc(posts.refreshedAt), asc(posts.targetId))
                .limit(size + 1),
            );
            const hasMorePosts = rawPosts.length > size;
            const pagePosts = yield* Effect.forEach(rawPosts.slice(0, size), postRowOf, {
              concurrency: 1,
            });

            const accountConditions: Array<SQL> = [
              eq(socialAccounts.workspaceId, workspaceId),
              eq(socialAccounts.left, false),
              eq(socialAccounts.counted, true),
              isNotNull(socialAccounts.refreshedAt),
            ];
            if (platform !== null) accountConditions.push(eq(socialAccounts.platform, platform));
            if (socialAccountId !== null)
              accountConditions.push(eq(socialAccounts.socialAccountId, socialAccountId));
            if (mark.aAt > 0 || mark.aId !== "") {
              const markDate = dateAt(mark.aAt);
              accountConditions.push(
                sql`(${socialAccounts.refreshedAt}, ${socialAccounts.socialAccountId}) > (${markDate}::timestamptz, ${mark.aId})`,
              );
            }
            const rawAccounts = yield* run(
              db
                .select()
                .from(socialAccounts)
                .where(and(...accountConditions))
                .orderBy(asc(socialAccounts.refreshedAt), asc(socialAccounts.socialAccountId))
                .limit(size + 1),
            );
            const hasMoreAccounts = rawAccounts.length > size;
            const pageAccounts = yield* Effect.forEach(
              rawAccounts.slice(0, size),
              (account) =>
                Effect.all(
                  [decodeAccountId(account.socialAccountId), decodePlatform(account.platform)],
                  { concurrency: 1 },
                ).pipe(
                  Effect.map(([id, plat]) => ({
                    socialAccountId: id,
                    platform: plat,
                    refreshedAt: utcOf(account.refreshedAt ?? 0),
                    counters: {
                      followers: account.followers,
                      following: account.following,
                      posts: account.posts,
                    },
                  })),
                ),
              { concurrency: 1 },
            );

            const lastPost = pagePosts.at(-1);
            const lastAccount = pageAccounts.at(-1);
            const nextMark: DeltaWatermark = {
              pAt:
                lastPost === undefined || lastPost.refreshedAt === null
                  ? mark.pAt
                  : DateTime.toEpochMillis(lastPost.refreshedAt),
              pId: lastPost === undefined ? mark.pId : lastPost.targetId,
              aAt:
                lastAccount === undefined
                  ? mark.aAt
                  : DateTime.toEpochMillis(lastAccount.refreshedAt),
              aId: lastAccount === undefined ? mark.aId : lastAccount.socialAccountId,
            };
            return {
              posts: pagePosts,
              socialAccounts: pageAccounts,
              cursor: encodeDeltaCursor(nextMark),
              hasMore: hasMorePosts || hasMoreAccounts,
            };
          }),
        postTimelines: (workspaceId, { socialAccountId, platform, source, range }) =>
          Effect.gen(function* () {
            const conditions: Array<SQL> = [
              eq(posts.workspaceId, workspaceId),
              sql`${posts.publishedAt} >= ${startOf(range.from)}::timestamptz`,
              sql`${posts.publishedAt} < ${endOf(range.to)}::timestamptz`,
            ];
            if (socialAccountId !== null)
              conditions.push(eq(posts.socialAccountId, socialAccountId));
            if (platform !== null) conditions.push(eq(posts.platform, platform));
            if (source !== null) conditions.push(eq(posts.source, source));
            const rawPosts = yield* run(
              db
                .select()
                .from(posts)
                .where(and(...conditions))
                .orderBy(asc(posts.publishedAt), asc(posts.targetId)),
            );
            if (rawPosts.length === 0) return [];
            const decodedPosts = yield* Effect.forEach(rawPosts, postRowOf, { concurrency: 1 });
            const ids = decodedPosts.map((row) => row.targetId);
            const rawSnaps = yield* run(
              db
                .select()
                .from(snapshots)
                .where(inArray(snapshots.targetId, ids))
                .orderBy(asc(snapshots.targetId), asc(snapshots.at)),
            );
            const byTarget = new Map<string, Array<Snapshot>>();
            for (const snap of rawSnaps) {
              const metrics = metricsOf(snap);
              if (metrics === null) continue;
              const list = byTarget.get(snap.targetId) ?? [];
              list.push({ at: utcOf(snap.at), metrics });
              byTarget.set(snap.targetId, list);
            }
            return decodedPosts.map((row) => ({
              ...row,
              snapshots: byTarget.get(row.targetId) ?? [],
            }));
          }),
      });
    }),
  );

/** The `ReadClaims` ledger on Postgres (`analytics.reads`), with Drizzle. */
export const DrizzleReadClaims = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.effect(
    ReadClaims,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      return ReadClaims.of({
        get: (claim) =>
          run(db.select().from(reads).where(eq(reads.claim, claim))).pipe(
            Effect.map((rows) => Option.fromUndefinedOr(rows[0])),
          ),
        put: (row) =>
          run(
            db
              .insert(reads)
              .values(row)
              .onConflictDoUpdate({
                target: reads.claim,
                set: { round: row.round, held: row.held, metered: row.metered, month: row.month },
              }),
          ).pipe(Effect.asVoid),
        allowanceUsed: (workspaceId, day) =>
          run(
            db
              .select({ n: count() })
              .from(reads)
              .where(
                and(
                  eq(reads.workspaceId, workspaceId),
                  eq(reads.day, day),
                  eq(reads.metered, false),
                ),
              ),
          ).pipe(Effect.map((rows) => rows[0]?.n ?? 0)),
        purgeBefore: (day) =>
          run(
            db
              .delete(reads)
              .where(sql`${reads.day} < ${day}`)
              .returning({ claim: reads.claim }),
          ).pipe(Effect.map((rows) => rows.length)),
      });
    }),
  );
