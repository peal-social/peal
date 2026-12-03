import { createHash } from "node:crypto";
import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { Reader } from "peal-domain-analytics/Reader.external";
import { keyOf as keyOfFile } from "peal-domain-media/Asset/Key";
import { MemberApi as MediaApi } from "peal-domain-media/MemberApi.api";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import type { TargetOptions } from "peal-domain-publishing/Rules/TargetOptions";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ConnectLinkId } from "peal-domain-social-accounts/ConnectLink/ConnectLink.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { MetricsAdapters } from "../../src/Analytics/MetricsAdapters.ts";
import { ReaderLive } from "../../src/Analytics/ReaderLive.ts";
import { AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { AuthRoutes } from "../../src/Auth/Routes.ts";
import { InboxGate } from "../../src/Inbox/GateLive.ts";
import { type InboxAdapter, InboxPlatforms } from "../../src/Inbox/InboxPlatforms.ts";
import { MemoryFiles } from "../../src/Media/MemoryBucket.ts";
import { outsideInMemory } from "../../src/Outside.ts";
import { MemoryStores, hostPeal } from "../../src/PealLive.ts";
import { makesPosts } from "../../src/Platforms/Adapter.ts";
import { RealPlatforms } from "../../src/Platforms/Adapters.ts";
import { blueskyInbox } from "../../src/Platforms/Bluesky/BlueskyInbox.ts";
import { MemoryCallNotes } from "../../src/Platforms/CallNotes.ts";
import { PlatformCallsLive } from "../../src/Platforms/Calls.ts";
import { ConnectFlowLive } from "../../src/Platforms/Connect/ConnectFlow.ts";
import { ConnectRoutes, LinkRoutes } from "../../src/Platforms/Connect/ConnectRoutes.ts";
import { MemorySignInStore } from "../../src/Platforms/Connect/SignInStore.ts";
import { metricsOf } from "../../src/Platforms/CountMetrics.ts";
import { MemoryMastodonApps } from "../../src/Platforms/Mastodon/MastodonApps.ts";
import { fillMediaFiles, MediaFilesSlot, MemoryBytes } from "../../src/Platforms/MediaFiles.ts";
import { metaHosts } from "../../src/Platforms/Meta/Graph.ts";
import { PlatformAdapters } from "../../src/Platforms/Registry.ts";
import { youtubeMetrics } from "../../src/Platforms/YouTube/YouTubeMetrics.ts";
import { browser, origin, secretOf, signUp } from "../accounts.ts";
import { syntheticImage } from "../Media/files.ts";
import { botToken, fakeDiscord, fakeTelegram, webhookId, webhookToken } from "./chatFakes.ts";
import { fakeSlack } from "./chatFakes.ts";
import { fakeBluesky, fakeHttp, fakeMastodon } from "./fakeServers.ts";
import type { Handler } from "./fakeServers.ts";
import { fakeGoogleBusiness } from "./googleBusinessFake.ts";
import { fakeGoogleOAuth, fakeYouTube, googleOrigins } from "./googleFake.ts";
import { fakeInstagram } from "./instagramFake.ts";
import { fakeLinkedIn } from "./linkedinFake.ts";
import { fakeFacebook, hosts as metaTestHosts } from "./metaFake.ts";
import { fakePinterest } from "./pinterestFake.ts";
import { fakeWordPress, wordpressPassword, wordpressUser } from "./siteFakes.ts";
import { fakeSnapchat, profileId as snapProfileId } from "./snapchatFake.ts";
import { png } from "./support.ts";
import { fakeThreads } from "./threadsFake.ts";
import { fakeTikTok } from "./tiktokFake.ts";
import { fakeX } from "./xFake.ts";

// A person connects a Bluesky account (an app password) and a Mastodon
// account (the instance's page and back) through the connect routes, then
// schedules a post with an image to both: the real adapters send it to
// the fake servers through the gate, once each. Then the gate's renewal:
// a token the platform refused is renewed and the call made again; a
// renewal refused marks the account to reconnect; an outage marks nothing.

const blueskyOrigin = "https://pds.bluesky.test";
const mastodonOrigin = "https://mastodon.test";
const account = {
  did: "did:plc:synthetic-flow",
  handle: "flow.bsky.test",
  appPassword: "synthetic-app-password",
};

const settings = ConfigProvider.layer(
  ConfigProvider.fromUnknown({
    PEAL_TEST_ROUTES: "on",
    AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
    PUBLIC_URL: origin,
    TELEGRAM_API_URL: "https://api.telegram.test",
    BLUESKY_SERVICE: blueskyOrigin,
    TIKTOK_CLIENT_KEY: "synthetic-client-key",
    TIKTOK_CLIENT_SECRET: "synthetic-client-secret",
    SNAPCHAT_CLIENT_ID: "synthetic-snap-client",
    SNAPCHAT_CLIENT_SECRET: "synthetic-snap-secret",
    X_CLIENT_ID: "synthetic-x-client",
    X_CLIENT_SECRET: "synthetic-x-secret",
    X_API_URL: "https://api.x.test",
    YOUTUBE_CLIENT_ID: "synthetic-google-client",
    YOUTUBE_CLIENT_SECRET: "synthetic-google-client-secret",
    THREADS_APP_ID: "1234567890",
    THREADS_APP_SECRET: "synthetic-meta-app-secret",
    LINKEDIN_CLIENT_ID: "synthetic-linkedin-profiles",
    LINKEDIN_CLIENT_SECRET: "synthetic-linkedin-profiles-secret",
    LINKEDIN_PAGES_CLIENT_ID: "synthetic-linkedin-pages",
    LINKEDIN_PAGES_CLIENT_SECRET: "synthetic-linkedin-pages-secret",
    PINTEREST_APP_ID: "synthetic-pinterest-app",
    PINTEREST_APP_SECRET: "synthetic-pinterest-secret",
    META_APP_ID: "1234567890",
    META_APP_SECRET: "synthetic-meta-app-secret",
    INSTAGRAM_APP_ID: "1234567890",
    INSTAGRAM_APP_SECRET: "synthetic-meta-app-secret",
    GOOGLE_BUSINESS_CLIENT_ID: "synthetic-google-client",
    GOOGLE_BUSINESS_CLIENT_SECRET: "synthetic-google-client-secret",
    SLACK_CLIENT_ID: "synthetic-client-id",
    SLACK_CLIENT_SECRET: "synthetic-client-secret",
    SLACK_API_URL: "https://slack.test/api",
  }),
);

/**
 * Bluesky's real metrics reader and inbox adapter (`CountMetrics.ts`,
 * `Bluesky/BlueskyInbox.ts`), over the fake PDS: the ports that bring their
 * own adapter, which the gate renews for through `withToken`. The
 * platform's refusal of the token is each one's own (`TokenRefused`,
 * `reconnectNeeded`).
 */
const blueskyReads = Layer.mergeAll(
  Layer.effect(
    MetricsAdapters,
    Effect.gen(function* () {
      const sky = (yield* PlatformAdapters).of("bluesky");
      const reader = sky === undefined || !makesPosts(sky) ? undefined : metricsOf(sky);
      // YouTube's reader, over the fake Data API.
      const youtube = yield* youtubeMetrics;
      return MetricsAdapters.of({
        of: (platform) =>
          platform === "bluesky" ? reader : platform === "youtube" ? youtube : undefined,
      });
    }),
  ),
  Layer.effect(
    InboxPlatforms,
    Effect.map(blueskyInbox({ entryway: new URL(blueskyOrigin) }), (inbox) =>
      InboxPlatforms.of({ of: (platform) => (platform === "bluesky" ? inbox : undefined) }),
    ),
  ),
);

/** An inbox adapter's comment calls: every adapter this test reads has them. */
const commentsOf = (adapter: InboxAdapter) => {
  if (adapter.comments === undefined) throw new Error("an adapter without comments");
  return adapter.comments;
};

/**
 * The Meta fakes answer the tests' hosts (`metaFake.ts`); the server's
 * adapters call Meta's own (`metaHosts`): the same handlers, moved.
 */
const onMetaHosts = (handlers: Readonly<Record<string, Handler>>) =>
  Object.fromEntries(
    (Object.keys(metaTestHosts) as Array<keyof typeof metaTestHosts>).flatMap((name) => {
      const handler = handlers[metaTestHosts[name]];
      return handler === undefined ? [] : [[metaHosts[name], handler] as const];
    }),
  );

/** The models in memory, the real Bluesky and Mastodon adapters over the fakes, and the connect routes. */
const served = (options: { readonly accessSeconds?: number } = {}) => {
  const pds = fakeBluesky(blueskyOrigin, account, options);
  const instance = fakeMastodon(mastodonOrigin);
  const tiktok = fakeTikTok();
  const snapchat = fakeSnapchat();
  const x = fakeX(
    { id: "4242", username: "synthetic" },
    { clientId: "synthetic-x-client", clientSecret: "synthetic-x-secret" },
  );
  const google = fakeGoogleOAuth(
    options.accessSeconds === undefined ? {} : { accessSeconds: options.accessSeconds },
  );
  const youtube = fakeYouTube(google);
  const threadsApi = fakeThreads();
  const telegram = fakeTelegram();
  const discord = fakeDiscord();
  const linkedin = fakeLinkedIn("https://api.linkedin.com", {
    profiles: { id: "synthetic-linkedin-profiles", secret: "synthetic-linkedin-profiles-secret" },
    pages: { id: "synthetic-linkedin-pages", secret: "synthetic-linkedin-pages-secret" },
  });
  const blog = fakeWordPress("https://blog.synthetic.test");
  const pinterest = fakePinterest({
    id: "synthetic-pinterest-app",
    secret: "synthetic-pinterest-secret",
  });
  // One user with two Pages, the first linked to an Instagram account; Instagram Login reaches an account of its own.
  const facebook = fakeFacebook({ secondPage: true });
  const instagram = fakeInstagram(facebook.graphHandler, {
    pageToken: facebook.pageToken,
    accountId: facebook.instagramId,
  });
  const business = fakeGoogleBusiness(google);
  const slack = fakeSlack("https://files.slack.com");
  const http = fakeHttp({
    [blueskyOrigin]: pds.handler,
    [mastodonOrigin]: instance.handler,
    ...tiktok.servers,
    ...snapchat.servers,
    "https://api.x.test": x.handler,
    [googleOrigins.oauth]: google.handler,
    [googleOrigins.youtube]: youtube.youtube,
    [googleOrigins.uploads]: youtube.upload,
    [metaHosts.threadsGraph]: threadsApi.handler,
    "https://api.telegram.test": telegram.handler,
    "https://discord.com": discord.handler,
    "https://api.linkedin.com": linkedin.apiHandler,
    "https://www.linkedin.com": linkedin.tokenHandler,
    "https://blog.synthetic.test": blog.handler,
    "https://api.pinterest.com": pinterest.apiHandler,
    ...onMetaHosts({
      ...facebook.handlers,
      ...instagram.handlers,
      [metaTestHosts.facebookGraph]: instagram.facebookGraph,
    }),
    ...business.servers,
    "https://slack.test": slack.api,
  });
  const base = outsideInMemory();
  const files = MediaFilesSlot.pipe(Layer.provide(MemoryBytes), Layer.provide(base));
  const real = RealPlatforms.pipe(
    Layer.provide(Layer.mergeAll(files, MemoryMastodonApps, MemoryCallNotes, http.layer)),
    Layer.provide(settings),
    Layer.orDie,
  );
  // The real adapters take the registry's place, and Bluesky's reads the metrics' and the inbox's; the rest is the in-memory outside.
  const outside = Layer.mergeAll(
    base,
    files,
    real,
    blueskyReads.pipe(Layer.provide(Layer.mergeAll(real, files, http.layer))),
  );
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(Memory(), { secret: inMemorySecret }),
    outside,
  );
  const flow = ConnectFlowLive.pipe(
    Layer.provide(Layer.mergeAll(MemorySignInStore, host.clients, outside)),
  );
  const routes = HttpRouter.serve(Layer.mergeAll(AuthRoutes, ConnectRoutes, LinkRoutes)).pipe(
    // The host's serving pieces (the connect link's clients), then this flow in its place.
    Layer.provide(
      Layer.mergeAll(
        host.serving,
        flow,
        real,
        host.clients,
        PlatformCallsLive.pipe(Layer.provide(Layer.mergeAll(real, host.clients))),
      ),
    ),
  );
  // Analytics' reader as its host builds it, for the test to read through.
  const reader = ReaderLive.pipe(Layer.provide(PlatformCallsLive));
  const layer = Layer.mergeAll(
    routes,
    reader,
    fillMediaFiles.pipe(Layer.provide(Layer.mergeAll(files, host.clients))),
  ).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, host.jobs, outside)),
    Layer.provide(settings),
    Layer.orDie,
  );
  return {
    pds,
    instance,
    tiktok,
    snapchat,
    x,
    google,
    youtube,
    threadsApi,
    telegram,
    discord,
    linkedin,
    blog,
    pinterest,
    facebook,
    instagram,
    business,
    slack,
    http,
    layer,
  };
};

