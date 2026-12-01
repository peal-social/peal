import { MemoryGate } from "peal-domain-social-accounts/Gate";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { AdsModesFromConfig, fixedModes } from "./Ads/AdsSettings.ts";
import { FakeNetwork, FakeNetworkLive } from "./Ads/FakeNetwork.ts";
import { NetworkAdapters } from "./Ads/NetworkAdapter.ts";
import { fakeMetrics } from "./Analytics/FakeMetrics.ts";
import { ServerModelsFromConfig } from "./Assistant/ServerModels.ts";
import { MemoryPayments } from "./Billing/MemoryPayments.ts";
import { PaymentsLive } from "./Billing/PaymentsLive.ts";
import { fakeSite, fakeSiteOnPostgres, fakeSiteOver } from "./Blogs/FakeSite.ts";
import { indexDatabaseUrl } from "./DrizzleStores.ts";
import { MemoryReadiness, PostgresReadiness } from "./Health.ts";
import { FakeInbox, FakeInboxLive, fakeInboxOnPostgres, fakeInboxOver } from "./Inbox/FakeInbox.ts";
import { InboxPlatforms, NoInboxPlatforms } from "./Inbox/InboxPlatforms.ts";
import { inboxSettingsFor, InboxSettingsLive } from "./Inbox/InboxSettings.ts";
import { mediaOutside } from "./Media/MediaOutside.ts";
import { s3Settings } from "./Media/S3Bucket.ts";
import { NoFakeReceivers, PublicHttpWithFakeReceivers, publicHttpWithFakeReceivers, ReceivedList } from "./Outbound/FakeReceivers.ts";
import { fakeStateOnPostgres } from "./SharedFakeState.ts";
import type { Mailer } from "./Mail/Mailer.ts";
import { MailerLive } from "./Mail/MailerLive.ts";
import { MemoryMailer, SentMail } from "./Mail/MemoryMailer.ts";
import { PublicHttpLive } from "./Outbound/PublicHttp.ts";
import { RealPlatforms } from "./Platforms/Adapters.ts";
import { SocialAccountGateLive } from "./Platforms/Gate/SocialAccountGate.ts";
import { MemoryMastodonApps } from "./Platforms/Mastodon/MastodonApps.ts";
import { BucketBytes, MediaFilesSlot, MemoryBytes } from "./Platforms/MediaFiles.ts";
import { PlatformHttpLive } from "./Platforms/PlatformHttp.ts";
import { DrizzleMastodonApps } from "./SocialAccounts/DrizzleStores.ts";
import { fakePlatform, fakePlatformOver } from "./SocialAccounts/FakePlatform.ts";
import { fakeStoreOnPostgres } from "./SocialAccounts/FakeStoreOnPostgres.ts";
import { TokenCipherLive } from "./SocialAccounts/TokenCipher.ts";

/** The inbox's adapters: the fake inbox's for every platform, with the fake itself for the test routes. */
const fakeInboxWith = <E, R>(fake: Layer.Layer<FakeInbox, E, R>) =>
  Layer.effect(
    InboxPlatforms,
    Effect.map(FakeInbox, (inbox) => InboxPlatforms.of({ of: () => inbox.adapter })),
  ).pipe(Layer.provideMerge(fake));

const fakeInbox = fakeInboxWith(FakeInboxLive);

/** The ads networks' adapters: the fake network's for each network, with the fake itself for the test routes. */
const fakeNetwork = Layer.effect(
  NetworkAdapters,
  Effect.map(FakeNetwork, (fake) => NetworkAdapters.of({ of: fake.adapter })),
).pipe(Layer.provideMerge(FakeNetworkLive));

/** No ads network reachable: every placement is refused until the real adapters are ported. */
const noNetworks = Layer.succeed(NetworkAdapters, NetworkAdapters.of({ of: () => undefined }));

/**
 * What the models reach outside the server, besides its stores, in one
 * process. In memory (`outsideInMemory`, the tests and the local entry):
 *
 * - billing's payment provider in memory;
 * - the social accounts' gate in this process (`MemoryGate`) and the token
 *   cipher;
 * - the fake platform for every platform, the fake inbox, the fake site,
 *   the fake metrics reader and the fake ads network, and the ads modes on
 *   (Meta spends, Google reads);
 * - media's bucket in memory, its real probe, and the bytes the adapters
 *   read from it;
 * - the guarded public client, with the made-up receiver host kept in
 *   memory (`FakeReceivers`).
 *
 * From the settings (`OutsideFromConfig`, the cluster and the Api's
 * container): the payment provider when `STRIPE_SECRET_KEY` is set, the
 * `SocialAccountGate` cluster entity, the real platforms (Bluesky and
 * Mastodon so far) over the guarded client, media on S3 when
 * `PEAL_S3_ENDPOINT` is set, the ads modes from `PEAL_ADS`, the inbox's
 * settings from theirs, and the fakes only when `PEAL_FAKE_PLATFORM=on`
 * (never on a server that reaches people's accounts).
 */
const inMemory = () => {
  const files = mediaOutside(Option.none());
  const bytes = MediaFilesSlot.pipe(Layer.provide(MemoryBytes), Layer.provide(files));
  return Layer.mergeAll(
    MemoryPayments,
    MemoryGate,
    TokenCipherLive,
    fakePlatform(true),
    files,
    bytes,
    fakeSite(true),
    fakeInbox,
    inboxSettingsFor(),
    fakeMetrics(true),
    fakeNetwork,
    fixedModes({ meta: "spend", google: "read" }),
    PublicHttpWithFakeReceivers,
    MemoryMastodonApps,
    MemoryMailer,
    ServerModelsFromConfig,
    MemoryReadiness,
  );
};

