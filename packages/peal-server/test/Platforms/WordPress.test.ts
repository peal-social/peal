import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import {
  wordpressAccount,
  wordpressComAccount,
} from "../../src/Platforms/WordPress/WordPressAccount.ts";
import { wordpressSite } from "../../src/Platforms/WordPress/WordPressSite.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { fakeHttp } from "./fakeServers.ts";
import {
  fakeWordPress,
  fakeWordPressComAuth,
  wordpressPassword,
  wordpressUser,
} from "./siteFakes.ts";
import { contentOf, siteCallOf, siteChangeOf, takenFiles } from "./siteSupport.ts";
import { OnePng } from "./support.ts";

// The WordPress adapters against a fake site: a self-hosted site found
// from its address (a redirect, then the `Link` header), its application
// password checked; WordPress.com's sign-in; then an article's post made
// once with its files (each sent once) and its terms, a lost answer found
// by a search and never made again, a post someone else made never
// adopted, a search finding several, updates and the trash.

const origin = "https://blog.synthetic.test";
const comOrigin = "https://public-api.wordpress.test";

const setUp = Effect.gen(function* () {
  const site = fakeWordPress(origin);
  const com = fakeWordPress(comOrigin, { com: true });
  const http = fakeHttp({ [origin]: site.handler, [comOrigin]: fakeWordPressComAuth(com) });
  const layer = Layer.mergeAll(http.layer, OnePng);
  const account = yield* wordpressAccount.pipe(Effect.provide(layer));
  const adapter = yield* wordpressSite({ comApi: comOrigin }).pipe(Effect.provide(layer));
  const signIn = account.signIn;
  if (signIn._tag !== "Secret")
    return yield* Effect.die("a self-hosted site connects with a password");

  return { site, com, http, layer, adapter, signIn };
});

const connected = Effect.gen(function* () {
  const set = yield* setUp;
  const reached = yield* set.signIn.connect({
    identifier: wordpressUser,
    secret: wordpressPassword,
    server: "blog.synthetic.test",
  });

  const { files, kept } = takenFiles();
  return { ...set, reached, secret: reached.secret as Secret, files, kept };
});

const reasonOf = (failure: { readonly _tag: string }) =>
  "reason" in failure ? failure.reason : failure._tag;