const post = (path: string, headers: Record<string, string>, body: unknown) =>
  HttpClient.execute(
    HttpClientRequest.post(path).pipe(
      HttpClientRequest.setHeaders(headers),
      HttpClientRequest.bodyJsonUnsafe(body),
    ),
  ).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.json, (json) => ({
        status: response.status,
        json: json as Record<string, unknown>,
      })),
    ),
    Effect.orDie,
  );

const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 400 }),
    Effect.filterOrFail(
      done,
      (last) => new Error(`never came to pass: ${JSON.stringify(last)?.slice(0, 1500)}`),
    ),
    Effect.orDie,
  );

/** A person, their workspace, and a key for connecting and posting. */
const opened = (name: string) =>
  Effect.gen(function* () {
    const owner = yield* signUp(name);
    const workspaceId = WorkspaceId.make(`ws-${name}`);
    const access = yield* AccessApi.Client;
    yield* access
      .CreateWorkspace(
        { workspaceId, name: "Synthetic workspace", slug: Slug.make(`platforms-${name}`) },
        { headers: browser(owner), consistency: "strong" },
      )
      .pipe(Effect.orDie);
    const key = yield* secretOf(owner, workspaceId, [
      "social-accounts:read",
      "social-accounts:connect",
      "media:read",
      "media:upload",
      "post:read",
      "post:create",
      "post:schedule",
      "post:update",
      "post:publish",
    ]);
    return {
      workspaceId,
      headers: { authorization: `Bearer ${key}`, "peal-workspace": workspaceId, origin },
    };
  });

