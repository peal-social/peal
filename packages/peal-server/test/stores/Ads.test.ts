import { assert, describe, layer } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { AccountIndex, type AccountRow } from "peal-domain-ads/AdAccount/AccountIndex";
import { adAccountIdOf } from "peal-domain-ads/AdAccount/AdAccount.id";
import { ConnectionId } from "peal-domain-ads/AdAccount/Connection.id";
import { BoostId } from "peal-domain-ads/Boost/Boost.id";
import { BoostIndex, type BoostRow, parseCursor } from "peal-domain-ads/Boost/BoostIndex";
import { Currency } from "peal-domain-ads/Money";
import { NetworkAccountId } from "peal-domain-ads/Network";
import { Insights } from "peal-domain-ads/Reads/Insights";
import { ListingPace } from "peal-domain-ads/Reads/ListingPace";
import { TimeZone } from "peal-domain-ads/TimeZone";
import { PostId } from "peal-domain-shared/Post.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemoryAdsStores, type AdsStores } from "../../src/Ads/AdsHost.ts";
import { ConversionDedup } from "../../src/Ads/ConversionDedup.ts";
import { DrizzleAdsStores } from "../../src/Ads/DrizzleStores.ts";
import { databaseMissing, databaseUrl, Migrated, unique, url } from "./support.ts";

// One suite per port of the ads model, each run against memory and Postgres. Synthetic ids only.
const implementations: ReadonlyArray<readonly [string, Layer.Layer<AdsStores>, boolean]> = [
  ["memory", MemoryAdsStores, true],
  ["drizzle", DrizzleAdsStores(url).pipe(Layer.provide(Migrated)), databaseUrl !== ""],
];

const networkAccount = () => NetworkAccountId.make(`meta:${Math.floor(Math.random() * 1e12)}`);

const accountRow = (
  workspaceId: WorkspaceId,
  account = networkAccount(),
  over: Partial<AccountRow> = {},
): AccountRow => ({
  adAccountId: adAccountIdOf(workspaceId, account),
  workspaceId,
  networkAccountId: account,
  connectionId: ConnectionId.make(`connection-${unique()}`),
  name: "Synthetic ads",
  currency: Currency.make("EUR"),
  timeZone: TimeZone.make("Europe/Paris"),
  status: "active",
  connected: true,
  ...over,
});

const boostRow = (
  workspaceId: WorkspaceId,
  adAccountId: AccountRow["adAccountId"],
  at: string,
): BoostRow => ({
  boostId: BoostId.make(`boost-${unique()}`),
  workspaceId,
  adAccountId,
  postId: PostId.make("post-synthetic"),
  status: "Requested",
  committed: 2_000,
  currency: Currency.make("EUR"),
  startsAt: DateTime.makeUnsafe("2026-12-01T09:00:00Z"),
  endsAt: DateTime.makeUnsafe("2026-12-08T09:00:00Z"),
  requestedAt: DateTime.makeUnsafe(at),
});

