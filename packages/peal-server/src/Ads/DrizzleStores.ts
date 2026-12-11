import { and, asc, count, desc, eq, gt, gte, inArray, lt, lte, notInArray, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { AdLeadStatus } from "peal-contract/AdsSchemasC2";
import { AccountIndex, AccountRow } from "peal-domain-ads/AdAccount/AccountIndex";
import { AdAccountId } from "peal-domain-ads/AdAccount/AdAccount.id";
import { BoostIndex, BoostRow, cursorOf } from "peal-domain-ads/Boost/BoostIndex";
import { Campaign, Described, InsightDay, Insights } from "peal-domain-ads/Reads/Insights";
import {
  ListingPace,
  listingsPerConnectionHour,
  listingsPerWorkspaceHour,
  operationsPerDay,
  operationsPerWorkspaceDay,
} from "peal-domain-ads/Reads/ListingPace";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { dateAt } from "../Dates.ts";
import { sharedDrizzle } from "../SharedDrizzle.ts";
import { AlertDismissals } from "./AlertDismissals.ts";
import { ConversionDedup } from "./ConversionDedup.ts";
import { LeadMetadata, type LeadMetadataRow } from "./LeadMetadata.ts";
import {
  accounts,
  adTrackingTags,
  alertDismissals,
  boosts,
  campaigns,
  conversionDedup,
  facts,
  insightDays,
  leadMetadata,
  listings,
  stagedChanges,
  sweeps,
} from "./schema.ts";
import { type StagedChangeRow, StagedChanges } from "./StagedChanges.ts";

type Url<E, R> = Effect.Effect<Redacted.Redacted<string>, E, R>;

const decodeAccount = Schema.decodeUnknownEffect(AccountRow);
const decodeBoost = Schema.decodeUnknownEffect(BoostRow);
const decodeCampaign = Schema.decodeUnknownEffect(Campaign);
const decodeDay = Schema.decodeUnknownEffect(InsightDay);
const decodeAdAccountId = Schema.decodeUnknownEffect(AdAccountId);
const decodeDescribed = Schema.decodeUnknownEffect(Described);
const toDate = (at: DateTime.Utc) => DateTime.toDateUtc(at);

/** The ad accounts' index on Postgres (`ads.accounts`). */
export const DrizzleAccountIndex = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    AccountIndex,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      const decodeAll = (rows: ReadonlyArray<unknown>) =>
        Effect.forEach(rows, (row) => decodeAccount(row).pipe(Effect.orDie), { concurrency: 1 });
      return AccountIndex.of({
        put: (row) =>
          run(
            db
              .insert(accounts)
              .values(row)
              .onConflictDoUpdate({
                target: accounts.adAccountId,
                set: {
                  workspaceId: row.workspaceId,
                  networkAccountId: row.networkAccountId,
                  connectionId: row.connectionId,
                  name: row.name,
                  currency: row.currency,
                  timeZone: row.timeZone,
                  status: row.status,
                  connected: row.connected,
                },
              }),
          ).pipe(Effect.asVoid),
        update: (adAccountId, change) => {
          const set = {
            ...(change.name === undefined ? {} : { name: change.name }),
            ...(change.status === undefined ? {} : { status: change.status }),
            ...(change.connected === undefined ? {} : { connected: change.connected }),
          };
          return Object.keys(set).length === 0
            ? Effect.void
            : run(db.update(accounts).set(set).where(eq(accounts.adAccountId, adAccountId))).pipe(
                Effect.asVoid,
              );
        },
        page: (workspaceId, page) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(accounts)
                .where(
                  and(
                    eq(accounts.workspaceId, workspaceId),
                    eq(accounts.connected, true),
                    ...(page.after === null ? [] : [gt(accounts.adAccountId, page.after)]),
                  ),
                )
                .orderBy(asc(accounts.adAccountId))
                .limit(page.take + 1),
            );
            const entries = yield* decodeAll(rows.slice(0, page.take));
            return {
              entries,
              cursor: rows.length > page.take ? (entries.at(-1)?.adAccountId ?? null) : null,
            };
          }),
        reaching: (networkAccountId) =>
          Effect.flatMap(
            run(
              db
                .select()
                .from(accounts)
                .where(
                  and(
                    eq(accounts.networkAccountId, networkAccountId),
                    eq(accounts.connected, true),
                  ),
                ),
            ),
            decodeAll,
          ),
        ofConnection: (connectionId) =>
          Effect.flatMap(
            run(db.select().from(accounts).where(eq(accounts.connectionId, connectionId))),
            decodeAll,
          ),
        ofWorkspace: (workspaceId) =>
          Effect.flatMap(
            run(db.select().from(accounts).where(eq(accounts.workspaceId, workspaceId))),
            decodeAll,
          ),
        removeWorkspace: (workspaceId) =>
          run(db.delete(accounts).where(eq(accounts.workspaceId, workspaceId))).pipe(Effect.asVoid),
      });
    }),
  );