/** Connects both accounts through the routes; answers their ids once admitted. */
const connectBoth = (
  workspaceId: WorkspaceId,
  headers: Record<string, string>,
  instance: ReturnType<typeof fakeMastodon>,
) =>
  Effect.gen(function* () {
    const sky = yield* post("/api/v1/social-accounts/connect/bluesky/secret", headers, {
      workspaceId,
      identifier: account.handle,
      secret: account.appPassword,
    });
    assert.strictEqual(sky.status, 200, JSON.stringify(sky.json));
    const started = yield* post("/api/v1/social-accounts/connect/mastodon", headers, {
      workspaceId,
      server: "mastodon.test",
    });
    assert.strictEqual(started.status, 200, JSON.stringify(started.json));
    const back = instance.approve(String(started.json["url"]));
    const toot = yield* post("/api/v1/social-accounts/connect/mastodon/callback", headers, back);
    assert.strictEqual(toot.status, 200, JSON.stringify(toot.json));
    const [blueskyId] = sky.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
    const [mastodonId] = toot.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    for (const id of [blueskyId, mastodonId]) {
      if (id === undefined) return assert.fail("an account connected");
      yield* waitFor(socialAccounts.Access.get(id), (access) => access?._tag === "Connected");
    }
    return { blueskyId: blueskyId as SocialAccountId, mastodonId: mastodonId as SocialAccountId };
  });

/** Schedules a post to `targets` two seconds from now, and waits until it finished. */
const publishTo = (
  name: string,
  workspaceId: WorkspaceId,
  headers: Record<string, string>,
  // An account, or an account with the options its platform needs (a Pinterest board).
  targets: ReadonlyArray<
    SocialAccountId | { readonly socialAccountId: SocialAccountId; readonly options: TargetOptions }
  >,
  media: ReadonlyArray<MediaAssetId>,
  until: (state: unknown) => boolean = (state) =>
    (state as { readonly _tag: string; readonly status: { readonly _tag: string } } | null)?.status
      ._tag === "Finished",
) =>
  Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    const postId = PostId.make(`post-${name}`);
    const at = DateTime.add(yield* DateTime.now, { seconds: 2 });
    yield* publishing.SendPost(
      {
        postId,
        workspaceId,
        content: {
          parts: [
            { text: `Hello from a synthetic flow, ${name}`, media: [...media], delaySeconds: 0 },
          ],
        },
        targets: targets.map((target, index) => ({
          targetId: PostTargetId.make(`target-${name}-${index}`),
          ...(typeof target === "string" ? { socialAccountId: target } : target),
        })),
        when: { _tag: "Instant", at, timeZone: TimeZone.make("Europe/Paris") },
        queueId: null,
        allowDuplicate: true,
      },
      { headers, consistency: "strong" },
    );
    return yield* waitFor(
      publishing.Details.get(postId, { headers }),
      (state) => state?._tag === "Created" && until(state),
    );
  });

