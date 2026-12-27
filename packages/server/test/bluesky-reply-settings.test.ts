import { describe, expect, it } from "@effect/vitest";
import type { BlueskyOptions } from "@peal/shared/TargetOptions";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import * as Schema from "effect/Schema";
import { jsonReply, publishRecorded } from "./adapter-requests.ts";

const Writes = Schema.Array(
  Schema.Struct({
    collection: Schema.String,
    rkey: Schema.String,
    value: Schema.Record(Schema.String, Schema.Json),
  }),
);

const publish = (
  options: Omit<BlueskyOptions, "platform">,
  threadParts: readonly string[] = [],
  {
    lookupStatus = 200,
    text = "Synthetic post",
  }: {
    readonly lookupStatus?: number;
    readonly text?: string;
  } = {},
) =>
  publishRecorded(
    { targetOptions: { ...options, platform: "bluesky" }, text, threadParts },
    ({ fields, url }) => {
      if (url.pathname.endsWith("resolveHandle")) {
        return lookupStatus === 200
          ? jsonReply({ did: `did:plc:${String(url.searchParams.get("handle")).split(".")[0]}` })
          : jsonReply({ error: "InvalidRequest", message: "Unable to resolve" }, lookupStatus);
      }
      if (url.pathname.endsWith("applyWrites")) {
        const writes = Schema.decodeUnknownSync(Writes)(fields["writes"]);

        return jsonReply({
          results: writes.map(({ collection, rkey }) => ({
            $type: "com.atproto.repo.applyWrites#createResult",
            cid: "bafycid",
            uri: `at://acct_1/${collection}/${rkey}`,
          })),
        });
      }

      return jsonReply({ cid: "bafycid", uri: "at://acct_1/app.bsky.feed.post/plain" });
    },
  ).pipe(
    Effect.map(({ result, sent }) => ({
      calls: sent.map(({ url }) => url.pathname.split(".").at(-1)),
      result,
      writes: pipe(
        sent,
        Array.map(({ fields }) => fields["writes"]),
        Array.filter((writes) => writes !== undefined),
        Array.map((writes) => Schema.decodeUnknownSync(Writes)(writes)),
      ),
    })),
  );

const gate = "app.bsky.feed.threadgate";

describe("Bluesky reply and quote settings", () => {
  it.effect("go out in the same write as the post they are about", () =>
    Effect.gen(function* () {
      const { calls, result, writes } = yield* publish({ disableQuotes: true, replies: "nobody" });
      const [post, replies, quotes] = writes[0] ?? [];
      const uri = `at://acct_1/app.bsky.feed.post/${String(post?.rkey)}`;

      expect(calls).toEqual(["applyWrites"]);
      expect(post?.rkey).toMatch(/^[234567a-z]{13}$/u);
      expect(post?.value).toMatchObject({ $type: "app.bsky.feed.post", text: "Synthetic post" });
      expect(replies).toMatchObject({
        collection: gate,
        rkey: post?.rkey,
        value: { $type: gate, allow: [], post: uri },
      });
      expect(quotes).toMatchObject({
        collection: "app.bsky.feed.postgate",
        rkey: post?.rkey,
        value: { embeddingRules: [{ $type: "app.bsky.feed.postgate#disableRule" }], post: uri },
      });
      expect(result).toMatchObject({ success: { externalPostId: uri, warnings: [] } });
    }),
  );

  it.effect("names each group that may reply", () =>
    Effect.gen(function* () {
      for (const [option, rule] of [
        ["replyFollowers", "followerRule"],
        ["replyFollowing", "followingRule"],
        ["replyMentioned", "mentionRule"],
      ] as const) {
        const { writes } = yield* publish({ [option]: true, replies: "limited" }, [], {
          text: "With @ada.example.com",
        });
        expect(writes[0]).toHaveLength(2);
        expect(writes[0]?.[1]?.value["allow"]).toEqual([{ $type: `${gate}#${rule}` }]);
      }
    }),
  );

  it.effect("limit replies on the first post of a thread, and quotes on every one", () =>
    Effect.gen(function* () {
      const both = yield* publish({ disableQuotes: true, replies: "nobody" }, ["Second post"]);
      expect(both.writes.map((write) => write.map(({ collection }) => collection))).toEqual([
        ["app.bsky.feed.post", gate, "app.bsky.feed.postgate"],
        ["app.bsky.feed.post", "app.bsky.feed.postgate"],
      ]);

      const replies = yield* publish({ replies: "nobody" }, ["Second post"]);
      expect(replies.calls).toEqual(["applyWrites", "createRecord"]);
    }),
  );

  it.effect("write nothing extra when everyone may reply and quote", () =>
    Effect.gen(function* () {
      const { calls } = yield* publish({ disableQuotes: false, replies: "everyone" });
      expect(calls).toEqual(["createRecord"]);
      expect((yield* publish({})).calls).toEqual(["createRecord"]);
    }),
  );

  it.effect("are refused before posting when nobody is named for limited replies", () =>
    Effect.gen(function* () {
      const { calls, result } = yield* publish({ replies: "limited" });
      expect(result).toMatchObject({ failure: { kind: "content_rejected" } });
      expect(calls).toEqual([]);
    }),
  );

  it.effect("links the people a post mentions, which is how Bluesky knows who they are", () =>
    Effect.gen(function* () {
      const { writes } = yield* publish({ replies: "limited", replyMentioned: true }, [], {
        text: "With @Ada.example.com",
      });
      expect(writes[0]?.[0]?.value["facets"]).toEqual([
        {
          features: [{ $type: "app.bsky.richtext.facet#mention", did: "did:plc:ada" }],
          index: { byteEnd: 21, byteStart: 5 },
        },
      ]);
    }),
  );

  it.effect("wait for the lookup when only the people mentioned may reply", () =>
    Effect.gen(function* () {
      const text = "With @ada.example.com";
      const limited = { replies: "limited", replyMentioned: true } as const;

      const down = yield* publish(limited, [], { lookupStatus: 503, text });
      expect(down.result).toMatchObject({ failure: { kind: "pre_publish_error" } });
      const unknown = yield* publish(limited, [], { lookupStatus: 400, text });
      expect(unknown.result).toMatchObject({ failure: { kind: "content_rejected" } });
      expect([...down.writes, ...unknown.writes]).toEqual([]);

      const open = yield* publish({}, [], { lookupStatus: 503, text });
      expect(open.result).toMatchObject({ success: { warnings: [] } });
    }),
  );
});
