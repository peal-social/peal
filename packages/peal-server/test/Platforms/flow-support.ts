import { Memory } from "@alchemy.run/better-auth/Memory";
import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import type { PostState, Written } from "peal-domain-publishing/Post/PostState";
import type { TargetOptions } from "peal-domain-publishing/Rules/TargetOptions";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { MetricsAdapters } from "../../src/Analytics/MetricsAdapters.ts";
import { ReaderLive } from "../../src/Analytics/ReaderLive.ts";
import { AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { AuthRoutes } from "../../src/Auth/Routes.ts";
import { type InboxAdapter, InboxPlatforms } from "../../src/Inbox/InboxPlatforms.ts";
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
import { fakeDiscord, fakeTelegram } from "./chatFakes.ts";
import { fakeSlack } from "./chatFakes.ts";
import { fakeBluesky, fakeHttp, fakeMastodon } from "./fakeServers.ts";
import type { Handler } from "./fakeServers.ts";
import { fakeGoogleBusiness } from "./googleBusinessFake.ts";
import { fakeGoogleOAuth, fakeYouTube, googleOrigins } from "./googleFake.ts";
import { fakeInstagram } from "./instagramFake.ts";
import { fakeLinkedIn } from "./linkedinFake.ts";
import { fakeFacebook, hosts as metaTestHosts } from "./metaFake.ts";
import { fakePinterest } from "./pinterestFake.ts";
import { fakeWordPress } from "./siteFakes.ts";
import { fakeSnapchat } from "./snapchatFake.ts";
import { fakeThreads } from "./threadsFake.ts";
import { fakeTikTok } from "./tiktokFake.ts";
import { fakeX } from "./xFake.ts";

// A person connects a Bluesky account (an app password) and a Mastodon
// account (the instance's page and back) through the connect routes, then
// schedules a post with an image to both: the real adapters send it to
// the fake servers through the gate, once each. Then the gate's renewal:
// a token the platform refused is renewed and the call made again; a
// renewal refused marks the account to reconnect; an outage marks nothing.

export const blueskyOrigin = "https://pds.bluesky.test";
const mastodonOrigin = "https://mastodon.test";
export const account = {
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
        of: (platform) => {
          if (platform === "bluesky") return reader;
          if (platform === "youtube") return youtube;
          return undefined;
        },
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
export const commentsOf = (adapter: InboxAdapter) => {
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
export const served = (options: { readonly accessSeconds?: number } = {}) => {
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

export interface RouteJson {
  readonly _tag?: string;
  readonly url?: string;
  readonly reason?: string;
  readonly selection?: string;
  readonly socialAccountIds?: ReadonlyArray<SocialAccountId>;
  readonly options?: ReadonlyArray<{ readonly platformAccountId: string }>;
}

export const post = <T>(path: string, headers: Record<string, string>, body: T) =>
  HttpClient.execute(
    HttpClientRequest.post(path).pipe(
      HttpClientRequest.setHeaders(headers),
      HttpClientRequest.bodyJsonUnsafe(body),
    ),
  ).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.json, (json) => ({
        status: response.status,
        json: json as RouteJson,
      })),
    ),
    Effect.orDie,
  );

export const waitFor = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("50 millis"), until: done, times: 400 }),
    Effect.filterOrFail(
      done,
      (last) => new Error(`never came to pass: ${JSON.stringify(last)?.slice(0, 1500)}`),
    ),
    Effect.orDie,
  );

/** A person, their workspace, and a key for connecting and posting. */
export const opened = (name: string) =>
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
export const connectBoth = (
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
export const publishTo = (
  name: string,
  workspaceId: WorkspaceId,
  headers: Record<string, string>,
  // An account, or an account with the options its platform needs (a Pinterest board).
  targets: ReadonlyArray<
    SocialAccountId | { readonly socialAccountId: SocialAccountId; readonly options: TargetOptions }
  >,
  media: ReadonlyArray<MediaAssetId>,
  until: (state: Written) => boolean = (state) => state.status._tag === "Finished",
) =>
  Effect.gen(function* () {
    const publishing = yield* PublishingApi.Client;
    const postId = PostId.make(`post-${name}`);
    const now = yield* DateTime.now;
    const at = DateTime.add(now, { seconds: 2 });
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
          ...(Predicate.isString(target) ? { socialAccountId: target } : target),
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
export const firstCallEnded = (state: Written) => state.targets[0]?.calls[0]?.outcome != null;

export const resultOf = (state: PostState | null) =>
  state?._tag === "Created" && state.status._tag === "Finished" ? state.status.result : undefined;
