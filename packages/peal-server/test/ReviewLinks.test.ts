import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { linkIdOf } from "peal-domain-publishing/Review/Link.id";
import { VisitorApi } from "peal-domain-publishing/VisitorApi.api";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { reviewLinkPath } from "../src/Publishing/ReviewLinkRoutes.ts";
import { browser, origin, secretOf, signUp } from "./accounts.ts";
import { byText } from "./order.ts";
import { ports } from "./support.ts";

// A review link's token is drawn by the server and answered once: the
// model keeps only its digest, which a visitor's page names. Synthetic ids
// and text only.

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    PEAL_TEST_ROUTES: "on",
    AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
    PEAL_VISITOR_SALT: "synthetic-visitor-salt",
    INDEX_DATABASE_URL: "postgres://unused",
  }),
);

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(
      Layer.mergeAll(
        host.clients,
        VisitorApi.layerClientInProcess.pipe(Layer.provide(host.publishing)),
        ports([]),
      ),
    ),
    Layer.provide(settings),
  );
};

const ask = <T>(headers: Record<string, string>, body: T) =>
  Effect.gen(function* () {
    const response = yield* HttpClient.execute(
      HttpClientRequest.post(reviewLinkPath).pipe(
        HttpClientRequest.setHeaders(headers),
        Predicate.isString(body)
          ? HttpClientRequest.bodyText(body, "application/json")
          : HttpClientRequest.bodyJsonUnsafe(body),
      ),
    );
    const text = yield* response.text;

    const json: any = text === "" ? undefined : JSON.parse(text);
    return { status: response.status, body: json, cache: response.headers["cache-control"] };
  }).pipe(Effect.orDie);

const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 300 }),
    Effect.filterOrFail(done, () => new Error("never came to pass")),
    Effect.orDie,
  );

describe("a review link, made through the server", () => {
  it.live(
    "draws its token, answers it once, keeps only its digest, and passes the model's refusals on",
    () =>
      Effect.gen(function* () {
        const owner = yield* signUp("links");
        const workspaceId = WorkspaceId.make("ws-links");
        const access = yield* AccessApi.Client;
        yield* access
          .CreateWorkspace(
            { workspaceId, name: "Synthetic workspace", slug: Slug.make("links-workspace") },
            { headers: browser(owner), consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const session = browser(owner, workspaceId);
        const key = yield* secretOf(owner, workspaceId, [
          "social-accounts:read",
          "social-accounts:connect",
          "post:read",
          "post:approve",
        ]);
        const viaKey = { authorization: `Bearer ${key}`, "peal-workspace": workspaceId, origin };
        const connected = yield* HttpClient.execute(
          HttpClientRequest.post("/test/connect").pipe(
            HttpClientRequest.setHeaders(viaKey),
            HttpClientRequest.bodyJsonUnsafe({
              workspaceId,
              platform: "mastodon",
              platformAccountId: "fake-links",
              handle: "@links@fake.invalid",
            }),
          ),
        ).pipe(
          Effect.flatMap((response) => response.json),
          Effect.orDie,
        );
        const { socialAccountId } = yield* Schema.decodeUnknownEffect(
          Schema.Struct({ socialAccountId: SocialAccountId }),
        )(connected).pipe(Effect.orDie);
        const socialAccounts = yield* SocialAccountsInternalApi.Client;
        yield* waitFor(
          socialAccounts.Access.get(socialAccountId),
          (state) => state?._tag === "Connected",
        );
        const publishing = yield* PublishingApi.Client;
        const postId = PostId.make("post-links");
        yield* publishing
          .CreatePost(
            {
              postId,
              workspaceId,
              content: { parts: [{ text: "A synthetic draft", media: [], delaySeconds: 0 }] },
              targets: [{ targetId: PostTargetId.make("target-links"), socialAccountId }],
            },
            { headers: session, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        // Nobody signed in: refused before anything is drawn.
        const anonymous = yield* ask(
          { origin, "peal-workspace": workspaceId },
          { postId, access: "comment", lifetimeHours: null },
        );
        assert.strictEqual(anonymous.status, 401);

        // Not a body the route takes.
        assert.strictEqual((yield* ask(session, "{")).status, 400);
        assert.strictEqual(
          (yield* ask(session, { postId, access: "edit", lifetimeHours: null })).status,
          400,
        );

        // Made: the token answered once, 256 bits in base64url, named by its digest.
        const made = yield* ask(session, { postId, access: "approve", lifetimeHours: 24 });
        assert.strictEqual(made.status, 201);
        assert.strictEqual(made.cache, "no-store");
        const token: string = made.body.token;
        assert.match(token, /^[\w-]{43}$/u);
        assert.strictEqual(made.body.linkId, linkIdOf(token));
        assert.isString(made.body.expiresAt);

        // Another link, another token.
        const again = yield* ask(session, { postId, access: "view", lifetimeHours: null });
        assert.strictEqual(again.status, 201);
        assert.notStrictEqual(again.body.token, token);

        // The model lists the links by their digests, and never a token.
        const listed = yield* waitFor(
          publishing.PostLinkList.get(postId, { headers: session }),
          (state) => (state?.links.length ?? 0) === 2,
        );
        assert.deepStrictEqual(
          listed?.links.map((link) => link.linkId).toSorted(byText),
          [made.body.linkId, again.body.linkId].toSorted(byText),
        );
        assert.notInclude(JSON.stringify(listed), token);

        // Whoever holds the token opens the post by its digest.
        const visitors = yield* VisitorApi.Client;
        const visited = yield* visitors.Visit(
          { linkId: linkIdOf(token) },
          { headers: { "x-forwarded-for": "203.0.113.9" } },
        );
        assert.strictEqual(visited.postId, postId);
        assert.strictEqual(visited.access, "approve");

        // The model's refusals, passed on with their status: an application never makes an approving link.
        const byKey = yield* ask(viaKey, { postId, access: "approve", lifetimeHours: null });
        assert.strictEqual(byKey.status, 403);
        assert.strictEqual(byKey.body._tag, "ApprovalNeedsPerson");
        assert.strictEqual(
          (yield* ask(viaKey, { postId, access: "comment", lifetimeHours: null })).status,
          201,
        );

        const unknown = yield* ask(session, {
          postId: "post-never-written",
          access: "view",
          lifetimeHours: null,
        });
        assert.strictEqual(unknown.status, 404);
        assert.strictEqual(unknown.body._tag, "PostNotFound");
      }).pipe(Effect.provide(served())),
    120_000,
  );
});