/** The boosts' index on Postgres (`ads.boosts`). */
export const DrizzleBoostIndex = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    BoostIndex,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      return BoostIndex.of({
        insert: (row) =>
          run(
            db
              .insert(boosts)
              .values({
                ...row,
                startsAt: toDate(row.startsAt),
                endsAt: toDate(row.endsAt),
                requestedAt: toDate(row.requestedAt),
              })
              .onConflictDoNothing({ target: boosts.boostId }),
          ).pipe(Effect.asVoid),
        update: (boostId, change) =>
          run(
            db
              .update(boosts)
              .set({
                status: change.status,
                ...(change.committed === undefined ? {} : { committed: change.committed }),
              })
              .where(eq(boosts.boostId, boostId)),
          ).pipe(Effect.asVoid),
        page: (workspaceId, adAccountId, page, postId = Option.none()) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select()
                .from(boosts)
                .where(
                  and(
                    eq(boosts.workspaceId, workspaceId),
                    ...Option.match(adAccountId, {
                      onNone: () => [],
                      onSome: (id) => [eq(boosts.adAccountId, id)],
                    }),
                    ...Option.match(postId, {
                      onNone: () => [],
                      onSome: (id) => [eq(boosts.postId, id)],
                    }),
                    ...Option.match(page.after, {
                      onNone: () => [],
                      onSome: (end) => [
                        sql`(${boosts.requestedAt}, ${boosts.boostId}) < (${DateTime.formatIso(DateTime.makeUnsafe(end.requestedAt))}::timestamptz, ${end.id})`,
                      ],
                    }),
                  ),
                )
                .orderBy(desc(boosts.requestedAt), desc(boosts.boostId))
                .limit(page.take + 1),
            );
            const entries = yield* Effect.forEach(
              rows.slice(0, page.take),
              (row) =>
                decodeBoost({
                  ...row,
                  startsAt: DateTime.makeUnsafe(row.startsAt),
                  endsAt: DateTime.makeUnsafe(row.endsAt),
                  requestedAt: DateTime.makeUnsafe(row.requestedAt),
                }).pipe(Effect.orDie),
              { concurrency: 1 },
            );
            const last = entries.at(-1);
            return {
              entries,
              cursor: rows.length > page.take && last !== undefined ? cursorOf(last) : null,
            };
          }),
      });
    }),
  );

/**
 * What the sweep read from the networks, on Postgres (`ads.sweeps`,
 * `ads.campaigns`, `ads.insight_days`). A read not `complete` archives
 * nothing; a complete one archives the campaigns it no longer names, and
 * never deletes one.
 */
