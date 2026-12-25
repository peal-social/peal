import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";
import {
  isUnkeptInput,
  maxUnlistedSources,
  withRecentSources,
} from "../src/runtime/ViewStorage.ts";

const RefPerSource = Schema.Record(Schema.String, Schema.Unknown);
const RefViewSnapshot = Schema.Struct({
  checkpoints: RefPerSource,
  emitted: Schema.optionalKey(RefPerSource),
  folded: Schema.optionalKey(RefPerSource),
  last: Schema.optionalKey(Schema.Struct({ stream: Schema.String })),
  state: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)),
});
const decodeRefViewSnapshot = Schema.decodeUnknownOption(RefViewSnapshot);
const isRefList = Schema.is(RefPerSource);
const hasRefRevisions = Schema.is(Schema.Struct({ taken: RefPerSource }));
const refViewObject = /^Peal\.\w+View(V\d+)?\//u;

const refIsListed = (lists: readonly (typeof RefPerSource.Type)[], source: string): boolean => {
  const id = source.slice(source.indexOf("/") + 1);
  const withoutWorkspace = id.slice(id.indexOf(":") + 1);

  return lists.some((list) => Object.hasOwn(list, id) || Object.hasOwn(list, withoutWorkspace));
};

/** Exact original Schema-based reference implementation for byte-for-byte parity tests. */
const referenceWithRecentSources = <Value>(object: string, key: string, value: Value): Value => {
  if ((key !== "snapshot" && key !== "revs") || !refViewObject.test(object)) {
    return value;
  }
  if (key === "revs") {
    if (!hasRefRevisions(value)) {
      return value;
    }
    const { taken } = value;
    const recent = new Set(Object.keys(taken).slice(-maxUnlistedSources));

    return recent.size < maxUnlistedSources
      ? value
      : { ...value, taken: Record.filter(taken, (_, source) => recent.has(source)) };
  }

  const snapshot = Option.getOrUndefined(decodeRefViewSnapshot(value));
  if (snapshot === undefined) {
    return value;
  }

  const { checkpoints, emitted, folded, last, state } = snapshot;
  const sources = Object.keys(checkpoints);
  const lists = Object.values(state ?? {}).filter(isRefList);
  const leaving = new Set(
    sources.length <= maxUnlistedSources
      ? []
      : sources
          .filter((source) => source !== last?.stream && !refIsListed(lists, source))
          .slice(0, -maxUnlistedSources),
  );
  const recent = (perSource: typeof RefPerSource.Type): typeof RefPerSource.Type => {
    const kept = Record.filter(perSource, (_, source) => !leaving.has(source));
    const latest = last === undefined ? undefined : kept[last.stream];

    return last === undefined || latest === undefined
      ? kept
      : { ...Record.remove(kept, last.stream), [last.stream]: latest };
  };

  return {
    ...value,
    checkpoints: recent(checkpoints),
    ...(emitted === undefined ? {} : { emitted: recent(emitted) }),
    ...(folded === undefined ? {} : { folded: recent(folded) }),
  };
};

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
    const kept = withRecentSources(
      ADS,
      "snapshot",
      snapshotOf(sources, { prop_0: {}, prop_7: {} }),
    );

    // The two it lists stay, and so does the one it heard from last.
    expect(Object.keys(kept.checkpoints)).toEqual(
      sources.filter((_, index) => index === 0 || index === 7 || index >= 50),
    );
    expect(Object.keys(kept.emitted)).toEqual(Object.keys(kept.checkpoints));
    expect(kept).toMatchObject({ seq: 0, state: { proposals: { prop_7: {} } }, version: 7 });
  });

  it("orders them by when it heard from each", () => {
    const sources = sourcesOf(3);
    const kept = withRecentSources(ADS, "snapshot", {
      ...snapshotOf(sources, {}),
      last: { seq: 3, stream: "AdChangeProposal/prop_0" },
    });

    expect(Object.keys(kept.checkpoints)).toEqual([
      "AdChangeProposal/prop_1",
      "AdChangeProposal/prop_2",
      "AdChangeProposal/prop_0",
    ]);
  });

  it("keeps a campaign that is listed without its workspace", () => {
    const campaign = "AdCampaignSnapshot/ws_1:ad_1:cmp_1";
    const kept = withRecentSources("Peal.WorkspaceAnalyticsViewV1/ws_1", "snapshot", {
      ...snapshotOf([campaign, ...sourcesOf(maxUnlistedSources + 1)], {}),
      state: { organicPosts: {}, paidCampaigns: { "ad_1:cmp_1": {} } },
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
    const kept = withRecentSources(ADS, "revs", revs);

    expect(kept).toMatchObject({ n: 4, pending: 2 });
    expect(Object.keys(kept.taken)).toEqual(sources.slice(51));
    expect(kept.taken["AdChangeProposal/prop_51"]).toBe(51);
    expect(withRecentSources(ADS, "revs", kept)).toEqual(kept);
    expect(withRecentSources("Peal.PostAggregate/post_1", "revs", revs)).toBe(revs);
  });

  it("touches nothing else that is stored", () => {
    const snapshot = snapshotOf(sourcesOf(maxUnlistedSources + 51), {});

    expect(withRecentSources("Peal.PostAggregate/post_1", "snapshot", snapshot)).toBe(snapshot);
    expect(withRecentSources(POSTS, "routed", snapshot)).toBe(snapshot);
    expect(withRecentSources(POSTS, "snapshot", { state: null })).toEqual({ state: null });
  });

  it("matches the reference implementation byte-for-byte and in key order across all shapes", () => {
    const postSources = (count: number) =>
      Array.from({ length: count }, (_, index) => `Post/post_${String(index)}`);
    const makePostSnap = (
      sources: readonly string[],
      listedCount: number,
      options?: {
        readonly includeEmitted?: boolean;
        readonly includeFolded?: boolean;
        readonly lastStream?: string | null;
        readonly nullState?: boolean;
      },
    ) => {
      const posts = Object.fromEntries(
        Array.from({ length: listedCount }, (_, index) => [
          `post_${String(index)}`,
          { status: "draft" },
        ]),
      );
      const checkpoints = Object.fromEntries(sources.map((source, index) => [source, index + 1]));

      return {
        checkpoints,
        ...(options?.includeEmitted !== false
          ? {
              emitted: Object.fromEntries(
                sources.map((source, index) => [source, { sourceSeq: index + 1 }]),
              ),
            }
          : {}),
        ...(options?.includeFolded === true
          ? { folded: Object.fromEntries(sources.map((source, index) => [source, index + 1])) }
          : {}),
        ...(options?.lastStream !== null
          ? { last: { seq: 1, stream: options?.lastStream ?? sources.at(-1) ?? "" } }
          : {}),
        seq: sources.length,
        state: options?.nullState === true ? null : { posts },
        version: sources.length,
      };
    };

    const cases: ReadonlyArray<readonly [string, string, string, Schema.Json]> = [
      ["empty snapshot", POSTS, "snapshot", makePostSnap([], 0, { lastStream: null })],
      ["<=1000 last already at end", POSTS, "snapshot", makePostSnap(postSources(50), 50)],
      [
        "<=1000 last in middle",
        POSTS,
        "snapshot",
        makePostSnap(postSources(50), 50, { lastStream: "Post/post_10", includeFolded: true }),
      ],
      [
        "<=1000 last missing from checkpoints",
        POSTS,
        "snapshot",
        makePostSnap(postSources(50), 50, { lastStream: "Post/post_missing" }),
      ],
      [
        "<=1000 without last or emitted",
        POSTS,
        "snapshot",
        makePostSnap(postSources(50), 20, { includeEmitted: false, lastStream: null }),
      ],
      [
        "exact 1000 boundary",
        POSTS,
        "snapshot",
        makePostSnap(postSources(maxUnlistedSources), 0, { includeFolded: true }),
      ],
      [
        "exact 1000 last moved to end",
        POSTS,
        "snapshot",
        makePostSnap(postSources(maxUnlistedSources), 0, {
          lastStream: "Post/post_0",
          includeFolded: true,
        }),
      ],
      [
        ">1000 all listed, last already at end",
        POSTS,
        "snapshot",
        makePostSnap(postSources(maxUnlistedSources + 250), maxUnlistedSources + 250, {
          includeFolded: true,
        }),
      ],
      [
        ">1000 all listed, last moved to end",
        POSTS,
        "snapshot",
        makePostSnap(postSources(maxUnlistedSources + 250), maxUnlistedSources + 250, {
          lastStream: "Post/post_5",
          includeFolded: true,
        }),
      ],
      [
        ">1000 mixed listed and unlisted with eviction",
        POSTS,
        "snapshot",
        makePostSnap(postSources(maxUnlistedSources + 120), 25, {
          lastStream: "Post/post_30",
          includeFolded: true,
        }),
      ],
      [
        ">1000 null state with eviction",
        POSTS,
        "snapshot",
        makePostSnap(postSources(maxUnlistedSources + 15), 0, {
          nullState: true,
          lastStream: "Post/post_0",
        }),
      ],
      [
        "emitted with subset of keys and different order",
        POSTS,
        "snapshot",
        {
          checkpoints: { "Post/a": 1, "Post/b": 2, "Post/c": 3 },
          emitted: { "Post/c": { sourceSeq: 3 }, "Post/a": { sourceSeq: 1 } },
          last: { seq: 1, stream: "Post/a" },
          state: { posts: {} },
        },
      ],
      [
        "malformed emitted: null",
        POSTS,
        "snapshot",
        {
          checkpoints: { "Post/a": 1 },
          emitted: null,
          state: { posts: {} },
        },
      ],
      [
        "malformed last missing stream",
        POSTS,
        "snapshot",
        {
          checkpoints: { "Post/a": 1 },
          last: { seq: 1 },
          state: { posts: {} },
        },
      ],
      [
        "revs below limit",
        ADS,
        "revs",
        {
          n: 2,
          taken: Object.fromEntries(sourcesOf(10).map((source, index) => [source, index])),
        },
      ],
      [
        "revs at exact limit",
        ADS,
        "revs",
        {
          n: 2,
          taken: Object.fromEntries(
            sourcesOf(maxUnlistedSources).map((source, index) => [source, index]),
          ),
        },
      ],
      [
        "revs above limit",
        ADS,
        "revs",
        {
          n: 2,
          taken: Object.fromEntries(
            sourcesOf(maxUnlistedSources + 25).map((source, index) => [source, index]),
          ),
        },
      ],
    ];

    for (const [label, object, key, input] of cases) {
      const actual = withRecentSources(object, key, input);
      const expected = referenceWithRecentSources(object, key, input);
      expect(actual, label).toEqual(expected);
      expect(JSON.stringify(actual), `${label} byte-for-byte JSON`).toBe(JSON.stringify(expected));
    }

    // Fast path returns the original snapshot reference untouched when nothing is evicted
    // and `last.stream` is already at the end of every per-source map.
    const unchanged = makePostSnap(postSources(maxUnlistedSources + 50), maxUnlistedSources + 50, {
      includeFolded: true,
    });
    expect(withRecentSources(POSTS, "snapshot", unchanged)).toBe(unchanged);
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
