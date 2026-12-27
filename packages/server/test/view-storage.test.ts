import { describe, expect, it } from "@effect/vitest";
import type * as Schema from "effect/Schema";
import {
  isUnkeptInput,
  maxUnlistedSources,
  withRecentSources,
} from "../src/runtime/ViewStorage.ts";

const ADS = "Peal.WorkspaceAdsView/ws_1";
const POSTS = "Peal.WorkspacePostsView/ws_1";

/** A view that lists `listed`, and heard from `sources` in this order. */
const snapshotOf = (sources: readonly string[], listed: Schema.JsonObject) => ({
  checkpoints: Object.fromEntries(sources.map((source) => [source, 3])),
  emitted: Object.fromEntries(sources.map((source) => [source, { sourceSeq: 3 }])),
  last: { seq: 3, stream: sources.at(-1) ?? "" },
  seq: 0,
  state: { accounts: {}, proposals: listed },
  version: 7,
});

const sourcesOf = (count: number) =>
  Array.from({ length: count }, (_, index) => `AdChangeProposal/prop_${String(index)}`);

describe("what a view remembers of the objects it heard from", () => {
  it("is all it lists, and the last thousand others", () => {
    const sources = sourcesOf(maxUnlistedSources + 51);
    const kept = withRecentSources({
      object: ADS,
      key: "snapshot",
      value: snapshotOf(sources, { prop_0: {}, prop_7: {} }),
    });

    // The two it lists stay, and so does the one it heard from last.
    expect(Object.keys(kept.checkpoints)).toEqual(
      sources.filter((_, index) => index === 0 || index === 7 || index >= 50),
    );
    expect(Object.keys(kept.emitted)).toEqual(Object.keys(kept.checkpoints));
    expect(kept).toMatchObject({ seq: 0, state: { proposals: { prop_7: {} } }, version: 7 });
  });

  it("orders them by when it heard from each", () => {
    const sources = sourcesOf(3);
    const kept = withRecentSources({
      object: ADS,
      key: "snapshot",
      value: {
        ...snapshotOf(sources, {}),
        last: { seq: 3, stream: "AdChangeProposal/prop_0" },
      },
    });

    expect(Object.keys(kept.checkpoints)).toEqual([
      "AdChangeProposal/prop_1",
      "AdChangeProposal/prop_2",
      "AdChangeProposal/prop_0",
    ]);
  });

  it("keeps a campaign that is listed without its workspace", () => {
    const campaign = "AdCampaignSnapshot/ws_1:ad_1:cmp_1";
    const kept = withRecentSources({
      object: "Peal.WorkspaceAnalyticsViewV1/ws_1",
      key: "snapshot",
      value: {
        ...snapshotOf([campaign, ...sourcesOf(maxUnlistedSources + 1)], {}),
        state: { organicPosts: {}, paidCampaigns: { "ad_1:cmp_1": {} } },
      },
    });

    expect(Object.keys(kept.checkpoints)).toHaveLength(maxUnlistedSources + 2);
    expect(kept.checkpoints[campaign]).toBe(3);
  });

  it("counts the rewrites of the last thousand objects it took some from", () => {
    const sources = sourcesOf(maxUnlistedSources + 51);
    const revs = {
      n: 4,
      pending: 2,
      taken: Object.fromEntries(sources.map((source, index) => [source, index])),
    };
    const kept = withRecentSources({ object: ADS, key: "revs", value: revs });

    expect(kept).toMatchObject({ n: 4, pending: 2 });
    expect(Object.keys(kept.taken)).toEqual(sources.slice(51));
    expect(kept.taken["AdChangeProposal/prop_51"]).toBe(51);
    expect(withRecentSources({ object: ADS, key: "revs", value: kept })).toEqual(kept);
    expect(
      withRecentSources({ object: "Peal.PostAggregate/post_1", key: "revs", value: revs }),
    ).toBe(revs);
  });

  it("touches nothing else that is stored", () => {
    const snapshot = snapshotOf(sourcesOf(maxUnlistedSources + 51), {});

    expect(
      withRecentSources({ object: "Peal.PostAggregate/post_1", key: "snapshot", value: snapshot }),
    ).toBe(snapshot);
    expect(withRecentSources({ object: POSTS, key: "routed", value: snapshot })).toBe(snapshot);
    expect(withRecentSources({ object: POSTS, key: "snapshot", value: { state: null } })).toEqual({
      state: null,
    });
  });
});

describe("the views that keep no log", () => {
  it("are those of ad accounts and statistics, which take no rewrite either", () => {
    for (const view of [ADS, "Peal.WorkspaceAnalyticsViewV1/ws_1"]) {
      expect(isUnkeptInput(view, "in:000000000001")).toBe(true);
      expect(isUnkeptInput(view, "rev:AdAccount/ad_1|000000000001")).toBe(true);
      expect(isUnkeptInput(view, "revs")).toBe(false);
      expect(isUnkeptInput(view, "rev-wait:root|AdAccount/ad_1")).toBe(false);
    }
    expect(isUnkeptInput(POSTS, "in:000000000001")).toBe(false);
    expect(isUnkeptInput(POSTS, "rev:Post/post_1|000000000001")).toBe(false);
  });
});