export const DrizzleInsights = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    Insights,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      return Insights.of({
        save: (_workspaceId, adAccountId, snapshot, nextAt) =>
          run(
            db.transaction((tx) =>
              Effect.gen(function* () {
                const updated = yield* tx
                  .update(sweeps)
                  .set({ nextAt })
                  .where(eq(sweeps.adAccountId, adAccountId))
                  .returning({ adAccountId: sweeps.adAccountId });
                if (updated.length === 0) return false;
                const named = snapshot.campaigns.map((each) => each.campaignId);
                if (snapshot.complete) {
                  yield* tx
                    .update(campaigns)
                    .set({ status: "archived" })
                    .where(
                      and(
                        eq(campaigns.adAccountId, adAccountId),
                        ...(named.length === 0 ? [] : [notInArray(campaigns.campaignId, named)]),
                      ),
                    );
                }
                if (snapshot.campaigns.length > 0) {
                  yield* tx
                    .insert(campaigns)
                    .values(snapshot.campaigns.map((each) => ({ adAccountId, ...each })))
                    .onConflictDoUpdate({
                      target: [campaigns.adAccountId, campaigns.campaignId],
                      set: { name: sql`excluded.name`, status: sql`excluded.status` },
                    });
                }
                if (snapshot.days.length > 0) {
                  yield* tx
                    .insert(insightDays)
                    .values(snapshot.days.map((each) => ({ adAccountId, ...each })))
                    .onConflictDoUpdate({
                      target: [insightDays.adAccountId, insightDays.objectId, insightDays.day],
                      set: {
                        spend: sql`excluded.spend`,
                        impressions: sql`excluded.impressions`,
                        reach: sql`excluded.reach`,
                        clicks: sql`excluded.clicks`,
                        results: sql`excluded.results`,
                      },
                    });
                }
                return true;
              }),
            ),
          ),
        describe: (adAccountId, described) =>
          run(
            db.transaction((tx) =>
              Effect.gen(function* () {
                const present = yield* tx
                  .select({ adAccountId: sweeps.adAccountId })
                  .from(sweeps)
                  .where(eq(sweeps.adAccountId, adAccountId))
                  .for("share");
                if (present.length === 0) return;
                yield* tx
                  .insert(facts)
                  .values({
                    adAccountId,
                    spendCap: described.spendCap,
                    amountSpent: described.amountSpent,
                    readAt: toDate(described.readAt),
                  })
                  .onConflictDoUpdate({
                    target: facts.adAccountId,
                    set: {
                      spendCap: sql`excluded.spend_cap`,
                      amountSpent: sql`excluded.amount_spent`,
                      readAt: sql`excluded.read_at`,
                    },
                  });
              }),
            ),
          ),
        described: (adAccountIds) =>
          Effect.gen(function* () {
            if (adAccountIds.length === 0) return new Map();
            const rows = yield* run(
              db
                .select()
                .from(facts)
                .where(inArray(facts.adAccountId, [...adAccountIds])),
            );
            const found = new Map<AdAccountId, Described>();
            for (const row of rows) {
              const id = yield* decodeAdAccountId(row.adAccountId).pipe(Effect.orDie);
              const kept = yield* decodeDescribed({
                spendCap: row.spendCap,
                amountSpent: row.amountSpent,
                readAt: DateTime.makeUnsafe(row.readAt),
              }).pipe(Effect.orDie);
              found.set(id, kept);
            }
            return found;
          }),
        schedule: (workspaceId, adAccountId, at) =>
          run(
            db
              .insert(sweeps)
              .values({ adAccountId, workspaceId, nextAt: at })
              .onConflictDoUpdate({
                target: sweeps.adAccountId,
                set: { nextAt: sql`least(${sweeps.nextAt}, excluded.next_at)` },
              }),
          ).pipe(Effect.asVoid),
        due: (now, take) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select({ adAccountId: sweeps.adAccountId })
                .from(sweeps)
                .where(lte(sweeps.nextAt, now))
                .orderBy(asc(sweeps.nextAt), asc(sweeps.adAccountId))
                .limit(take),
            );
            return yield* Effect.forEach(
              rows,
              (row) => decodeAdAccountId(row.adAccountId).pipe(Effect.orDie),
              { concurrency: 1 },
            );
          }),
        campaigns: (adAccountId, page) =>
          Effect.gen(function* () {
            const rows = yield* run(
              db
                .select({
                  campaignId: campaigns.campaignId,
                  name: campaigns.name,
                  status: campaigns.status,
                })
                .from(campaigns)
                .where(
                  and(
                    eq(campaigns.adAccountId, adAccountId),
                    ...(page.after === null ? [] : [gt(campaigns.campaignId, page.after)]),
                  ),
                )
                .orderBy(asc(campaigns.campaignId))
                .limit(page.take + 1),
            );
            const entries = yield* Effect.forEach(
              rows.slice(0, page.take),
              (row) => decodeCampaign(row).pipe(Effect.orDie),
              { concurrency: 1 },
            );
            return {
              entries,
              cursor: rows.length > page.take ? (entries.at(-1)?.campaignId ?? null) : null,
            };
          }),
        days: (adAccountId, range, objects) =>
          Effect.gen(function* () {
            if (objects._tag === "Objects" && objects.objectIds.length === 0) return [];
            const columns = {
              objectId: insightDays.objectId,
              day: insightDays.day,
              spend: insightDays.spend,
              impressions: insightDays.impressions,
              reach: insightDays.reach,
              clicks: insightDays.clicks,
              results: insightDays.results,
            };
            const inRange = and(
              eq(insightDays.adAccountId, adAccountId),
              gte(insightDays.day, range.since),
              lte(insightDays.day, range.until),
            );
            const rows = yield* run(
              objects._tag === "Campaigns"
                ? db
                    .select(columns)
                    .from(insightDays)
                    .innerJoin(
                      campaigns,
                      and(
                        eq(campaigns.adAccountId, insightDays.adAccountId),
                        eq(campaigns.campaignId, insightDays.objectId),
                      ),
                    )
                    .where(inRange)
                    .orderBy(asc(insightDays.objectId), asc(insightDays.day))
                : db
                    .select(columns)
                    .from(insightDays)
                    .where(and(inRange, inArray(insightDays.objectId, [...objects.objectIds])))
                    .orderBy(asc(insightDays.objectId), asc(insightDays.day)),
            );
            return yield* Effect.forEach(rows, (row) => decodeDay(row).pipe(Effect.orDie), {
              concurrency: 1,
            });
          }),
        forget: (adAccountId) =>
          run(
            db.transaction((tx) =>
              Effect.gen(function* () {
                yield* tx.delete(sweeps).where(eq(sweeps.adAccountId, adAccountId));
                yield* tx.delete(insightDays).where(eq(insightDays.adAccountId, adAccountId));
                yield* tx.delete(campaigns).where(eq(campaigns.adAccountId, adAccountId));
                yield* tx.delete(facts).where(eq(facts.adAccountId, adAccountId));
              }),
            ),
          ),
        purge: (day) =>
          Effect.map(
            run(
              db
                .delete(insightDays)
                .where(lt(insightDays.day, day))
                .returning({ day: insightDays.day }),
            ),
            (rows) => rows.length,
          ),
      });
    }),
  );

