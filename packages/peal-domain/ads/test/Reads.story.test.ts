import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { MemoryAccountIndex } from "../src/AdAccount/AccountIndex.ts";
import { AdAccountNotFound } from "../src/AdAccount/AdAccountNotFound.rejection.ts";
import { ConnectionId } from "../src/AdAccount/Connection.id.ts";
import {
  AdAccountDisconnected,
  DisconnectAdAccount,
} from "../src/AdAccount/DisconnectAdAccount.command.ts";
import { Ads, AdsHandlers } from "../src/Ads.model.ts";
import { MemoryBoostIndex } from "../src/Boost/BoostIndex.ts";
import { MemoryGate } from "../src/Placement/Gate.ts";
import { Network } from "../src/Placement/Network.external.ts";
import { Posts } from "../src/Placement/Posts.external.ts";
import { fixedSettings } from "../src/Placement/Settings.ts";
import { Campaigns } from "../src/Reads/Campaigns.query.ts";
import { type Campaign, Insights, MemoryInsights } from "../src/Reads/Insights.ts";
import { ListingPace, MemoryListingPace } from "../src/Reads/ListingPace.ts";
import {
  adAccount,
  adAccountId,
  adminPermissions,
  as,
  connected,
  editorPermissions,
  otherAdAccountId,
  otherWs,
  spendMeta,
  ws,
  announcing,
} from "./fixtures.ts";

const campaign = (n: number, status: Campaign["status"] = "active"): Campaign => ({
  campaignId: `c-${n}`,
  name: `Synthetic campaign ${n}`,
  status,
});

// The store as the server's sweep left it: three campaigns of the account.
const seeded = Layer.effectDiscard(
  Effect.gen(function* () {
    const insights = yield* Insights;
    const at = new Date("2026-11-30T10:00:00Z");
    yield* insights.schedule(ws, adAccountId, at);
    yield* insights.save(
      ws,
      adAccountId,
      { campaigns: [campaign(1), campaign(2), campaign(3)], days: [], complete: true },
      at,
    );
  }),
).pipe(Layer.provideMerge(MemoryInsights));

const story = Story.make(Ads, {
  layer: AdsHandlers.pipe(
    Layer.provide(
      Layer.mergeAll(
        MemoryGate,
        fixedSettings(spendMeta),
        seeded,
        MemoryAccountIndex,
        MemoryBoostIndex,
        announcing([]),
      ),
    ),
  ),
  stub: [Network, Posts],
});

describe("what was read from the network is read from the insights store", () => {
  it.effect("a member with ads:read reads the account's campaigns, a page at a time", () =>
    story(
      Story.given(adAccount, connected()),
      as(editorPermissions),
      Story.query(Campaigns, { adAccountId }, [campaign(1), campaign(2)], { take: 2 }),
      Story.query(Campaigns, { adAccountId }, [campaign(3)], { take: 2, after: "c-2" }),
    ),
  );

  it.effect(
    "another workspace, a member without ads:read, and an account not connected are refused",
    () =>
      story(
        Story.given(adAccount, connected()),
        as(editorPermissions, { _tag: "Session", secondFactor: false }, otherWs),
        Story.query(Campaigns, { adAccountId }),
        Story.rejected(MissingPermission.make({ permission: "ads:read" })),
        as([]),
        Story.query(Campaigns, { adAccountId }),
        Story.rejected(MissingPermission.make({ permission: "ads:read" })),
        as(editorPermissions, { _tag: "Session", secondFactor: false }, otherWs),
        Story.query(Campaigns, { adAccountId: otherAdAccountId }),
        Story.rejected(AdAccountNotFound.make({ adAccountId: otherAdAccountId })),
      ),
  );

  it.effect("disconnecting the account forgets what was read of it", () =>
    story(
      Story.given(adAccount, connected()),
      as(adminPermissions),
      Story.when(DisconnectAdAccount.make({ adAccountId })),
      Story.then(adAccount, AdAccountDisconnected.make({ workspaceId: ws })),
      Story.query(Campaigns, { adAccountId }),
      Story.rejected(AdAccountNotFound.make({ adAccountId })),
      Story.given(adAccount, connected()),
      Story.query(Campaigns, { adAccountId }, []),
    ),
  );
});

describe("the insights store", () => {
  it.effect(
    "a complete read archives what it no longer names; a read cut short archives nothing",
    () =>
      Effect.gen(function* () {
        const insights = yield* Insights;
        const at = new Date("2026-11-30T10:00:00Z");
        yield* insights.schedule(ws, adAccountId, at);
        yield* insights.save(
          ws,
          adAccountId,
          { campaigns: [campaign(1), campaign(2)], days: [], complete: true },
          at,
        );
        yield* insights.save(
          ws,
          adAccountId,
          { campaigns: [campaign(1)], days: [], complete: false },
          at,
        );
        expect((yield* insights.campaigns(adAccountId, { after: null, take: 10 })).entries).toEqual(
          [campaign(1), campaign(2)],
        );
        yield* insights.save(
          ws,
          adAccountId,
          { campaigns: [campaign(1)], days: [], complete: true },
          at,
        );
        expect((yield* insights.campaigns(adAccountId, { after: null, take: 10 })).entries).toEqual(
          [campaign(1), campaign(2, "archived")],
        );
      }).pipe(Effect.provide(MemoryInsights)),
  );

  it.effect("the accounts due are the sweep's cursor: earliest first, none before its time", () =>
    Effect.gen(function* () {
      const insights = yield* Insights;
      yield* insights.schedule(ws, adAccountId, new Date("2026-11-30T10:00:00Z"));
      yield* insights.save(
        ws,
        adAccountId,
        { campaigns: [], days: [], complete: true },
        new Date("2026-11-30T11:00:00Z"),
      );
      const dueBefore = yield* insights.due(new Date("2026-11-30T10:59:59Z"), 10);
      expect(dueBefore).toEqual([]);
      const dueAt = yield* insights.due(new Date("2026-11-30T11:00:00Z"), 10);
      expect(dueAt).toEqual([adAccountId]);
    }).pipe(Effect.provide(MemoryInsights)),
  );
});

describe("the listing pace", () => {
  it.effect(
    "ten listings a connection an hour, then the next is allowed when the first leaves the hour",
    () =>
      Effect.gen(function* () {
        const pace = yield* ListingPace;
        const connection = ConnectionId.make("connection-1");
        const start = new Date("2026-11-30T10:00:00Z").getTime();
        for (let n = 0; n < 10; n += 1) {
          expect((yield* pace.take(ws, connection, "meta", new Date(start + n * 1_000)))._tag).toBe(
            "Taken",
          );
        }
        const limited = yield* pace.take(ws, connection, "meta", new Date(start + 20_000));
        expect(limited).toEqual({
          _tag: "Limited",
          until: new Date(start + 3_600_000),
        });
        expect((yield* pace.take(ws, connection, "meta", new Date(start + 3_600_000)))._tag).toBe(
          "Taken",
        );
      }).pipe(Effect.provide(MemoryListingPace)),
  );
});
