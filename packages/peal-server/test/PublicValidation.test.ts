import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { PublicHttp } from "../src/Outbound/PublicHttp.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, origin, secretOf, signUp, slugOf } from "./accounts.ts";
import { ports } from "./support.ts";

/** A valid 1×1 PNG. */
const png = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

const served = (publicHttp?: typeof PublicHttp.Service) => {
  const outside =
    publicHttp === undefined
      ? outsideInMemory()
      : Layer.merge(outsideInMemory(), Layer.succeed(PublicHttp, publicHttp));
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outside,
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          STRIPE_SECRET_KEY: "sk_test_synthetic_public_validation",
          PEAL_TEST_ROUTES: "on",
          AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
          INDEX_DATABASE_URL: "postgres://unused",
        }),
      ),
    ),
  );
};

interface Answer {
  readonly status: number;
  readonly body: any;
}

const call = <T = undefined>(
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE",
  path: string,
  headers: Record<string, string>,
  body?: T,
) =>
  Effect.gen(function* () {
    const base = HttpClientRequest.make(method)(path).pipe(HttpClientRequest.setHeaders(headers));
    const request = body === undefined ? base : HttpClientRequest.bodyJsonUnsafe(base, body);
    const response = yield* HttpClient.execute(request);
    const text = yield* response.text;

    return {
      status: response.status,
      body: text === "" ? undefined : JSON.parse(text),
    } satisfies Answer;
  }).pipe(Effect.orDie);

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 300 }),
    Effect.filterOrFail(done, () => new Error("never came to pass")),
    Effect.orDie,
  );

const allPermissions = [
  "social-accounts:read",
  "social-accounts:connect",
  "media:read",
  "media:upload",
  "post:read",
  "post:create",
  "post:schedule",
  "post:update",
  "post:delete",
];