const hour = 3_600_000;
const day = 24 * hour;

/**
 * The listings' pace on Postgres (`ads.listings`): one row per listing
 * taken, counted over the hour and the day before `now`, and rows older
 * than a day deleted as listings are taken. Two listings taken in the same
 * instant may both pass the last place: the pace guards the networks'
 * quotas from a person paging, it is not money.
 */
export const DrizzleListingPace = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    ListingPace,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      return ListingPace.of({
        take: (workspaceId, connectionId, network, now) =>
          Effect.gen(function* () {
            const at = now.getTime();
            const hourAgo = dateAt(at - hour);
            const dayAgo = dateAt(at - day);
            yield* run(db.delete(listings).where(lt(listings.takenAt, dayAgo)));
            const counted = (where: ReturnType<typeof and>) =>
              Effect.map(
                run(
                  db
                    .select({ taken: count(), first: sql<Date | null>`min(${listings.takenAt})` })
                    .from(listings)
                    .where(where),
                ),
                (rows) => ({ taken: rows[0]?.taken ?? 0, first: rows[0]?.first ?? null }),
              );
            const limits = [
              {
                applies: true,
                cap: listingsPerConnectionHour,
                window: hour,
                where: and(eq(listings.connectionId, connectionId), gte(listings.takenAt, hourAgo)),
              },
              {
                applies: true,
                cap: listingsPerWorkspaceHour,
                window: hour,
                where: and(eq(listings.workspaceId, workspaceId), gte(listings.takenAt, hourAgo)),
              },
              {
                applies: network === "google",
                cap: operationsPerDay,
                window: day,
                where: and(eq(listings.network, "google"), gte(listings.takenAt, dayAgo)),
              },
              {
                applies: network === "google",
                cap: operationsPerWorkspaceDay,
                window: day,
                where: and(
                  eq(listings.network, "google"),
                  eq(listings.workspaceId, workspaceId),
                  gte(listings.takenAt, dayAgo),
                ),
              },
            ];
            for (const limit of limits) {
              if (!limit.applies) continue;
              const { taken, first } = yield* counted(limit.where);
              if (taken >= limit.cap && first !== null) {
                return {
                  _tag: "Limited" as const,
                  until: dateAt(dateAt(first).getTime() + limit.window),
                };
              }
            }
            yield* run(
              db.insert(listings).values({ workspaceId, connectionId, network, takenAt: now }),
            );
            return { _tag: "Taken" as const };
          }),
      });
    }),
  );