/** What the models reach outside the server. */
export type OutsideServices = Layer.Success<ReturnType<typeof inMemory>>;

/** Everything in memory, with the fakes: what the tests and the local entry run. */
export const outsideInMemory = (options: { readonly mailer?: Layer.Layer<Mailer> } = {}): Layer.Layer<OutsideServices> =>
  Layer.merge(inMemory(), options.mailer ?? Layer.empty).pipe(Layer.orDie);

/**
 * The Mastodon apps the real adapter registers: on the index's Postgres
 * where the server has one (each secret sealed with the token cipher),
 * in memory otherwise.
 */
const mastodonApps = Layer.unwrap(
  Effect.map(Config.option(indexDatabaseUrl), (url) =>
    Option.isSome(url) ? DrizzleMastodonApps(Effect.succeed(url.value)).pipe(Layer.provide(TokenCipherLive)) : MemoryMastodonApps,
  ),
);

/**
 * Whether the server is ready (`GET /api/ready`): its index database
 * answers and a runner of the cluster is registered, where it has an index
 * database; always, in memory.
 */
const readiness = Layer.unwrap(
  Effect.map(Config.option(indexDatabaseUrl), (url) =>
    Option.isSome(url) ? PostgresReadiness(Effect.succeed(url.value), { runners: true }) : MemoryReadiness,
  ),
);

/**
 * The fake platform where the fakes are on: its state in the index
 * database where the server has one (a developer's stage, whose Api sets
 * the fake's mode and reads its calls while the runners make them), in
 * memory otherwise.
 */
const sharedFakePlatform = Layer.unwrap(
  Effect.map(Config.option(indexDatabaseUrl), (url) =>
    Option.isSome(url) ? fakePlatformOver(true, fakeStoreOnPostgres(Effect.succeed(url.value))) : fakePlatform(true),
  ),
);

/**
 * The guarded client where the fakes are on, with the made-up receiver
 * host kept in the index database where the server has one (a developer's
 * stage: the runners deliver, the Api's test route reads what arrived).
 */
const sharedFakeReceivers = Layer.unwrap(
  Effect.map(Config.option(indexDatabaseUrl), (url) =>
    Option.isSome(url)
      ? publicHttpWithFakeReceivers(fakeStateOnPostgres(Effect.succeed(url.value), "receivers", ReceivedList, []))
      : PublicHttpWithFakeReceivers,
  ),
);

/**
 * The fake inbox where the fakes are on: its state in the index database
 * where the server has one (a developer's stage: the Api's test route
 * plants a comment and reads what was sent, the runners' sweeps read and
 * their sagas reply), in memory otherwise.
 */
const sharedFakeInbox = Layer.unwrap(
  Effect.map(Config.option(indexDatabaseUrl), (url) =>
    Option.isSome(url) ? fakeInboxWith(fakeInboxOver(fakeInboxOnPostgres(Effect.succeed(url.value)))) : fakeInbox,
  ),
);

/**
 * The fake site where the fakes are on, shared the same way: the runners'
 * sagas publish an article, the Api's test route reads the site.
 */
const sharedFakeSite = Layer.unwrap(
  Effect.map(Config.option(indexDatabaseUrl), (url) =>
    Option.isSome(url) ? fakeSiteOver(true, fakeSiteOnPostgres(Effect.succeed(url.value))) : fakeSite(true),
  ),
);

/** From the server's settings: see {@link inMemory}. */
export const OutsideFromConfig: Layer.Layer<OutsideServices> = Layer.unwrap(
  Effect.gen(function* () {
    const fake = (yield* Config.String("PEAL_FAKE_PLATFORM").pipe(Config.withDefault("off"))) === "on";
    const s3 = yield* s3Settings;
    const files = mediaOutside(s3);
    const bytes = MediaFilesSlot.pipe(
      Layer.provide(Option.isSome(s3) ? BucketBytes.pipe(Layer.provide(FetchHttpClient.layer)) : MemoryBytes),
      Layer.provide(files),
    );
    const outbound = PublicHttpLive;
    // The real adapters take the registry's place after the fake's (which registers none unless `fake`).
    const real = RealPlatforms.pipe(
      Layer.provide(Layer.mergeAll(bytes, mastodonApps, PlatformHttpLive.pipe(Layer.provide(outbound)))),
    );
    return Layer.mergeAll(
      PaymentsLive,
      SocialAccountGateLive,
      TokenCipherLive,
      fake ? sharedFakePlatform : Layer.mergeAll(fakePlatform(false), real),
      files,
      bytes,
      fake ? sharedFakeSite : fakeSite(false),
      fake ? sharedFakeInbox : Layer.merge(NoInboxPlatforms, FakeInboxLive),
      InboxSettingsLive,
      fakeMetrics(fake),
      fake ? fakeNetwork : Layer.merge(noNetworks, FakeNetworkLive),
      AdsModesFromConfig,
      fake ? sharedFakeReceivers : Layer.merge(outbound, NoFakeReceivers),
      mastodonApps,
      MailerLive.pipe(Layer.orDie),
      Layer.succeed(SentMail, SentMail.of({ sent: Effect.succeed([]) })),
      ServerModelsFromConfig,
      readiness,
    );
  }),
).pipe(Layer.orDie);
