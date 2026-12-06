import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { PostId } from "peal-domain-shared/Post.id";
import { MemoryAccountIndex } from "../src/AdAccount/AccountIndex.ts";
import { Accounts } from "../src/AdAccount/Accounts.query.ts";
import { AdAccountNotFound } from "../src/AdAccount/AdAccountNotFound.rejection.ts";
import { AdsUnavailable } from "../src/AdAccount/ConnectAdAccount.command.ts";
import { Networks } from "../src/AdAccount/Networks.query.ts";
import { Signer } from "../src/AdAccount/Signer.query.ts";
import { Ads, AdsHandlers } from "../src/Ads.model.ts";
import { MemoryBoostIndex } from "../src/Boost/BoostIndex.ts";
import { Boosts } from "../src/Boost/Boosts.query.ts";
import { type Modes, modesOf } from "../src/Mode.ts";
import { Network as AdNetwork, traits } from "../src/Network.ts";
import { CallStarted } from "../src/Placement/CallStarted.event.ts";
import { CallEnded } from "../src/Placement/EndCall.command.ts";
import { MemoryGate } from "../src/Placement/Gate.ts";
import { Network } from "../src/Placement/Network.external.ts";
import { Posts } from "../src/Placement/Posts.external.ts";
import { fixedSettings } from "../src/Placement/Settings.ts";
import { AccountInsights } from "../src/Reads/AccountInsights.query.ts";
import { CampaignInsights } from "../src/Reads/CampaignInsights.query.ts";
import { type InsightDay, Insights, MemoryInsights } from "../src/Reads/Insights.ts";
import { InvalidRange } from "../src/Reads/InvalidRange.rejection.ts";
import { PostInsights } from "../src/Reads/PostInsights.query.ts";
import {
  adAccount,
  adAccountId,
  adminPermissions,
  announcing,
  as,
  boost,
  boostId,
  connected,
  editorPermissions,
  eur,
  now,
  otherWs,
  owner,
  request,
  requested,
  spendMeta,
  ws,
} from "./fixtures.ts";

// Synthetic ids and amounts only.

const day = (
  objectId: string,
  on: string,
  spend: number,
  results: number | null = null,
): InsightDay => ({
  objectId,
  day: on,
  spend,
  impressions: spend * 10,
  reach: spend,
  clicks: spend / 10,
  results,
});

// The store as the sweep left it: two campaigns, their own days, and an ad's days, which an account's totals leave out.
const seeded = Layer.effectDiscard(
  Effect.gen(function* () {
    const insights = yield* Insights;
    const at = new Date("2026-12-03T10:00:00Z");
    yield* insights.schedule(ws, adAccountId, at);
    yield* insights.save(
      ws,
      adAccountId,
      {
        campaigns: [
          { campaignId: "c-1", name: "Synthetic campaign 1", status: "active" },
          { campaignId: "c-2", name: "Synthetic campaign 2", status: "paused" },
        ],
        days: [
          day("c-1", "2026-12-01", 100, 2),
          day("c-1", "2026-12-02", 50),
          day("c-2", "2026-12-01", 300),
          day("ad-9", "2026-12-01", 100, 2),
          day("c-1", "2026-12-20", 1_000),
        ],
        complete: true,
      },
      at,
    );
    yield* insights.describe(adAccountId, {
      spendCap: 50_000,
      amountSpent: 12_345,
      readAt: DateTime.makeUnsafe("2026-12-03T04:00:00Z"),
    });
  }),
).pipe(Layer.provideMerge(MemoryInsights));

const storyOn = (modes: Modes = spendMeta) =>
  Story.make(Ads, {
    layer: AdsHandlers.pipe(
      Layer.provide(
        Layer.mergeAll(
          MemoryGate,
          fixedSettings(modes),
          seeded,
          MemoryAccountIndex,
          MemoryBoostIndex,
          announcing([]),
        ),
      ),
    ),
    stub: [Network, Posts],
  });
const story = storyOn();

const december = { adAccountId, since: "2026-12-01", until: "2026-12-10" };