/** Dismissed ads alerts on Postgres (`ads.alert_dismissals`). */
export const DrizzleAlertDismissals = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    AlertDismissals,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      return AlertDismissals.of({
        list: (workspaceId) =>
          run(
            db
              .select({ alertId: alertDismissals.alertId })
              .from(alertDismissals)
              .where(eq(alertDismissals.workspaceId, workspaceId)),
          ).pipe(Effect.map((rows) => new Set(rows.map((row) => row.alertId)))),
        dismiss: (workspaceId, alertId, now) =>
          run(
            db
              .insert(alertDismissals)
              .values({ workspaceId, alertId, dismissedAt: now })
              .onConflictDoNothing(),
          ).pipe(Effect.asVoid),
      });
    }),
  );

/** Staged ad changes on Postgres (`ads.staged_changes`). */
export const DrizzleStagedChanges = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    StagedChanges,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      const toRow = (raw: typeof stagedChanges.$inferSelect): StagedChangeRow => ({
        id: raw.id,
        workspaceId: raw.workspaceId as StagedChangeRow["workspaceId"],
        adAccountId: raw.adAccountId,
        kind: raw.kind as StagedChangeRow["kind"],
        targetId: raw.targetId,
        summary: raw.summary,
        payload: raw.payload,
        estimatedSpend: raw.estimatedSpend,
        currency: raw.currency,
        status: raw.status as StagedChangeRow["status"],
        resultObjectId: raw.resultObjectId,
        failureCode: raw.failureCode,
        createdBy: raw.createdBy,
        createdAt: DateTime.makeUnsafe(raw.createdAt),
        updatedAt: DateTime.makeUnsafe(raw.updatedAt),
        confirmedAt: raw.confirmedAt === null ? null : DateTime.makeUnsafe(raw.confirmedAt),
      });
      return StagedChanges.of({
        put: (row) =>
          run(
            db
              .insert(stagedChanges)
              .values({
                id: row.id,
                workspaceId: row.workspaceId,
                adAccountId: row.adAccountId,
                kind: row.kind,
                targetId: row.targetId,
                summary: row.summary,
                payload: { ...row.payload },
                estimatedSpend: row.estimatedSpend,
                currency: row.currency,
                status: row.status,
                resultObjectId: row.resultObjectId,
                failureCode: row.failureCode,
                createdBy: row.createdBy,
                createdAt: toDate(row.createdAt),
                updatedAt: toDate(row.updatedAt),
                confirmedAt: row.confirmedAt === null ? null : toDate(row.confirmedAt),
              })
              .onConflictDoUpdate({
                target: stagedChanges.id,
                set: {
                  summary: row.summary,
                  payload: { ...row.payload },
                  estimatedSpend: row.estimatedSpend,
                  status: row.status,
                  resultObjectId: row.resultObjectId,
                  failureCode: row.failureCode,
                  updatedAt: toDate(row.updatedAt),
                  confirmedAt: row.confirmedAt === null ? null : toDate(row.confirmedAt),
                },
              }),
          ).pipe(Effect.asVoid),
        get: (workspaceId, changeId) =>
          run(
            db
              .select()
              .from(stagedChanges)
              .where(
                and(eq(stagedChanges.id, changeId), eq(stagedChanges.workspaceId, workspaceId)),
              ),
          ).pipe(Effect.map((rows) => (rows[0] === undefined ? null : toRow(rows[0])))),
        list: (workspaceId, filter) =>
          run(
            db
              .select()
              .from(stagedChanges)
              .where(
                and(
                  eq(stagedChanges.workspaceId, workspaceId),
                  ...(filter?.adAccountId === undefined
                    ? []
                    : [eq(stagedChanges.adAccountId, filter.adAccountId)]),
                  ...(filter?.status === undefined
                    ? []
                    : [eq(stagedChanges.status, filter.status)]),
                ),
              )
              .orderBy(desc(stagedChanges.createdAt)),
          ).pipe(Effect.map((rows) => rows.map(toRow))),
        update: (workspaceId, changeId, patch) =>
          Effect.gen(function* () {
            const set: Record<string, unknown> = {};
            if (patch.summary !== undefined) set["summary"] = patch.summary;
            if (patch.payload !== undefined) set["payload"] = { ...patch.payload };
            if (patch.estimatedSpend !== undefined) set["estimatedSpend"] = patch.estimatedSpend;
            if (patch.status !== undefined) set["status"] = patch.status;
            if (patch.resultObjectId !== undefined) set["resultObjectId"] = patch.resultObjectId;
            if (patch.failureCode !== undefined) set["failureCode"] = patch.failureCode;
            if (patch.updatedAt !== undefined) set["updatedAt"] = toDate(patch.updatedAt);
            if (patch.confirmedAt !== undefined)
              set["confirmedAt"] = patch.confirmedAt === null ? null : toDate(patch.confirmedAt);
            const updated = yield* run(
              db
                .update(stagedChanges)
                .set(set)
                .where(
                  and(eq(stagedChanges.id, changeId), eq(stagedChanges.workspaceId, workspaceId)),
                )
                .returning(),
            );
            return updated[0] === undefined ? null : toRow(updated[0]);
          }),
        remove: (workspaceId, changeId) =>
          run(
            db
              .delete(stagedChanges)
              .where(
                and(eq(stagedChanges.id, changeId), eq(stagedChanges.workspaceId, workspaceId)),
              )
              .returning({ id: stagedChanges.id }),
          ).pipe(Effect.map((rows) => rows.length > 0)),
      });
    }),
  );