for (const [name, store, available] of implementations) {
  describe.skipIf(!available)(
    `ads stores: ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      layer(store)((it) => {
        it.effect(
          "an account is kept, renamed, disconnected out of the list, and found by its network's account",
          () =>
            Effect.gen(function* () {
              const index = yield* AccountIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const other = WorkspaceId.make(`ws-${unique()}`);
              const shared = networkAccount();
              const mine = accountRow(ws, shared);
              const theirs = accountRow(other, shared);
              const second = accountRow(ws);
              for (const row of [mine, theirs, second]) yield* index.put(row);
              yield* index.update(mine.adAccountId, {
                name: "Synthetic ads renamed",
                status: "disabled",
              });
              const listed = yield* index.page(ws, { after: null, take: 10 });
              assert.deepStrictEqual(
                listed.entries.map((row) => row.adAccountId),
                [mine.adAccountId, second.adAccountId].sort(),
              );
              assert.deepInclude(
                listed.entries.find((row) => row.adAccountId === mine.adAccountId),
                { name: "Synthetic ads renamed", status: "disabled" },
              );
              const one = yield* index.page(ws, { after: null, take: 1 });
              assert.strictEqual(one.entries.length, 1);
              assert.isNotNull(one.cursor);
              assert.strictEqual(
                (yield* index.page(ws, { after: one.cursor, take: 1 })).entries.length,
                1,
              );
              assert.deepStrictEqual(
                (yield* index.reaching(shared)).map((row) => row.workspaceId).sort(),
                [ws, other].sort(),
              );

              yield* index.update(theirs.adAccountId, { connected: false });
              assert.deepStrictEqual(
                (yield* index.reaching(shared)).map((row) => row.adAccountId),
                [mine.adAccountId],
              );
              assert.deepStrictEqual(
                (yield* index.page(other, { after: null, take: 10 })).entries,
                [],
              );
              assert.strictEqual((yield* index.ofWorkspace(other)).length, 1);

              yield* index.removeWorkspace(ws);
              const remaining = yield* index.ofWorkspace(ws);
              assert.deepStrictEqual(remaining, []);
              assert.strictEqual((yield* index.ofWorkspace(other)).length, 1);
            }),
        );

        it.effect(
          "a boost is kept once, moves with its status, and is listed newest first by cursor",
          () =>
            Effect.gen(function* () {
              const index = yield* BoostIndex;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const account = accountRow(ws).adAccountId;
              const other = accountRow(ws).adAccountId;
              const old = boostRow(ws, account, "2026-11-28T10:00:00Z");
              const mid = boostRow(ws, other, "2026-11-29T10:00:00Z");
              const recent = boostRow(ws, account, "2026-11-30T10:00:00.250Z");
              for (const row of [
                old,
                mid,
                recent,
                boostRow(WorkspaceId.make(`ws-${unique()}`), account, "2026-12-01T00:00:00Z"),
              ]) {
                yield* index.insert(row);
              }
              yield* index.insert({ ...old, status: "Active" });
              yield* index.update(old.boostId, { status: "Stopped", committed: 500 });
              yield* index.update(mid.boostId, { status: "Failed", committed: 0 });
              yield* index.update(recent.boostId, { status: "Active" });

              const first = yield* index.page(ws, Option.none(), { after: Option.none(), take: 2 });
              assert.deepStrictEqual(
                first.entries.map((row) => row.boostId),
                [recent.boostId, mid.boostId],
              );
              assert.deepStrictEqual(
                first.entries.map((row) => [row.status, row.committed]),
                [
                  ["Active", 2_000],
                  ["Failed", 0],
                ],
              );
              const next = yield* index.page(ws, Option.none(), {
                after: parseCursor(first.cursor),
                take: 2,
              });
              assert.deepStrictEqual(next.entries, [{ ...old, status: "Stopped", committed: 500 }]);
              assert.isNull(next.cursor);
              const ofAccount = yield* index.page(ws, Option.some(account), {
                after: Option.none(),
                take: 10,
              });
              assert.deepStrictEqual(
                ofAccount.entries.map((row) => row.boostId),
                [recent.boostId, old.boostId],
              );
              const another = {
                ...boostRow(ws, account, "2026-11-30T11:00:00Z"),
                postId: PostId.make("post-other"),
              };
              yield* index.insert(another);
              const ofPost = yield* index.page(
                ws,
                Option.none(),
                { after: Option.none(), take: 10 },
                Option.some(PostId.make("post-other")),
              );
              assert.deepStrictEqual(
                ofPost.entries.map((row) => row.boostId),
                [another.boostId],
              );
            }),
        );

        it.effect(
          "an account's days are read by range, of its campaigns or of the objects named",
          () =>
            Effect.gen(function* () {
              const insights = yield* Insights;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const account = accountRow(ws).adAccountId;
              const dayOf = (objectId: string, day: string, spend: number) => ({
                objectId,
                day,
                spend,
                impressions: 100,
                reach: null,
                clicks: 3,
                results: spend > 5 ? 1 : null,
              });
              yield* insights.schedule(ws, account, new Date("2999-01-01T00:00:00Z"));
              yield* insights.save(
                ws,
                account,
                {
                  campaigns: [
                    { campaignId: "c-1", name: "Synthetic campaign 1", status: "active" },
                  ],
                  days: [
                    dayOf("c-1", "2026-12-01", 5),
                    dayOf("c-1", "2026-12-02", 7),
                    dayOf("ad-1", "2026-12-01", 5),
                    dayOf("c-1", "2026-12-09", 1),
                  ],
                  complete: true,
                },
                new Date("2999-01-01T00:00:00Z"),
              );
              const range = { since: "2026-12-01", until: "2026-12-05" };
              const ofCampaigns = yield* insights.days(account, range, { _tag: "Campaigns" });
              assert.deepStrictEqual(ofCampaigns, [
                dayOf("c-1", "2026-12-01", 5),
                dayOf("c-1", "2026-12-02", 7),
              ]);
              const ofAd = yield* insights.days(account, range, {
                _tag: "Objects",
                objectIds: ["ad-1"],
              });
              assert.deepStrictEqual(ofAd, [dayOf("ad-1", "2026-12-01", 5)]);
              const ofEmpty = yield* insights.days(account, range, {
                _tag: "Objects",
                objectIds: [],
              });
              assert.deepStrictEqual(ofEmpty, []);
              yield* insights.forget(account);
            }),
        );

        it.effect(
          "what was read is kept by account, archives only on a complete read, is due on time, and goes when asked",
          () =>
            Effect.gen(function* () {
              const insights = yield* Insights;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const account = accountRow(ws).adAccountId;
              const campaign = (n: number, status: "active" | "paused" = "active") => ({
                campaignId: `c-${n}`,
                name: `Synthetic campaign ${n}`,
                status,
              });
              const dayOf = (day: string, spend: number) => ({
                objectId: "ad-1",
                day,
                spend,
                impressions: 100,
                reach: null,
                clicks: 3,
                results: null,
              });
              const far = new Date("2999-01-01T00:00:00Z");
              // A new account is due at once; scheduling it later moves nothing.
              yield* insights.schedule(ws, account, new Date("2026-11-30T10:00:00Z"));
              yield* insights.schedule(ws, account, new Date("2026-11-30T12:00:00Z"));
              const dueInitial = yield* insights.due(new Date("2026-11-30T10:00:00Z"), 1_000);
              assert.include(dueInitial, account);

              yield* insights.save(
                ws,
                account,
                {
                  campaigns: [campaign(1), campaign(2)],
                  days: [dayOf("2025-10-01", 5), dayOf("2026-11-29", 7)],
                  complete: true,
                },
                far,
              );
              const dueAfterSave = yield* insights.due(new Date("2026-11-30T10:00:00Z"), 1_000);
              assert.notInclude(dueAfterSave, account);
              // A read cut short archives nothing, and changes what it read.
              yield* insights.save(
                ws,
                account,
                {
                  campaigns: [campaign(1, "paused")],
                  days: [dayOf("2026-11-29", 9)],
                  complete: false,
                },
                far,
              );
              let page = yield* insights.campaigns(account, { after: null, take: 10 });
              assert.deepStrictEqual(
                page.entries.map((each) => each.status),
                ["paused", "active"],
              );
              // A complete read archives what it no longer names, and deletes nothing.
              yield* insights.save(
                ws,
                account,
                { campaigns: [campaign(1)], days: [], complete: true },
                far,
              );
              page = yield* insights.campaigns(account, { after: null, take: 1 });
              assert.deepStrictEqual(page.entries, [campaign(1)]);
              const rest = yield* insights.campaigns(account, { after: page.cursor, take: 1 });
              assert.deepStrictEqual(rest.entries, [{ ...campaign(2), status: "archived" }]);

              // Days before the retention's limit go; the others stay.
              const purged = yield* insights.purge("2025-11-01");
              assert.isAtLeast(purged, 1);
              yield* insights.forget(account);
              assert.deepStrictEqual(
                (yield* insights.campaigns(account, { after: null, take: 10 })).entries,
                [],
              );
              const dueAfterForget = yield* insights.due(far, 1_000);
              assert.notInclude(dueAfterForget, account);

              // A late save or describe after forget must never resurrect the forgotten account.
              yield* insights.save(
                ws,
                account,
                { campaigns: [campaign(1)], days: [dayOf("2026-11-29", 11)], complete: true },
                new Date("2026-11-30T10:05:00Z"),
              );
              yield* insights.describe(account, {
                spendCap: 10_000,
                amountSpent: 500,
                readAt: DateTime.makeUnsafe("2026-11-30T10:05:00Z"),
              });
              const dueAfterLateSave = yield* insights.due(far, 1_000);
              assert.notInclude(dueAfterLateSave, account);
              assert.deepStrictEqual(
                (yield* insights.campaigns(account, { after: null, take: 10 })).entries,
                [],
              );
              const daysAfterLateSave = yield* insights.days(
                account,
                { since: "2026-11-01", until: "2026-12-01" },
                { _tag: "Objects", objectIds: ["ad-1"] },
              );
              assert.deepStrictEqual(daysAfterLateSave, []);
              assert.strictEqual((yield* insights.described([account])).size, 0);
            }),
        );

        it.effect(
          "what the network said of an account's own money is kept from its last read, and goes with the account",
          () =>
            Effect.gen(function* () {
              const insights = yield* Insights;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const account = accountRow(ws).adAccountId;
              const never = accountRow(ws).adAccountId;
              const readAt = DateTime.makeUnsafe("2026-11-30T10:00:00Z");
              yield* insights.schedule(ws, account, new Date("2999-01-01T00:00:00Z"));
              yield* insights.describe(account, {
                spendCap: 5_000_000_000,
                amountSpent: 12_345,
                readAt,
              });
              // A later read replaces it: a cap taken off at the network is null.
              const later = DateTime.makeUnsafe("2026-11-30T16:00:00Z");
              yield* insights.describe(account, {
                spendCap: null,
                amountSpent: 20_000,
                readAt: later,
              });
              const kept = yield* insights.described([account, never]);
              assert.deepStrictEqual([...kept.keys()], [account]);
              assert.deepStrictEqual(kept.get(account), {
                spendCap: null,
                amountSpent: 20_000,
                readAt: later,
              });
              assert.strictEqual((yield* insights.described([])).size, 0);
              yield* insights.forget(account);
              assert.strictEqual((yield* insights.described([account])).size, 0);
            }),
        );

        it.effect(
          "listings are paced per connection and per workspace in the hour, and Google's per day",
          () =>
            Effect.gen(function* () {
              const pace = yield* ListingPace;
              const ws = WorkspaceId.make(`ws-${unique()}`);
              const connection = ConnectionId.make(`connection-${unique()}`);
              const at = new Date("2026-11-30T10:00:00Z");
              for (let n = 0; n < 10; n += 1) {
                assert.strictEqual(
                  (yield* pace.take(ws, connection, "meta", new Date(at.getTime() + n * 1_000)))
                    ._tag,
                  "Taken",
                );
              }
              const limited = yield* pace.take(
                ws,
                connection,
                "meta",
                new Date(at.getTime() + 20_000),
              );
              assert.deepStrictEqual(limited, {
                _tag: "Limited",
                until: new Date(at.getTime() + 3_600_000),
              });
              // Another connection of the workspace still lists, until the workspace's thirty.
              const another = ConnectionId.make(`connection-${unique()}`);
              assert.strictEqual(
                (yield* pace.take(ws, another, "meta", new Date(at.getTime() + 30_000)))._tag,
                "Taken",
              );
              // An hour on, the connection lists again.
              assert.strictEqual(
                (yield* pace.take(ws, connection, "meta", new Date(at.getTime() + 3_600_001)))._tag,
                "Taken",
              );
            }),
        );

        it.effect("gives back the conversion events a failed forward claimed, and no other", () =>
          Effect.gen(function* () {
            const dedup = yield* ConversionDedup;
            const workspaceId = WorkspaceId.make(`ws-conv-${unique()}`);
            const scope = { workspaceId, adAccountId: "act-synthetic-1", tagId: "tag-synthetic-1" };
            const recordedAt = DateTime.makeUnsafe("2026-12-08T12:00:00Z");
            const first = yield* dedup.claimNewEvents({
              ...scope,
              eventIds: ["e1", "e2"],
              recordedAt,
            });
            assert.deepStrictEqual([...first].toSorted(), ["e1", "e2"]);

            yield* dedup.releaseEvents({ ...scope, eventIds: ["e2"] });

            const again = yield* dedup.claimNewEvents({
              ...scope,
              eventIds: ["e1", "e2"],
              recordedAt,
            });
            assert.deepStrictEqual([...again], ["e2"]);
          }),
        );
      });
    },
  );
}