const opened = (name: string, permissions: ReadonlyArray<string> = allPermissions) =>
  Effect.gen(function* () {
    const owner = yield* signUp(name);
    const workspaceId = WorkspaceId.make(`ws-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic workspace", slug: slugOf(`val-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const key = yield* secretOf(owner, workspaceId, [...permissions]);

    return { owner, workspaceId, key: { authorization: `Bearer ${key}` } };
  });

const connected = (
  name: string,
  workspaceId: string,
  key: Record<string, string>,
  platform = "mastodon",
) =>
  Effect.gen(function* () {
    const answer = yield* call(
      "POST",
      "/test/connect",
      { ...key, "peal-workspace": workspaceId, origin },
      {
        workspaceId,
        platform,
        platformAccountId: `fake-${name}`,
        handle: `@${name}@fake.invalid`,
      },
    );
    assert.strictEqual(answer.status, 200);
    const id: string = answer.body.socialAccountId;
    yield* until(
      call("GET", `/api/v1/social-accounts/${id}`, key),
      (read) => read.body?.status === "active",
    );

    return id;
  });

describe("pre-flight validation, copy and defaults", () => {
  it.live(
    "validates a post without creating it, returning per-target violations",
    () =>
      Effect.gen(function* () {
        const { workspaceId, key } = yield* opened("validate-post");
        const blueskyId = yield* connected("bskyacct", workspaceId, key, "bluesky");

        // Valid scheduled post
        const ok = yield* call("POST", "/api/v1/validate/post", key, {
          content: { parts: [{ text: "Short update for Bluesky" }] },
          targets: [{ socialAccountId: blueskyId }],
          schedule: { type: "now" },
        });
        assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
        assert.strictEqual(ok.body.valid, true);
        assert.deepStrictEqual(ok.body.violations, []);
        assert.strictEqual(ok.body.perTarget.length, 1);
        assert.strictEqual(ok.body.perTarget[0].valid, true);

        // Too long for Bluesky (300 graphemes) + unknown social account
        const tooLong = yield* call("POST", "/api/v1/validate/post", key, {
          content: { parts: [{ text: "a".repeat(350) }] },
          targets: [{ socialAccountId: blueskyId }, { socialAccountId: "unknown-acct" }],
          schedule: { type: "now" },
        });
        assert.strictEqual(tooLong.status, 200);
        assert.strictEqual(tooLong.body.valid, false);
        assert.deepStrictEqual(tooLong.body.unknownSocialAccounts, ["unknown-acct"]);
        const bskyTarget = tooLong.body.perTarget.find(
          (entry: { socialAccountId: string }) => entry.socialAccountId === blueskyId,
        );
        const unknownTarget = tooLong.body.perTarget.find(
          (entry: { socialAccountId: string }) => entry.socialAccountId === "unknown-acct",
        );
        assert.strictEqual(bskyTarget.valid, false);
        assert.strictEqual(bskyTarget.violations[0]._tag, "textTooLong");
        assert.strictEqual(unknownTarget.valid, false);

        // Confirm nothing was created
        const list = yield* call("GET", "/api/v1/posts", key);
        assert.strictEqual(list.status, 200);
        assert.deepStrictEqual(list.body.items, []);
      }).pipe(Effect.provide(served())),
    60_000,
  );

  it.live("measures post length per platform using Rules/PostText", () =>
    Effect.gen(function* () {
      const { key } = yield* opened("validate-length", ["post:read"]);
      const text = "Hello https://example.com/very/long/path/that/x/counts/as/23 #launch @peal";
      const res = yield* call("POST", "/api/v1/validate/post-length", key, {
        text,
        platforms: ["x", "bluesky", "slack", "youtube"],
      });
      assert.strictEqual(res.status, 200, JSON.stringify(res.body));
      assert.strictEqual(res.body.hashtags, 1);
      assert.strictEqual(res.body.mentions, 1);
      assert.strictEqual(res.body.links, 1);

      const x = res.body.platforms.find((p: { platform: string }) => p.platform === "x");
      assert.strictEqual(x.valid, true);
      assert.strictEqual(x.limits[0].unit, "weighted");
      // "Hello " (6) + link (23) + " #launch @peal" (14) = 43
      assert.strictEqual(x.limits[0].length, 43);
      assert.strictEqual(x.limits[0].maximum, 280);
      assert.strictEqual(x.limits[0].remaining, 237);

      // Forbidden characters on YouTube (< and >)
      const yt = yield* call("POST", "/api/v1/validate/post-length", key, {
        text: "Watch <this>",
        platforms: ["youtube"],
      });
      assert.strictEqual(yt.status, 200);
      assert.strictEqual(yt.body.platforms[0].valid, false);
      assert.deepStrictEqual(yt.body.platforms[0].forbiddenCharacters, ["<", ">"]);
    }).pipe(Effect.provide(served())),
  );

  it.live("validates media via inline metadata and public URL without storing", () => {
    const fakeHttp: typeof PublicHttp.Service = {
      send: () =>
        Effect.succeed({
          status: 200,
          headers: { "content-type": "image/png" },
          body: png,
          overflowed: false,
        }),
    };
    return Effect.gen(function* () {
      const { key } = yield* opened("validate-media", ["post:read"]);

      const inline = yield* call("POST", "/api/v1/validate/media", key, {
        contentType: "application/pdf",
        byteSize: 250_000,
        platforms: ["x", "linkedin"],
      });
      assert.strictEqual(inline.status, 200, JSON.stringify(inline.body));
      assert.strictEqual(inline.body.valid, false);
      assert.strictEqual(inline.body.media.kind, "document");
      assert.strictEqual(
        inline.body.platforms.find((p: { platform: string }) => p.platform === "x").valid,
        false,
      );
      assert.strictEqual(
        inline.body.platforms.find((p: { platform: string }) => p.platform === "linkedin").valid,
        true,
      );

      const byUrl = yield* call("POST", "/api/v1/validate/media", key, {
        url: "https://cdn.example.com/pixel.png",
        platforms: ["x", "bluesky"],
      });
      assert.strictEqual(byUrl.status, 200, JSON.stringify(byUrl.body));
      assert.strictEqual(byUrl.body.valid, true);
      assert.strictEqual(byUrl.body.media.contentType, "image/png");
      assert.strictEqual(byUrl.body.media.byteSize, png.byteLength);

      const missingSource = yield* call("POST", "/api/v1/validate/media", key, {
        platforms: ["x"],
      });
      assert.strictEqual(missingSource.status, 400);
    }).pipe(Effect.provide(served(fakeHttp)));
  });

  it.live("copies a post idempotently and manages social account defaults", () =>
    Effect.gen(function* () {
      const { owner, workspaceId, key } = yield* opened("copy-defaults");
      const mastoId = yield* connected("masto2", workspaceId, key, "mastodon");

      // Create a post with platform options, then copy it twice under the same idempotency key
      const created = yield* call("POST", "/api/v1/posts", key, {
        content: { parts: [{ text: "Original post" }] },
        targets: [
          {
            socialAccountId: mastoId,
            options: { platform: "mastodon", visibility: "unlisted" },
          },
        ],
      });
      assert.strictEqual(created.status, 200);

      const copy1 = yield* call("POST", `/api/v1/posts/${created.body.id}/copy`, {
        ...key,
        "idempotency-key": "synthetic-copy-1",
      });
      assert.strictEqual(copy1.status, 200, JSON.stringify(copy1.body));
      assert.notStrictEqual(copy1.body.id, created.body.id);
      assert.strictEqual(copy1.body.status, "draft");
      assert.strictEqual(copy1.body.content.parts[0].text, "Original post");
      assert.deepStrictEqual(copy1.body.targets[0].options, {
        platform: "mastodon",
        visibility: "unlisted",
      });

      const copy2 = yield* call("POST", `/api/v1/posts/${created.body.id}/copy`, {
        ...key,
        "idempotency-key": "synthetic-copy-1",
      });
      assert.strictEqual(copy2.status, 200);
      assert.strictEqual(copy2.body.id, copy1.body.id);

      // Defaults: initially null
      const before = yield* call("GET", `/api/v1/social-accounts/${mastoId}/defaults`, key);
      assert.strictEqual(before.status, 200, JSON.stringify(before.body));
      assert.deepStrictEqual(before.body, { socialAccountId: mastoId, options: null });

      // Platform mismatch rejected
      const wrongPlatform = yield* call("PUT", `/api/v1/social-accounts/${mastoId}/defaults`, key, {
        options: { platform: "x", replySetting: "mentionedUsers" },
      });
      assert.strictEqual(wrongPlatform.status, 422);
      assert.strictEqual(wrongPlatform.body._tag, "ContentRejected");

      // Save Mastodon defaults
      const saved = yield* call("PUT", `/api/v1/social-accounts/${mastoId}/defaults`, key, {
        options: { platform: "mastodon", visibility: "unlisted", language: "en" },
      });
      assert.strictEqual(saved.status, 200, JSON.stringify(saved.body));
      assert.deepStrictEqual(saved.body, {
        socialAccountId: mastoId,
        options: { platform: "mastodon", visibility: "unlisted", language: "en" },
      });

      // Read back
      const after = yield* call("GET", `/api/v1/social-accounts/${mastoId}/defaults`, key);
      assert.strictEqual(after.status, 200);
      assert.deepStrictEqual(after.body, saved.body);

      // Permission check: key without post:read cannot read defaults even when null
      const noPerm = yield* secretOf(owner, workspaceId, ["billing:read"]);
      const forbidden = yield* call("GET", `/api/v1/social-accounts/${mastoId}/defaults`, {
        authorization: `Bearer ${noPerm}`,
      });
      assert.strictEqual(forbidden.status, 403);

      // Clear defaults (twice — idempotent)
      const cleared = yield* call("DELETE", `/api/v1/social-accounts/${mastoId}/defaults`, key);
      assert.strictEqual(cleared.status, 204);
      const clearedAgain = yield* call(
        "DELETE",
        `/api/v1/social-accounts/${mastoId}/defaults`,
        key,
      );
      assert.strictEqual(clearedAgain.status, 204);

      const finalRead = yield* call("GET", `/api/v1/social-accounts/${mastoId}/defaults`, key);
      assert.strictEqual(finalRead.status, 200);
      assert.deepStrictEqual(finalRead.body, { socialAccountId: mastoId, options: null });

      // Unknown social account -> 404
      const missing = yield* call("GET", "/api/v1/social-accounts/does-not-exist/defaults", key);
      assert.strictEqual(missing.status, 404);
    }).pipe(Effect.provide(served())),
  );

  it.live("keeps unfinished options on a draft and refuses options of the wrong shape", () =>
    Effect.gen(function* () {
      const { workspaceId, key } = yield* opened("target-options");
      const mastoId = yield* connected("masto3", workspaceId, key, "mastodon");
      const draftWith = <T>(options: T) =>
        call("POST", "/api/v1/posts", key, {
          content: { parts: [{ text: "Synthetic draft" }] },
          targets: [{ socialAccountId: "synthetic-account", options }],
        });

      // A draft keeps options a schedule would refuse (YouTube needs a title),
      // and drops the keys no platform knows.
      const draft = yield* draftWith({ platform: "youtube", privacy: "unlisted", extra: 1 });
      assert.strictEqual(draft.status, 200, JSON.stringify(draft.body));
      assert.strictEqual(draft.body.status, "draft");
      const read = yield* call("GET", `/api/v1/posts/${draft.body.id}`, key);
      assert.strictEqual(read.status, 200, JSON.stringify(read.body));
      assert.deepStrictEqual(read.body.targets[0].options, {
        platform: "youtube",
        privacy: "unlisted",
      });

      // A field of the wrong type is named down to the field.
      const wrongType = yield* draftWith({ platform: "youtube", madeForKids: "yes" });
      assert.strictEqual(wrongType.status, 400, JSON.stringify(wrongType.body));
      assert.strictEqual(wrongType.body._tag, "InvalidRequest");
      assert.strictEqual(wrongType.body.field, "body.targets.0.options.madeForKids");
      assert.deepStrictEqual(wrongType.body.issues[0].path, [
        "body",
        "targets",
        0,
        "options",
        "madeForKids",
      ]);

      // A platform without options is refused at the options themselves.
      const unknownPlatform = yield* draftWith({ platform: "myspace" });
      assert.strictEqual(unknownPlatform.status, 400, JSON.stringify(unknownPlatform.body));
      assert.strictEqual(unknownPlatform.body._tag, "InvalidRequest");
      assert.strictEqual(unknownPlatform.body.field, "body.targets.0.options");

      // A social account's defaults are checked the same way.
      const wrongDefault = yield* call("PUT", `/api/v1/social-accounts/${mastoId}/defaults`, key, {
        options: { platform: "mastodon", visibility: "everyone" },
      });
      assert.strictEqual(wrongDefault.status, 400, JSON.stringify(wrongDefault.body));
      assert.strictEqual(wrongDefault.body._tag, "InvalidRequest");
      assert.strictEqual(wrongDefault.body.field, "body.options.visibility");
    }).pipe(Effect.provide(served())),
  );
});