export const DrizzleLeadMetadata = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    LeadMetadata,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      const toRow = (row: typeof leadMetadata.$inferSelect): LeadMetadataRow => ({
        workspaceId: row.workspaceId as WorkspaceId,
        leadId: row.leadId,
        adAccountId: row.adAccountId,
        formId: row.formId,
        status: row.status as AdLeadStatus,
        notes: row.notes,
        updatedAt: DateTime.makeUnsafe(row.updatedAt),
      });
      return LeadMetadata.of({
        get: (workspaceId, leadId) =>
          run(
            db
              .select()
              .from(leadMetadata)
              .where(
                and(eq(leadMetadata.workspaceId, workspaceId), eq(leadMetadata.leadId, leadId)),
              ),
          ).pipe(Effect.map((rows) => (rows[0] === undefined ? null : toRow(rows[0])))),
        getMany: (workspaceId, leadIds) =>
          Effect.gen(function* () {
            if (leadIds.length === 0) return new Map<string, LeadMetadataRow>();
            const rows = yield* run(
              db
                .select()
                .from(leadMetadata)
                .where(
                  and(
                    eq(leadMetadata.workspaceId, workspaceId),
                    inArray(leadMetadata.leadId, [...leadIds]),
                  ),
                ),
            );
            return new Map(rows.map((r) => [r.leadId, toRow(r)]));
          }),
        upsert: (row) =>
          run(
            db
              .insert(leadMetadata)
              .values({
                workspaceId: row.workspaceId,
                leadId: row.leadId,
                adAccountId: row.adAccountId,
                formId: row.formId,
                status: row.status,
                notes: row.notes,
                updatedAt: toDate(row.updatedAt),
              })
              .onConflictDoUpdate({
                target: [leadMetadata.workspaceId, leadMetadata.leadId],
                set: {
                  formId: row.formId,
                  status: row.status,
                  notes: row.notes,
                  updatedAt: toDate(row.updatedAt),
                },
              }),
          ).pipe(Effect.asVoid),
        remove: (workspaceId, leadId) =>
          run(
            db
              .delete(leadMetadata)
              .where(
                and(eq(leadMetadata.workspaceId, workspaceId), eq(leadMetadata.leadId, leadId)),
              ),
          ).pipe(Effect.asVoid),
      });
    }),
  );