/** The post's first call ended, one way or another. */
const firstCallEnded = (state: unknown) =>
  (
    state as {
      readonly targets: ReadonlyArray<{
        readonly calls: ReadonlyArray<{ readonly outcome: unknown }>;
      }>;
    }
  ).targets[0]?.calls[0]?.outcome != null;

const resultOf = (state: unknown) =>
  (state as { readonly status: { readonly result: string } }).status.result;

describe("connecting and publishing on the real adapters", () => {
  it.live(
    "a post with an image goes out once on Bluesky and once on Mastodon",
    () => {
      const { pds, instance, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("both");
        const { blueskyId, mastodonId } = yield* connectBoth(workspaceId, headers, instance);

        // An image, stored and ready.
        const media = yield* MediaApi.Client;
        const assetId = MediaAssetId.make("asset-platforms-flow");
        yield* media.CreateUpload(
          {
            assetId,
            workspaceId,
            contentType: "image/png",
            byteSize: png.byteLength,
            fileName: "synthetic.png",
          },
          { headers },
        );
        yield* (yield* MemoryFiles).put(keyOfFile(workspaceId, assetId, "image/png"), {
          bytes: png,
          contentType: "image/png",
        });
        yield* media.CompleteUpload({ assetId, workspaceId }, { headers });
        yield* waitFor(media.Details.get(assetId, { headers }), (file) => file?.status === "ready");

        const finished = yield* publishTo(
          "both",
          workspaceId,
          headers,
          [blueskyId, mastodonId],
          [assetId],
        );
        assert.strictEqual(resultOf(finished), "published");
        const posts = pds.records().filter((record) => record.collection === "app.bsky.feed.post");
        assert.strictEqual(posts.length, 1);
        assert.strictEqual(pds.blobs().length, 1);
        assert.strictEqual(instance.statuses().length, 1);
        assert.strictEqual(instance.statuses()[0]?.mediaIds.length, 1);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "a token the platform refused is renewed in the gate and the call made again, once",
    () => {
      const { pds, instance, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("renewal");
        const { blueskyId } = yield* connectBoth(workspaceId, headers, instance);
        const socialAccounts = yield* SocialAccountsInternalApi.Client;
        const before = yield* socialAccounts.Access.get(blueskyId);
        pds.expire();
        const finished = yield* publishTo("renewal", workspaceId, headers, [blueskyId], []);
        assert.strictEqual(resultOf(finished), "published");
        assert.strictEqual(pds.records().length, 1);
        assert.strictEqual(pds.sessions(), 2);
        // The renewal is recorded on the account: a newer token set is in force.
        const after = yield* waitFor(
          socialAccounts.Access.get(blueskyId),
          (access) =>
            access?._tag === "Connected" &&
            before?._tag === "Connected" &&
            access.generation > before.generation,
        );
        assert.isFalse(after?._tag === "Connected" && after.reconnectNeeded);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "an outage during the renewal marks nothing; a renewal the platform refuses asks for a reconnect",
    () => {
      const { pds, instance, http, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("refused");
        const { blueskyId } = yield* connectBoth(workspaceId, headers, instance);
        const socialAccounts = yield* SocialAccountsInternalApi.Client;

        // The PDS refuses the token, and does not answer the renewal: the account is not at fault.
        pds.expire();
        yield* http.next(
          blueskyOrigin,
          (request) => request.path.endsWith("refreshSession"),
          "unreachable",
        );
        // The gate answers unavailable; publishing tries again later, and the account is never marked.
        const down = yield* publishTo(
          "refused-down",
          workspaceId,
          headers,
          [blueskyId],
          [],
          firstCallEnded,
        );
        assert.include(JSON.stringify(down), "PlatformUnavailable");
        const still = yield* socialAccounts.Access.get(blueskyId);
        assert.isFalse(still?._tag === "Connected" && still.reconnectNeeded);

        // The refresh token is gone (a session revoked): the renewal is refused, and the account asks for a reconnect.
        // Spend the stored refresh token elsewhere, as a revoked session would leave it.
        pds.handler({
          method: "POST",
          path: "/xrpc/com.atproto.server.createSession",
          query: new URLSearchParams(),
          headers: {},
          text: "",
          streamed: null,
          json: { identifier: account.handle, password: account.appPassword },
          bytes: new Uint8Array(),
        });
        pds.expire();
        const refused = yield* publishTo("refused-token", workspaceId, headers, [blueskyId], []);
        assert.strictEqual(resultOf(refused), "failed");
        const marked = yield* waitFor(
          socialAccounts.Access.get(blueskyId),
          (access) => access?._tag === "Connected" && access.reconnectNeeded,
        );
        assert.isTrue(marked?._tag === "Connected" && marked.reconnectNeeded);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "a connect link's sign-in is finished by the browser that started it, and another browser spends nothing",
    () => {
      const { instance, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("link-browser");
        const token = "synthetic-connect-link-token-browser";
        yield* (yield* SocialAccountsApi.Client)
          .CreateLink(
            {
              linkId: ConnectLinkId.make(createHash("sha256").update(token).digest("hex")),
              workspaceId,
              platforms: ["mastodon"],
              accountId: null,
              login: null,
              hours: 2,
              returnUrl: null,
              locale: null,
            },
            { headers, consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const linkHeaders = { "x-connect-link-token": token, origin };
        const started = yield* HttpClient.execute(
          HttpClientRequest.post("/api/connect-links/start").pipe(
            HttpClientRequest.setHeaders(linkHeaders),
            HttpClientRequest.bodyJsonUnsafe({ platform: "mastodon", server: "mastodon.test" }),
          ),
        ).pipe(Effect.orDie);
        assert.strictEqual(started.status, 200);
        const nonce = /peal_connect_link=([^;]+)/u.exec(String(started.headers["set-cookie"]))?.[1];
        assert.isDefined(nonce);
        const url = ((yield* started.json.pipe(Effect.orDie)) as { readonly url: string }).url;
        const back = instance.approve(url);
        // Another browser, with the code: refused before the code is exchanged or the attempt spent.
        const stranger = yield* post(
          "/api/connect-links/complete",
          { ...linkHeaders, cookie: "peal_connect_link=synthetic-other-browser" },
          {
            platform: "mastodon",
            ...back,
          },
        );
        assert.notStrictEqual(stranger.status, 200);
        // The browser that started it still finishes it.
        const own = yield* post(
          "/api/connect-links/complete",
          { ...linkHeaders, cookie: `peal_connect_link=${nonce}` },
          {
            platform: "mastodon",
            ...back,
          },
        );
        assert.strictEqual(own.status, 200, JSON.stringify(own.json));
        assert.strictEqual((own.json["socialAccountIds"] as ReadonlyArray<string>).length, 1);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});

describe("the gate's renewal for the ports with their own adapter", () => {
  // The PDS issues access tokens that have run out by the time they are used (`isRunningOut`'s margin).
  it.live(
    "a metrics read on an account whose access token ran out renews it first",
    () => {
      const { pds, instance, layer } = served({ accessSeconds: 5 });
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("metrics");
        const { blueskyId } = yield* connectBoth(workspaceId, headers, instance);
        const socialAccounts = yield* SocialAccountsInternalApi.Client;
        const before = yield* socialAccounts.Access.get(blueskyId);
        const sessions = pds.sessions();
        const read = yield* (yield* Reader).socialAccount({
          socialAccountId: blueskyId,
          workspaceId,
          platform: "bluesky",
        });
        assert.strictEqual(read.counters.followers, 12);
        // One renewal, made before the read: the token it was read with is the new one.
        assert.strictEqual(pds.sessions(), sessions + 1);
        const after = yield* waitFor(
          socialAccounts.Access.get(blueskyId),
          (access) =>
            access?._tag === "Connected" &&
            before?._tag === "Connected" &&
            access.generation > before.generation,
        );
        assert.isFalse(after?._tag === "Connected" && after.reconnectNeeded);
      }).pipe(Effect.provide(Layer.merge(layer, RuntimeContext.phantom)));
    },
    60_000,
  );

  it.live(
    "a comment read on an account whose access token ran out renews it first",
    () => {
      const { pds, instance, layer } = served({ accessSeconds: 5 });
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("comments");
        const { blueskyId } = yield* connectBoth(workspaceId, headers, instance);
        const sessions = pds.sessions();
        const read = yield* (yield* InboxGate).through(blueskyId, ({ adapter, secret }) =>
          commentsOf(adapter).read({
            secret,
            platformPostId: `at://${account.did}/app.bsky.feed.post/synthetic`,
          }),
        );
        // Read, not put off: the post is not there, which the PDS said.
        assert.strictEqual(read._tag, "Missing");
        assert.strictEqual(pds.sessions(), sessions + 1);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "a comment read the platform refuses twice marks the account to reconnect",
    () => {
      const { pds, instance, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("comments-refused");
        const { blueskyId } = yield* connectBoth(workspaceId, headers, instance);
        const socialAccounts = yield* SocialAccountsInternalApi.Client;
        const sessions = pds.sessions();
        pds.refuseTokens();
        const refused = yield* (yield* InboxGate)
          .through(blueskyId, ({ adapter, secret }) =>
            commentsOf(adapter).read({
              secret,
              platformPostId: `at://${account.did}/app.bsky.feed.post/synthetic`,
            }),
          )
          .pipe(Effect.flip);
        assert.strictEqual(refused.reason, "reconnectNeeded");
        // Refused, renewed once, refused again.
        assert.strictEqual(pds.sessions(), sessions + 1);
        const marked = yield* waitFor(
          socialAccounts.Access.get(blueskyId),
          (access) => access?._tag === "Connected" && access.reconnectNeeded,
        );
        assert.isTrue(marked?._tag === "Connected" && marked.reconnectNeeded);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});

describe("TikTok and Snapchat through the routes", () => {
  /** Starts a sign-in on the platform's page, and comes back with the fake's code. */
  const connect = (platform: string, workspaceId: WorkspaceId, headers: Record<string, string>) =>
    Effect.gen(function* () {
      const started = yield* post(`/api/v1/social-accounts/connect/${platform}`, headers, {
        workspaceId,
      });
      assert.strictEqual(started.status, 200, JSON.stringify(started.json));
      const state = new URL(String(started.json["url"])).searchParams.get("state") ?? "";
      const back = yield* post(`/api/v1/social-accounts/connect/${platform}/callback`, headers, {
        state,
        code: "synthetic-code",
      });
      assert.strictEqual(back.status, 200, JSON.stringify(back.json));
      const [id] = back.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
      if (id === undefined) return assert.fail("an account connected");
      yield* waitFor(
        (yield* SocialAccountsInternalApi.Client).Access.get(id),
        (access) => access?._tag === "Connected",
      );
      return id;
    });

  it.live(
    "a TikTok creator and a Snapchat profile connect; the composer reads the creator through the gate, a refused token renewed",
    () => {
      const { tiktok, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("video");
        const tiktokId = yield* connect("tiktok", workspaceId, headers);
        const snapId = yield* connect("snapchat", workspaceId, headers);
        const snap = yield* (yield* SocialAccountsInternalApi.Client).Access.get(snapId);
        assert.strictEqual(snap?._tag, "Connected");
        assert.isString(snapProfileId);

        // The composer's read: publishing's `Lookup`, through the gate.
        const publishing = yield* PublishingApi.Client;
        const creator = yield* publishing.Lookup(
          { socialAccountId: tiktokId, ask: { _tag: "TikTokCreator" } },
          { headers },
        );
        assert.strictEqual(creator._tag, "TikTokCreator");
        assert.strictEqual(creator._tag === "TikTokCreator" ? creator.posting._tag : null, "Ready");
        assert.isFalse(creator._tag === "TikTokCreator" && creator.takesPhotos);

        // TikTok no longer takes the token: the gate renews it once, and the read goes through.
        tiktok.revoke();
        const again = yield* publishing.Lookup(
          { socialAccountId: tiktokId, ask: { _tag: "TikTokCreator" } },
          { headers },
        );
        assert.strictEqual(again._tag, "TikTokCreator");

        // Another platform's account is refused before any call; someone without a session reads nothing.
        const elsewhere = yield* publishing
          .Lookup({ socialAccountId: snapId, ask: { _tag: "TikTokCreator" } }, { headers })
          .pipe(Effect.flip);
        assert.strictEqual(elsewhere._tag, "LookupFailed");
        const stranger = yield* publishing
          .Lookup(
            { socialAccountId: tiktokId, ask: { _tag: "TikTokCreator" } },
            { headers: { origin } },
          )
          .pipe(Effect.flip);
        assert.notStrictEqual(stranger._tag, "LookupFailed");
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});

describe("X through the routes", () => {
  it.live(
    "an X account connects with PKCE through the routes, and a post goes out once through the gate",
    () => {
      const { x, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("x");
        const started = yield* post("/api/v1/social-accounts/connect/x", headers, { workspaceId });
        assert.strictEqual(started.status, 200, JSON.stringify(started.json));
        const back = yield* post(
          "/api/v1/social-accounts/connect/x/callback",
          headers,
          x.approve(String(started.json["url"])),
        );
        assert.strictEqual(back.status, 200, JSON.stringify(back.json));
        const [xId] = back.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
        if (xId === undefined) return assert.fail("an account connected");
        yield* waitFor(
          (yield* SocialAccountsInternalApi.Client).Access.get(xId),
          (access) => access?._tag === "Connected",
        );
        const finished = yield* publishTo("x", workspaceId, headers, [xId], []);
        assert.strictEqual(resultOf(finished), "published");
        assert.strictEqual(x.posts().length, 1);
        assert.strictEqual(x.tokensIssued(), 1);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});

describe("YouTube through the routes", () => {
  it.live(
    "a channel connects on Google's page through the routes; a metrics read after its access token ran out renews it first",
    () => {
      const { google, layer } = served({ accessSeconds: 5 });
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("youtube");
        const started = yield* post("/api/v1/social-accounts/connect/youtube", headers, {
          workspaceId,
        });
        assert.strictEqual(started.status, 200, JSON.stringify(started.json));
        const back = yield* post(
          "/api/v1/social-accounts/connect/youtube/callback",
          headers,
          google.approve(String(started.json["url"])),
        );
        assert.strictEqual(back.status, 200, JSON.stringify(back.json));
        const [channelId] = back.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
        if (channelId === undefined) return assert.fail("a channel connected");
        yield* waitFor(
          (yield* SocialAccountsInternalApi.Client).Access.get(channelId),
          (access) => access?._tag === "Connected",
        );
        const read = yield* (yield* Reader).socialAccount({
          socialAccountId: channelId,
          workspaceId,
          platform: "youtube",
        });
        assert.strictEqual(read.counters.followers, 1200);
        // The code traded once, then one renewal before the read.
        assert.deepStrictEqual(google.tokenRequests(), ["authorization_code", "refresh_token"]);
      }).pipe(Effect.provide(Layer.merge(layer, RuntimeContext.phantom)));
    },
    60_000,
  );
});

describe("Threads through the routes", () => {
  it.live(
    "a Threads account connects on its page through the routes, and a post goes out once through the gate, its container published once",
    () => {
      const { threadsApi, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("threads");
        const started = yield* post("/api/v1/social-accounts/connect/threads", headers, {
          workspaceId,
        });
        assert.strictEqual(started.status, 200, JSON.stringify(started.json));
        const state = new URL(String(started.json["url"])).searchParams.get("state") ?? "";
        const back = yield* post("/api/v1/social-accounts/connect/threads/callback", headers, {
          state,
          code: threadsApi.approve(),
        });
        assert.strictEqual(back.status, 200, JSON.stringify(back.json));
        const [threadsId] = back.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
        if (threadsId === undefined) return assert.fail("an account connected");
        yield* waitFor(
          (yield* SocialAccountsInternalApi.Client).Access.get(threadsId),
          (access) => access?._tag === "Connected",
        );
        const finished = yield* publishTo("threads", workspaceId, headers, [threadsId], []);
        assert.strictEqual(resultOf(finished), "published");
        assert.strictEqual(threadsApi.store.media.length, 1);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});

describe("Discord and LinkedIn through the routes", () => {
  it.live(
    "a Discord channel connects with its webhook's address, and a post goes out once; a LinkedIn member on the profiles' page, and a post goes out once",
    () => {
      const { discord, linkedin, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("discord-linkedin");
        const chat = yield* post("/api/v1/social-accounts/connect/discord/secret", headers, {
          workspaceId,
          secret: `https://discord.com/api/webhooks/${webhookId}/${webhookToken}`,
        });
        assert.strictEqual(chat.status, 200, JSON.stringify(chat.json));
        assert.notInclude(JSON.stringify(chat.json), webhookToken);
        const [discordId] = chat.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
        if (discordId === undefined) return assert.fail("a channel connected");
        yield* waitFor(
          (yield* SocialAccountsInternalApi.Client).Access.get(discordId),
          (access) => access?._tag === "Connected",
        );
        assert.strictEqual(
          resultOf(yield* publishTo("discord", workspaceId, headers, [discordId], [])),
          "published",
        );
        assert.strictEqual(discord.messages().length, 1);

        const started = yield* post("/api/v1/social-accounts/connect/linkedin", headers, {
          workspaceId,
          login: "linkedinProfile",
        });
        assert.strictEqual(started.status, 200, JSON.stringify(started.json));
        const { code, state } = linkedin.approve(String(started.json["url"]));
        const back = yield* post("/api/v1/social-accounts/connect/linkedin/callback", headers, {
          state,
          code,
        });
        assert.strictEqual(back.status, 200, JSON.stringify(back.json));
        const [memberId] = back.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
        if (memberId === undefined) return assert.fail("a member connected");
        yield* waitFor(
          (yield* SocialAccountsInternalApi.Client).Access.get(memberId),
          (access) => access?._tag === "Connected",
        );
        assert.strictEqual(
          resultOf(yield* publishTo("linkedin", workspaceId, headers, [memberId], [])),
          "published",
        );
        assert.strictEqual(linkedin.posts().length, 1);

        // The platform's page sends the browser back with an OAuth error: the member's own
        // refusal is `denied`; anything else is the app's (LinkedIn's `invalid_scope_error` for
        // an app whose product is still in review, production, 2026-12-01), never "cancelled".
        const reasons: Array<unknown> = [];
        for (const error of ["user_cancelled_authorize", "access_denied", "invalid_scope_error"]) {
          const again = yield* post("/api/v1/social-accounts/connect/linkedin", headers, {
            workspaceId,
            login: "linkedinProfile",
          });
          const sent = linkedin.approve(String(again.json["url"]));
          const refused = yield* post(
            "/api/v1/social-accounts/connect/linkedin/callback",
            headers,
            { state: sent.state, error },
          );
          assert.strictEqual(refused.status, 422, JSON.stringify(refused.json));
          reasons.push(refused.json["reason"]);
        }
        assert.deepStrictEqual(reasons, ["denied", "denied", "failed"]);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});

describe("a chat and a site through the routes", () => {
  it.live(
    "a Telegram channel connects with its bot through the secret form, and a post goes out once; a WordPress site connects with its address",
    () => {
      const { telegram, blog, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("chats");
        const chat = yield* post("/api/v1/social-accounts/connect/telegram/secret", headers, {
          workspaceId,
          identifier: "@peal_synthetic",
          secret: botToken,
        });
        assert.strictEqual(chat.status, 200, JSON.stringify(chat.json));
        const [telegramId] = chat.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
        if (telegramId === undefined) return assert.fail("a chat connected");
        yield* waitFor(
          (yield* SocialAccountsInternalApi.Client).Access.get(telegramId),
          (access) => access?._tag === "Connected",
        );
        const finished = yield* publishTo("chats", workspaceId, headers, [telegramId], []);
        assert.strictEqual(resultOf(finished), "published");
        assert.strictEqual(telegram.messages().length, 1);
        // A refusal names its reason, never the token.
        const refused = yield* post("/api/v1/social-accounts/connect/telegram/secret", headers, {
          workspaceId,
          identifier: "@someone",
          secret: botToken,
        });
        assert.strictEqual(refused.json["reason"], "chatKindNotSupported");
        assert.notInclude(JSON.stringify(refused.json), botToken);
        const site = yield* post("/api/v1/social-accounts/connect/wordpress/secret", headers, {
          workspaceId,
          identifier: wordpressUser,
          secret: wordpressPassword,
          server: "blog.synthetic.test",
        });
        assert.strictEqual(site.status, 200, JSON.stringify(site.json));
        assert.isTrue(
          blog.requests().some((request) => request.path === "/wp-json/wp/v2/users/me"),
        );
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "a workspace tries thirty secrets an hour: the next is refused before the platform sees it",
    () => {
      const { blog, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("secret-tries");
        const attempt = () =>
          post("/api/v1/social-accounts/connect/wordpress/secret", headers, {
            workspaceId,
            identifier: wordpressUser,
            secret: "synthetic-wrong-password",
            server: "blog.synthetic.test",
          });
        for (let index = 0; index < 30; index += 1)
          assert.notStrictEqual((yield* attempt()).status, 429);
        const sent = blog.requests().length;
        const limited = yield* attempt();
        assert.strictEqual(limited.status, 429);
        assert.strictEqual(limited.json["_tag"], "ConnectLimited");
        assert.strictEqual(blog.requests().length, sent);
      }).pipe(Effect.provide(layer));
    },
    120_000,
  );
});

describe("Pinterest, Facebook, Instagram, Business Profile and Slack through the routes", () => {
  /** The account a callback or a pick connected, once it is admitted. */
  const admitted = (answer: { readonly status: number; readonly json: Record<string, unknown> }) =>
    Effect.gen(function* () {
      assert.strictEqual(answer.status, 200, JSON.stringify(answer.json));
      assert.strictEqual(answer.json["_tag"], "Connected", JSON.stringify(answer.json));
      const [id, ...others] = answer.json["socialAccountIds"] as ReadonlyArray<SocialAccountId>;
      if (id === undefined) return assert.fail("an account connected");
      assert.strictEqual(others.length, 0);
      yield* waitFor(
        (yield* SocialAccountsInternalApi.Client).Access.get(id),
        (access) => access?._tag === "Connected",
      );
      return id;
    });

  /** Starts a sign-in on the platform's page: its address, and the state it carries. */
  const started = (
    platform: string,
    workspaceId: WorkspaceId,
    headers: Record<string, string>,
    login?: string,
  ) =>
    Effect.gen(function* () {
      const answer = yield* post(`/api/v1/social-accounts/connect/${platform}`, headers, {
        workspaceId,
        ...(login === undefined ? {} : { login }),
      });
      assert.strictEqual(answer.status, 200, JSON.stringify(answer.json));
      const url = String(answer.json["url"]);
      return { url, state: new URL(url).searchParams.get("state") ?? "" };
    });

  /** A square JPEG of the workspace's, stored and ready: what Instagram and Pinterest both take. */
  const stored = (workspaceId: WorkspaceId, headers: Record<string, string>, name: string) =>
    Effect.gen(function* () {
      const bytes = yield* Effect.promise(() => syntheticImage("jpeg", 1080, 1080));
      const media = yield* MediaApi.Client;
      const assetId = MediaAssetId.make(`asset-flow-${name}`);
      yield* media.CreateUpload(
        {
          assetId,
          workspaceId,
          contentType: "image/jpeg",
          byteSize: bytes.byteLength,
          fileName: `${name}.jpg`,
        },
        { headers },
      );
      yield* (yield* MemoryFiles).put(keyOfFile(workspaceId, assetId, "image/jpeg"), {
        bytes,
        contentType: "image/jpeg",
      });
      yield* media.CompleteUpload({ assetId, workspaceId }, { headers });
      yield* waitFor(media.Details.get(assetId, { headers }), (file) => file?.status === "ready");
      return assetId;
    });

  it.live(
    "a Pinterest account connects on its page through the routes, and a Pin goes out once on the board its options name",
    () => {
      const { pinterest, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("pinterest");
        const { url, state } = yield* started("pinterest", workspaceId, headers);
        const { code } = pinterest.approve(url);
        const pinsId = yield* admitted(
          yield* post("/api/v1/social-accounts/connect/pinterest/callback", headers, {
            state,
            code,
          }),
        );
        const assetId = yield* stored(workspaceId, headers, "pinterest");
        const finished = yield* publishTo(
          "pinterest",
          workspaceId,
          headers,
          [
            {
              socialAccountId: pinsId,
              options: { platform: "pinterest", boardId: "1001", title: "A synthetic Pin" },
            },
          ],
          [assetId],
        );
        assert.strictEqual(resultOf(finished), "published", JSON.stringify(finished));
        assert.strictEqual(pinterest.pins().length, 1);
        assert.strictEqual(pinterest.pins()[0]?.body["board_id"], "1001");
        assert.strictEqual(pinterest.pins()[0]?.body["title"], "A synthetic Pin");
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "a Facebook sign-in that reaches two Pages offers the choice; the Page picked connects, and a post goes out once on it",
    () => {
      const { facebook, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("facebook");
        const { state } = yield* started("facebook", workspaceId, headers);
        const back = yield* post("/api/v1/social-accounts/connect/facebook/callback", headers, {
          state,
          code: facebook.approve(),
        });
        assert.strictEqual(back.status, 200, JSON.stringify(back.json));
        assert.strictEqual(back.json["_tag"], "Choose");
        const options = back.json["options"] as ReadonlyArray<{
          readonly platformAccountId: string;
        }>;
        assert.deepStrictEqual(
          options.map((each) => each.platformAccountId),
          [facebook.pageId, "1002"],
        );
        // What the browser holds names the Pages, never their tokens.
        assert.notInclude(JSON.stringify(back.json), facebook.pageToken);
        const pageId = yield* admitted(
          yield* post("/api/v1/social-accounts/connect/facebook/accounts", headers, {
            selection: back.json["selection"],
            picked: [facebook.pageId],
          }),
        );
        const finished = yield* publishTo("facebook", workspaceId, headers, [pageId], []);
        assert.strictEqual(resultOf(finished), "published", JSON.stringify(finished));
        assert.strictEqual(facebook.posts().length, 1);
        assert.strictEqual(facebook.posts()[0]?.kind, "feed");
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "an Instagram account connects with Instagram Login through the routes, and an image goes out once, its container published once",
    () => {
      const { instagram, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("instagram");
        const { state } = yield* started("instagram", workspaceId, headers, "instagramLogin");
        const gramId = yield* admitted(
          yield* post("/api/v1/social-accounts/connect/instagram/callback", headers, {
            state,
            code: instagram.approve(),
          }),
        );
        const assetId = yield* stored(workspaceId, headers, "instagram");
        const finished = yield* publishTo("instagram", workspaceId, headers, [gramId], [assetId]);
        assert.strictEqual(resultOf(finished), "published", JSON.stringify(finished));
        assert.strictEqual(instagram.login.media.length, 1);
        assert.strictEqual(instagram.page.media.length, 0);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "a Business Profile location connects on Google's page through the routes, and a local post goes out once",
    () => {
      const { google, business, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("business");
        const { url } = yield* started("googleBusiness", workspaceId, headers);
        const locationId = yield* admitted(
          yield* post(
            "/api/v1/social-accounts/connect/googleBusiness/callback",
            headers,
            google.approve(url),
          ),
        );
        const finished = yield* publishTo("business", workspaceId, headers, [locationId], []);
        assert.strictEqual(resultOf(finished), "published", JSON.stringify(finished));
        assert.strictEqual(business.posts().length, 1);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );

  it.live(
    "Slack's app installs on a channel through the routes, and a message goes out once",
    () => {
      const { slack, layer } = served();
      return Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("slack");
        const { state } = yield* started("slack", workspaceId, headers);
        const channelId = yield* admitted(
          yield* post("/api/v1/social-accounts/connect/slack/callback", headers, {
            state,
            code: "synthetic-code",
          }),
        );
        const finished = yield* publishTo("slack", workspaceId, headers, [channelId], []);
        assert.strictEqual(resultOf(finished), "published", JSON.stringify(finished));
        assert.strictEqual(slack.posted().length, 1);
      }).pipe(Effect.provide(layer));
    },
    60_000,
  );
});
