import { assert, describe, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { hashnodeAccount, hashnodeSite } from "../../src/Platforms/Hashnode/Hashnode.ts";
import type { Secret } from "../../src/SocialAccounts/TokenVault.ts";
import { fakeHttp } from "./fakeServers.ts";
import { fakeHashnode, hashnodeToken } from "./siteFakes.ts";
import { contentOf, siteCallOf, siteChangeOf, takenFiles } from "./siteSupport.ts";
import { OnePng } from "./support.ts";

// The Hashnode adapters against a fake of its GraphQL API: the token and
// the publication checked, an image uploaded to the address Hashnode gives
// then confirmed (once), a post or a draft made once, a lost answer found
// by its title and Markdown and never made again, the Pro plan's refusal,
// the cache's wait before a search, updates and removal.

const api = "https://gql.hashnode.test";
const cdn = "https://cdn.hashnode.test";

const setUp = (cacheLife = Duration.zero) =>
  Effect.gen(function* () {
    const hashnode = fakeHashnode(cdn);
    const http = fakeHttp({ [api]: hashnode.api, [cdn]: hashnode.cdnHost });
    const layer = Layer.mergeAll(http.layer, OnePng);
    const account = yield* hashnodeAccount({ api: `${api}/` }).pipe(Effect.provide(layer));
    const adapter = yield* hashnodeSite({ api: `${api}/`, readCacheLife: cacheLife }).pipe(
      Effect.provide(layer),
    );
    if (account.signIn._tag !== "Secret")
      return yield* Effect.die("Hashnode connects with a token");
    const reached = yield* account.signIn.connect({ identifier: "", secret: hashnodeToken });

    const { files } = takenFiles();
    return {
      hashnode,
      http,
      adapter,
      signIn: account.signIn,
      reached,
      secret: reached.secret as Secret,
      files,
    };
  });

const reasonOf = (failure: { readonly _tag: string }) =>
  "reason" in failure ? failure.reason : failure._tag;

describe("Hashnode", () => {
  it.live(
    "connects the member's only publication, or the one named; refuses a token Hashnode refuses and a publication without the plan",
    () =>
      Effect.gen(function* () {
        const { reached, signIn, hashnode } = yield* setUp();
        assert.strictEqual(reached.platformAccountId, "pub-synthetic");
        assert.strictEqual(reached.handle, "synthetic.hashnode.test");
        const named = yield* signIn.connect({
          identifier: "https://synthetic.hashnode.test",
          secret: hashnodeToken,
        });
        assert.strictEqual(named.platformAccountId, "pub-synthetic");
        const wrongCredentialsFailure = yield* signIn
          .connect({ identifier: "", secret: "synthetic-wrong" })
          .pipe(Effect.flip);
        assert.strictEqual(reasonOf(wrongCredentialsFailure), "credentialsRefused");
        hashnode.withoutPlan();
        const missingPlanFailure = yield* signIn
          .connect({ identifier: "", secret: hashnodeToken })
          .pipe(Effect.flip);
        assert.strictEqual(reasonOf(missingPlanFailure), "planRequired");
      }),
  );

  it.live("makes the post once, its image uploaded and confirmed once, its cover the post's", () =>
    Effect.gen(function* () {
      const { adapter, secret, files, hashnode } = yield* setUp();
      const publishCall = yield* siteCallOf(
        "hashnode",
        secret,
        files,
        contentOf("Hello Hashnode"),
        "key-publish",
      );
      const live = yield* adapter.publish(publishCall);
      assert.isTrue(live._tag === "Live" && !live.found);
      assert.strictEqual(hashnode.uploads().length, 1);
      assert.strictEqual(hashnode.posts()[0]?.cover, `${cdn}/img/${hashnode.uploads()[0]}`);
      assert.include(hashnode.posts()[0]?.markdown ?? "", `${cdn}/img/`);
      const draftCall = yield* siteCallOf(
        "hashnode",
        secret,
        files,
        contentOf("A draft", { siteStatus: "draft" }),
        "key-draft",
      );
      yield* adapter.publish(draftCall);
      assert.isTrue(hashnode.posts()[1]?.draft);
      assert.strictEqual(hashnode.uploads().length, 1);
    }),
  );

  it.live(
    "an answer lost is found by title and Markdown, never made again; a search waits out Hashnode's cache",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, files, hashnode, http } = yield* setUp();
        const call = yield* siteCallOf(
          "hashnode",
          secret,
          files,
          contentOf("Lost on Hashnode"),
          "key-lost",
        );
        yield* http.next(
          api,
          (request) =>
            (request.json as { readonly operationName?: string }).operationName ===
            "PealPublishPost",
          "loseAnswer",
        );
        const found = yield* adapter.publish(call);
        assert.isTrue(found._tag === "Live" && found.found);
        assert.strictEqual(hashnode.posts().length, 1);
        const cached = yield* setUp(Duration.minutes(1));
        const findCall = yield* siteCallOf(
          "hashnode",
          cached.secret,
          cached.files,
          contentOf("Too soon"),
          "key-soon",
        );
        const waiting = yield* cached.adapter.find(findCall).pipe(Effect.flip);
        assert.strictEqual(
          waiting._tag === "PlatformUnavailable" ? waiting.code : waiting._tag,
          "readCache",
        );
      }),
  );

  it.live(
    "a publication without the plan is refused as the plan's; a refused token is the token's",
    () =>
      Effect.gen(function* () {
        const { adapter, secret, files, hashnode } = yield* setUp();
        const revokedCall = yield* siteCallOf(
          "hashnode",
          { ...secret, accessToken: "synthetic-revoked" },
          files,
          contentOf("No"),
          "key-t",
        );
        const expired = yield* adapter.publish(revokedCall).pipe(Effect.flip);
        assert.strictEqual(expired._tag, "TokenExpired");
        hashnode.withoutPlan();
        const noPlanCall = yield* siteCallOf(
          "hashnode",
          secret,
          files,
          contentOf("No plan", { coverId: null, body: { type: "doc", content: [] } }),
          "key-plan",
        );
        const refused = yield* adapter.publish(noPlanCall).pipe(Effect.flip);
        assert.strictEqual(
          refused._tag === "BadRequest" ? refused.code : refused._tag,
          "sitePlanRequired",
        );
      }),
  );

  it.live("updates and removes a post and a draft; one gone already is done", () =>
    Effect.gen(function* () {
      const { adapter, secret, files, hashnode } = yield* setUp();
      const postCall = yield* siteCallOf(
        "hashnode",
        secret,
        files,
        contentOf("Before"),
        "key-post",
      );
      const post = yield* adapter.publish(postCall);
      const draftCall = yield* siteCallOf(
        "hashnode",
        secret,
        files,
        contentOf("Draft before", { siteStatus: "draft" }),
        "key-d",
      );
      const draft = yield* adapter.publish(draftCall);
      const postId = post._tag === "Live" ? post.platformPostId : "";
      const draftId = draft._tag === "Live" ? draft.platformPostId : "";
      assert.isTrue(draftId.startsWith("draft:"));
      yield* adapter.update(siteChangeOf("hashnode", secret, files, postId, contentOf("After")));
      yield* adapter.update(
        siteChangeOf("hashnode", secret, files, draftId, contentOf("Draft after")),
      );
      assert.deepStrictEqual(
        hashnode.posts().map((each) => each.title),
        ["After", "Draft after"],
      );
      yield* adapter.unpublish(siteChangeOf("hashnode", secret, files, postId, null));
      yield* adapter.unpublish(siteChangeOf("hashnode", secret, files, postId, null));
      yield* adapter.unpublish(siteChangeOf("hashnode", secret, files, draftId, null));
      assert.isTrue(hashnode.posts().every((each) => each.removed));
    }),
  );
});