export const DrizzleConversionDedup = <E, R>(url: Url<E, R>) =>
  Layer.effect(
    ConversionDedup,
    Effect.gen(function* () {
      const { db, run } = yield* sharedDrizzle(url);
      return ConversionDedup.of({
        claimNewEvents: ({ workspaceId, adAccountId, tagId, eventIds, recordedAt }) =>
          Effect.gen(function* () {
            const unique = [...new Set(eventIds)];
            if (unique.length === 0) return new Set<string>();
            const inserted = yield* run(
              db
                .insert(conversionDedup)
                .values(
                  unique.map((eventId) => ({
                    workspaceId,
                    adAccountId,
                    tagId,
                    eventId,
                    recordedAt: toDate(recordedAt),
                  })),
                )
                .onConflictDoNothing()
                .returning({ eventId: conversionDedup.eventId }),
            );
            return new Set(inserted.map((r) => r.eventId));
          }),
        releaseEvents: ({ workspaceId, adAccountId, tagId, eventIds }) =>
          eventIds.length === 0
            ? Effect.void
            : run(
                db
                  .delete(conversionDedup)
                  .where(
                    and(
                      eq(conversionDedup.workspaceId, workspaceId),
                      eq(conversionDedup.adAccountId, adAccountId),
                      eq(conversionDedup.tagId, tagId),
                      inArray(conversionDedup.eventId, [...eventIds]),
                    ),
                  ),
              ).pipe(Effect.asVoid),
        getAdTrackingTags: (workspaceId, adAccountId, adId) =>
          run(
            db
              .select({ tagIds: adTrackingTags.tagIds })
              .from(adTrackingTags)
              .where(
                and(
                  eq(adTrackingTags.workspaceId, workspaceId),
                  eq(adTrackingTags.adAccountId, adAccountId),
                  eq(adTrackingTags.adId, adId),
                ),
              ),
          ).pipe(Effect.map((rows) => rows[0]?.tagIds ?? [])),
        setAdTrackingTags: ({ workspaceId, adAccountId, adId, tagIds, updatedAt }) =>
          run(
            db
              .insert(adTrackingTags)
              .values({
                workspaceId,
                adAccountId,
                adId,
                tagIds: [...tagIds],
                updatedAt: toDate(updatedAt),
              })
              .onConflictDoUpdate({
                target: [
                  adTrackingTags.workspaceId,
                  adTrackingTags.adAccountId,
                  adTrackingTags.adId,
                ],
                set: {
                  tagIds: [...tagIds],
                  updatedAt: toDate(updatedAt),
                },
              }),
          ).pipe(Effect.asVoid),
      });
    }),
  );

/** Every ads store on Postgres. */
export const DrizzleAdsStores = <E, R>(url: Url<E, R>) =>
  Layer.mergeAll(
    DrizzleAccountIndex(url),
    DrizzleBoostIndex(url),
    DrizzleInsights(url),
    DrizzleListingPace(url),
    DrizzleAlertDismissals(url),
    DrizzleStagedChanges(url),
    DrizzleLeadMetadata(url),
    DrizzleConversionDedup(url),
  );