describe("an ad account's insights", () => {
  it.effect(
    "the list of accounts says the spend cap set at the network and what was spent against it, as last read",
    () =>
      story(
        Story.given(adAccount, connected()),
        as(editorPermissions),
        Story.query(Accounts, {}, [
          {
            adAccountId,
            spendCap: 50_000,
            amountSpent: 12_345,
            readAt: DateTime.makeUnsafe("2026-12-03T04:00:00Z"),
          },
        ]),
      ),
  );

  it.effect(
    "a member with ads:read reads its campaigns' days and their totals, never an ad's twice",
    () =>
      story(
        Story.given(adAccount, connected()),
        as(editorPermissions),
        Story.query(AccountInsights, december, {
          currency: eur,
          days: [
            { day: "2026-12-01", spend: 400, impressions: 4_000, clicks: 40, results: 2 },
            { day: "2026-12-02", spend: 50, impressions: 500, clicks: 5, results: null },
          ],
          totals: { spend: 450, impressions: 4_500, clicks: 45, results: 2 },
        }),
      ),
  );

  it.effect("each campaign's totals over the range, those that spent most first", () =>
    story(
      Story.given(adAccount, connected()),
      as(editorPermissions),
      Story.query(CampaignInsights, december, {
        currency: eur,
        campaigns: [
          {
            campaignId: "c-2",
            name: "Synthetic campaign 2",
            status: "paused",
            spend: 300,
            impressions: 3_000,
            clicks: 30,
            results: null,
          },
          {
            campaignId: "c-1",
            name: "Synthetic campaign 1",
            status: "active",
            spend: 150,
            impressions: 1_500,
            clicks: 15,
            results: 2,
          },
        ],
      }),
    ),
  );

  it.effect(
    "another workspace, a member without ads:read, an account not connected and a range backwards are refused",
    () =>
      story(
        as(editorPermissions),
        Story.query(AccountInsights, december),
        Story.rejected(AdAccountNotFound.make({ adAccountId })),
        Story.given(adAccount, connected()),
        as(editorPermissions, { _tag: "Session", secondFactor: false }, otherWs),
        Story.query(CampaignInsights, december),
        Story.rejected(MissingPermission.make({ permission: "ads:read" })),
        as([]),
        Story.query(AccountInsights, december),
        Story.rejected(MissingPermission.make({ permission: "ads:read" })),
        as(editorPermissions),
        Story.query(AccountInsights, { adAccountId, since: "2026-12-10", until: "2026-12-01" }),
        Story.rejected(InvalidRange.make({ maxDays: 396 })),
        Story.query(CampaignInsights, { adAccountId, since: "2025-01-01", until: "2026-12-01" }),
        Story.rejected(InvalidRange.make({ maxDays: 396 })),
      ),
  );
});

describe("a post's paid numbers", () => {
  it.effect(
    "each boost of the post, with what its campaign added up to; a boost with no campaign yet counts zero",
    () =>
      story(
        Story.clock(now),
        Story.given(adAccount, connected()),
        Story.given(
          boost(1),
          requested(request(1, 2_000), 2_000),
          CallStarted.make({ seq: 1, step: "createCampaign" }),
          CallEnded.make({ seq: 1, outcome: { _tag: "Done", objectId: "c-1" } }),
        ),
        Story.given(boost(2), requested(request(2, 1_000), 1_000)),
        as(editorPermissions),
        Story.query(PostInsights, { postId: PostId.make("post-1") }, [
          {
            boostId: boostId(2),
            adAccountId,
            status: "Requested",
            currency: eur,
            campaignId: null,
            spend: 0,
            impressions: 0,
            clicks: 0,
            results: null,
          },
          {
            boostId: boostId(1),
            adAccountId,
            status: "Requested",
            currency: eur,
            campaignId: "c-1",
            spend: 1_150,
            impressions: 11_500,
            clicks: 115,
            results: 2,
          },
        ]),
        Story.query(PostInsights, { postId: PostId.make("post-2") }, []),
        as(editorPermissions, { _tag: "Session", secondFactor: false }, otherWs),
        Story.query(PostInsights, { postId: PostId.make("post-1") }, []),
      ),
  );

  it.effect("the boosts' list filters by post", () =>
    story(
      Story.clock(now),
      Story.given(boost(1), requested(request(1, 2_000), 2_000)),
      as(editorPermissions),
      Story.query(Boosts, { postId: PostId.make("post-1") }, [{ boostId: boostId(1) }]),
      Story.query(Boosts, { postId: PostId.make("post-2") }, []),
    ),
  );
});

describe("what the server offers, and who may sign in", () => {
  it.effect("a member reads each network's mode", () =>
    story(
      as(editorPermissions),
      Story.query(
        Networks,
        {},
        AdNetwork.literals.map((network) => ({
          network,
          mode:
            network === "meta"
              ? ("spend" as const)
              : network === "google"
                ? ("read" as const)
                : ("off" as const),
          spends: traits[network].spends,
        })),
      ),
    ),
  );

  it.effect("a member with ads:manage in their own session may sign in, for their workspace", () =>
    story(
      as(adminPermissions),
      Story.query(Signer, { network: "meta" }, { workspaceId: ws, userId: owner }),
    ),
  );

  it.effect("an API key, a member without ads:manage and a network turned off are refused", () =>
    storyOn(modesOf({ meta: "spend", google: "off" }))(
      as(adminPermissions, { _tag: "ApiKey", keyId: "key-synthetic" }),
      Story.query(Signer, { network: "meta" }),
      Story.rejected(PersonRequired.make()),
      as(editorPermissions),
      Story.query(Signer, { network: "meta" }),
      Story.rejected(MissingPermission.make({ permission: "ads:manage" })),
      as(adminPermissions),
      Story.query(Signer, { network: "google" }),
      Story.rejected(AdsUnavailable.make({ network: "google" })),
    ),
  );
});
