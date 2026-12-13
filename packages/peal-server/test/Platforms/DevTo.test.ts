import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { devtoAccount, devtoSite } from "../../src/Platforms/DevTo/DevTo.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { fakeHttp } from "./fakeServers.ts";
import { devtoKey, fakeDevTo } from "./siteFakes.ts";
import { contentOf, siteCallOf, siteChangeOf, takenFiles } from "./siteSupport.ts";
import { OnePng } from "./support.ts";

// The DEV adapters against a fake of Forem's API v1: the key checked on
// the member's account, an article made once with its image (sent once)
// in Forem's Markdown, a lost answer found by its body and never made
// again, an article of the same title with another body never adopted,
// a draft and a time DEV publishes at, updates, and unpublishing as a
// draft. Writes go one at a time.

const origin = "https://dev.synthetic.test";

const setUp = Effect.gen(function* () {
  const dev = fakeDevTo();
  const http = fakeHttp({ [origin]: dev.handler });
  const layer = Layer.mergeAll(http.layer, OnePng);
  const account = yield* devtoAccount({ api: origin }).pipe(Effect.provide(layer));
  const adapter = yield* devtoSite({ api: origin, writeSpacing: Duration.zero }).pipe(
    Effect.provide(layer),
  );
  if (account.signIn._tag !== "Secret") return yield* Effect.die("DEV connects with a key");
  const reached = yield* account.signIn.connect({ identifier: "", secret: devtoKey });

  const { files } = takenFiles();
  return {
    dev,
    http,
    adapter,
    signIn: account.signIn,
    reached,
    secret: reached.secret as Secret,
    files,
  };
});

describe("DEV", () => {
  it.live("connects the member a key opens; refuses a key DEV refuses", () =>
    Effect.gen(function* () {
      const { reached, signIn } = yield* setUp;
      assert.strictEqual(reached.platformAccountId, "31");
      assert.strictEqual(reached.handle, "dev.to/synthetic");
      const refused = yield* signIn
        .connect({ identifier: "", secret: "synthetic-wrong-key" })
        .pipe(Effect.flip);
      assert.strictEqual("reason" in refused ? refused.reason : refused._tag, "credentialsRefused");
    }),
  );

  it.live(
    "makes the article once in Forem's Markdown, its image sent once and its cover the main image",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, files, dev } = yield* setUp;
        const firstCall = yield* siteCallOf(
          "devto",
          secret,
          files,
          contentOf("Hello DEV"),
          "key-publish",
        );
        const live = yield* adapter.publish(firstCall);
        assert.deepStrictEqual(live, {
          _tag: "Live",
          platformPostId: String(dev.articles()[0]?.id),
          permalink: `https://dev.to/synthetic/${dev.articles()[0]?.id}`,
          found: false,
        });
        assert.strictEqual(dev.images().length, 1);
        assert.strictEqual(dev.articles()[0]?.mainImage, "https://media.dev.test/1.png");
        assert.include(dev.articles()[0]?.body ?? "", "https://media.dev.test/1.png");
        assert.isTrue(dev.articles()[0]?.published);
        const secondCall = yield* siteCallOf(
          "devto",
          secret,
          files,
          contentOf("Hello again"),
          "key-again",
        );
        yield* adapter.publish(secondCall);
        assert.strictEqual(dev.images().length, 1);
      }),
  );

  it.live("a draft stays a draft; a future time goes as DEV's own", () =>
    Effect.gen(function* () {
      const { adapter, secret, files, dev } = yield* setUp;
      const draftCall = yield* siteCallOf(
        "devto",
        secret,
        files,
        contentOf("A draft", { siteStatus: "draft" }),
        "key-draft",
      );
      yield* adapter.publish(draftCall);
      assert.isFalse(dev.articles()[0]?.published);
      const now = yield* DateTime.now;
      const at = DateTime.add(now, { days: 1 });
      const call = yield* siteCallOf(
        "devto",
        secret,
        files,
        contentOf("Later", { siteStatus: "future" }),
        "key-later",
      );
      yield* adapter.publish({ ...call, scheduledAt: at });
      assert.strictEqual(dev.articles()[1]?.publishedAt, DateTime.formatIso(at));
    }),
  );

  it.live(
    "an answer lost is found by the article's body, never made again; one of the title with another body is unknown",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, files, dev, http } = yield* setUp;
        const call = yield* siteCallOf(
          "devto",
          secret,
          files,
          contentOf("Lost on DEV"),
          "key-lost",
        );
        yield* http.next(
          origin,
          (request) => request.method === "POST" && request.path === "/api/articles",
          "loseAnswer",
        );
        const found = yield* adapter.publish(call);
        assert.isTrue(found._tag === "Live" && found.found);
        assert.strictEqual(dev.articles().length, 1);
        dev.plant("Same title!", "Someone else's words.");
        const other = yield* siteCallOf(
          "devto",
          secret,
          files,
          contentOf("Same title"),
          "key-other",
        );
        const foundOther = yield* adapter.find(other);
        assert.deepStrictEqual(foundOther, {
          _tag: "Unknown",
          reason: "severalOnSite",
        });
        const resumedOther = yield* adapter.resume(other);
        assert.deepStrictEqual(resumedOther, {
          _tag: "Unknown",
          reason: "severalOnSite",
        });
        const missingCall = yield* siteCallOf(
          "devto",
          secret,
          files,
          contentOf("Nothing like it"),
          "key-none",
        );
        const missing = yield* adapter.find(missingCall);
        assert.deepStrictEqual(missing, { _tag: "Absent" });
      }),
  );

  it.live(
    "an update sends the article over its post; unpublishing makes it a draft; a refused key is the token's",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, files, dev } = yield* setUp;
        const publishCall = yield* siteCallOf(
          "devto",
          secret,
          files,
          contentOf("Before"),
          "key-change",
        );
        const live = yield* adapter.publish(publishCall);
        const id = live._tag === "Live" ? live.platformPostId : "";
        yield* adapter.update(siteChangeOf("devto", secret, files, id, contentOf("After")));
        assert.strictEqual(dev.articles()[0]?.title, "After");
        yield* adapter.unpublish(siteChangeOf("devto", secret, files, id, null));
        assert.isFalse(dev.articles()[0]?.published);
        yield* adapter.unpublish(siteChangeOf("devto", secret, files, "999999", null));
        const refused = yield* adapter
          .update(
            siteChangeOf(
              "devto",
              { ...secret, accessToken: "synthetic-revoked" },
              files,
              id,
              contentOf("Again"),
            ),
          )
          .pipe(Effect.flip);
        assert.strictEqual(refused._tag, "TokenExpired");
      }),
  );
});