describe("WordPress, self-hosted", () => {
  it.live(
    "finds the site's API from its address and checks the password opens it to publishing",
    () =>
      Effect.gen(function* () {
        const { reached } = yield* connected;
        assert.strictEqual(reached.platformAccountId, `${origin}/wp-json/`);
        assert.strictEqual(reached.handle, "blog.synthetic.test/blog");
        assert.strictEqual(reached.displayName, "A synthetic blog");
        assert.deepStrictEqual(reached.secret.account, {
          id: `${origin}/wp-json/`,
          server: `${origin}/wp-json/`,
        });
        assert.deepStrictEqual([...reached.scopes].sort(), [
          "edit_posts",
          "manage_categories",
          "publish_posts",
          "upload_files",
        ]);
      }),
  );

  it.live(
    "refuses a wrong password, an address that is no WordPress, and a host that is not there",
    () =>
      Effect.gen(function* () {
        const { signIn } = yield* setUp;
        const refused = (secret: string, server: string) =>
          signIn
            .connect({ identifier: wordpressUser, secret, server })
            .pipe(Effect.flip, Effect.map(reasonOf));
        const wrongPassword = yield* refused("synthetic-wrong-password", origin);
        assert.strictEqual(wrongPassword, "credentialsRefused");
        const missingSite = yield* refused(wordpressPassword, `${origin}/nothing-here`);
        assert.strictEqual(missingSite, "notWordPress");
        const unknownHost = yield* refused(wordpressPassword, "https://nowhere.synthetic.test");
        assert.strictEqual(unknownHost, "notWordPress");
        const emptyServer = yield* refused(wordpressPassword, "");
        assert.strictEqual(emptyServer, "invalidServer");
      }),
  );

  it.live("makes the post once, its files sent once, its terms found or made, escaped", () =>
    Effect.gen(function* () {
      const { adapter, secret, files, site } = yield* connected;
      const content = contentOf("Peas & <carrots>");
      const publishCall = yield* siteCallOf("wordpress", secret, files, content, "key-publish");
      const live = yield* adapter.publish(publishCall);
      assert.strictEqual(live._tag, "Live");
      const [post] = site.posts();
      assert.strictEqual(post?.title, "Peas &amp; &lt;carrots&gt;");
      assert.strictEqual(post?.status, "publish");
      assert.include(post?.content ?? "", `${origin}/wp-content/uploads/`);
      assert.strictEqual(site.media().length, 1);
      assert.strictEqual(post?.featured, site.media()[0]?.id);
      assert.strictEqual(site.terms().categories.length, 2);
      // A second article showing the same file sends it no more.
      const againCall = yield* siteCallOf(
        "wordpress",
        secret,
        files,
        contentOf("Another"),
        "key-again",
      );
      yield* adapter.publish(againCall);
      assert.strictEqual(site.media().length, 1);
      assert.strictEqual(site.terms().categories.length, 2);
    }),
  );

  it.live("a post the site publishes itself is sent with its time", () =>
    Effect.gen(function* () {
      const { adapter, secret, files, site } = yield* connected;
      const now = yield* DateTime.now;
      const at = DateTime.add(now, { days: 2 });
      const call = yield* siteCallOf(
        "wordpress",
        secret,
        files,
        contentOf("Later", { siteStatus: "future" }),
        "key-future",
      );
      yield* adapter.publish({ ...call, scheduledAt: at });
      assert.strictEqual(site.posts()[0]?.status, "future");
      assert.strictEqual(site.posts()[0]?.dateGmt, DateTime.formatIso(at).slice(0, 19));
    }),
  );

  it.live(
    "an answer lost after the post was made is found by a search, and the post is never made again",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, files, site, http } = yield* connected;
        const call = yield* siteCallOf(
          "wordpress",
          secret,
          files,
          contentOf("A lost answer"),
          "key-lost",
        );
        yield* http.next(
          origin,
          (request) => request.method === "POST" && request.path === "/wp-json/wp/v2/posts",
          "loseAnswer",
        );
        const live = yield* adapter.publish(call);
        assert.deepStrictEqual(live, {
          _tag: "Live",
          platformPostId: String(site.posts()[0]?.id),
          permalink: `${origin}/?p=${site.posts()[0]?.id}`,
          found: true,
        });
        assert.strictEqual((yield* adapter.resume(call))._tag, "Live");
        assert.strictEqual(site.posts().length, 1);
      }),
  );

  it.live(
    "a post someone else made at the site is never adopted; several of the call's are unknown",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, files, site } = yield* connected;
        site.plant("Common title", 99);
        const call = yield* siteCallOf(
          "wordpress",
          secret,
          files,
          contentOf("Common title"),
          "key-common",
        );
        const initialFind = yield* adapter.find(call);
        assert.deepStrictEqual(initialFind, { _tag: "Absent" });
        const resumed = yield* adapter.resume(call);
        assert.deepStrictEqual(resumed, {
          _tag: "Unknown",
          reason: "interrupted",
        });
        site.plant("Common title", 7);
        site.plant("Common title", 7);
        const ambiguousFind = yield* adapter.find(call);
        assert.deepStrictEqual(ambiguousFind, {
          _tag: "Unknown",
          reason: "severalOnSite",
        });
        assert.strictEqual(
          site.posts().filter((post) => post.author === 99)[0]?.title,
          "Common title",
        );
      }),
  );

  it.live("a cover the site lost is sent once more over the post just made", () =>
    Effect.gen(function* () {
      const { adapter, secret, files, site } = yield* connected;
      site.dropCover();
      const coverCall = yield* siteCallOf(
        "wordpress",
        secret,
        files,
        contentOf("A lost cover"),
        "key-cover",
      );
      yield* adapter.publish(coverCall);
      assert.strictEqual(site.posts().length, 1);
      assert.strictEqual(site.media().length, 2);
      assert.strictEqual(site.posts()[0]?.featured, site.media()[1]?.id);
    }),
  );

  it.live(
    "an update sends the article over its post; unpublishing moves it to the trash, twice safely; a refused password is the token's",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, files, site } = yield* connected;
        const changeCall = yield* siteCallOf(
          "wordpress",
          secret,
          files,
          contentOf("Before"),
          "key-change",
        );
        const live = yield* adapter.publish(changeCall);
        const id = live._tag === "Live" ? live.platformPostId : "";
        yield* adapter.update(siteChangeOf("wordpress", secret, files, id, contentOf("After")));
        assert.strictEqual(site.posts()[0]?.title, "After");
        yield* adapter.unpublish(siteChangeOf("wordpress", secret, files, id, null));
        yield* adapter.unpublish(siteChangeOf("wordpress", secret, files, id, null));
        assert.isTrue(site.posts()[0]?.trashed);
        const refused = yield* adapter
          .update(
            siteChangeOf(
              "wordpress",
              { ...secret, accessToken: `${wordpressUser}:synthetic-revoked` },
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

describe("WordPress.com", () => {
  it.live("signs in on WordPress.com's page, then makes the post under the site's routes", () =>
    Effect.gen(function* () {
      const { layer, adapter, com } = yield* setUp;
      const account = yield* wordpressComAccount({
        client: { clientId: "synthetic-client", clientSecret: Redacted.make("synthetic-secret") },
        api: comOrigin,
      }).pipe(Effect.provide(layer));
      if (account.signIn._tag !== "Redirect")
        return yield* Effect.die("WordPress.com signs in on its page");
      const started = yield* account.signIn.start({
        state: "synthetic-state",
        redirectUri: "https://app.peal.test/connect/wordpress-com/callback",
        server: null,
      });
      assert.include(started.url, `${comOrigin}/oauth2/authorize?`);
      const [reached] = yield* account.signIn.complete({
        code: "synthetic-code",
        redirectUri: "https://app.peal.test/connect/wordpress-com/callback",
        kept: "",
        server: null,
      });
      assert.strictEqual(reached?.platformAccountId, "4242");
      assert.strictEqual(reached?.handle, "synthetic.wordpress.test");
      const { files } = takenFiles();
      const comCall = yield* siteCallOf(
        "wordpressCom",
        reached?.secret as Secret,
        files,
        contentOf("On WordPress.com"),
        "key-com",
      );
      const live = yield* adapter.publish(comCall);
      assert.strictEqual(live._tag, "Live");
      assert.strictEqual(com.posts()[0]?.title, "On WordPress.com");
      assert.isTrue(com.requests().some((request) => request.path === "/wp/v2/sites/4242/posts"));
      const denied = yield* account.signIn
        .complete({
          code: "not-a-code",
          redirectUri: "https://app.peal.test/connect/wordpress-com/callback",
          kept: "",
          server: null,
        })
        .pipe(Effect.flip);
      assert.strictEqual(reasonOf(denied), "denied");
    }),
  );
});
