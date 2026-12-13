import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Ref from "effect/Ref";
import type { PostMetrics, SocialAccountMetrics } from "peal-domain-analytics/Metrics";
import { Platform } from "peal-domain-analytics/Platform";
import { type PostFound, PutOff, Unreadable } from "peal-domain-analytics/Reader.external";
import {
  type ExternalPlatformPost,
  type MetricsAdapter,
  MetricsAdapters,
  metricsAdaptersOf,
  NoMetrics,
} from "./MetricsAdapters.ts";

/**
 * How the fake platform answers the next reads: with what it holds
 * (`answer`), asking to slow down (`putOff`), or refusing every read as
 * the account's platform would for a missing scope (`paused`) or one it
 * reads nothing on (`unsupported`).
 */
export type FakeReadMode = "answer" | "putOff" | "paused" | "unsupported";

/** The fake platform's metrics: what it answers, and how many reads reached it. */
export class FakeMetrics extends Context.Service<
  FakeMetrics,
  {
    readonly set: (mode: FakeReadMode) => Effect.Effect<void>;
    /** A post's metrics from now on, by its id on the platform; a post it holds none of is missing. */
    readonly setPost: (platformPostId: string, metrics: PostMetrics) => Effect.Effect<void>;
    /** An account's metrics from now on; an account it holds none of tells nothing. */
    readonly setSocialAccount: (
      socialAccountId: string,
      metrics: SocialAccountMetrics,
    ) => Effect.Effect<void>;
    /** External posts returned by `listPosts` for an account. */
    readonly setExternalPosts: (
      socialAccountId: string,
      posts: ReadonlyArray<ExternalPlatformPost>,
    ) => Effect.Effect<void>;
    /** How many reads reached it, posts and accounts, answered or not. */
    readonly reads: Effect.Effect<{ readonly posts: number; readonly socialAccounts: number }>;
  }
>()("Peal/Analytics/FakeMetrics") {}

const nothing: SocialAccountMetrics = {
  counters: { followers: null, following: null, posts: null },
  days: [],
};

/**
 * A platform's metrics in memory, for tests and the local entry, registered
 * for every platform when `registered`, and otherwise kept out of the
 * registry, which then has no reader at all: never a real platform.
 */
export const fakeMetrics = (registered: boolean) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const mode = yield* Ref.make<FakeReadMode>("answer");
      const postMetrics = yield* Ref.make(new Map<string, PostMetrics>());
      const accountMetrics = yield* Ref.make(new Map<string, SocialAccountMetrics>());
      const externalPosts = yield* Ref.make(new Map<string, ReadonlyArray<ExternalPlatformPost>>());
      const counts = yield* Ref.make({ posts: 0, socialAccounts: 0 });
      const refused: Effect.Effect<void, PutOff | Unreadable> = Effect.flatMap(
        Ref.get(mode),
        (now): Effect.Effect<void, PutOff | Unreadable> =>
          Match.value(now).pipe(
            Match.when("putOff", () => Effect.fail(PutOff.make())),
            Match.whenOr("paused", "unsupported", (reason) =>
              Effect.fail(Unreadable.make({ reason })),
            ),
            Match.when("answer", () => Effect.void),
            Match.exhaustive,
          ),
      );
      const adapter: MetricsAdapter = {
        post: ({ platformPostId }) =>
          Effect.gen(function* () {
            yield* Ref.update(counts, (c) => ({ ...c, posts: c.posts + 1 }));
            yield* refused;
            const held = (yield* Ref.get(postMetrics)).get(platformPostId);

            const found: PostFound =
              held === undefined ? { _tag: "Missing" } : { _tag: "Counted", metrics: held };
            return found;
          }),
        socialAccount: ({ socialAccountId }) =>
          Effect.gen(function* () {
            yield* Ref.update(counts, (c) => ({ ...c, socialAccounts: c.socialAccounts + 1 }));
            yield* refused;

            return (yield* Ref.get(accountMetrics)).get(socialAccountId) ?? nothing;
          }),
        listPosts: ({ socialAccountId, limit }) =>
          Effect.gen(function* () {
            yield* refused;

            return ((yield* Ref.get(externalPosts)).get(socialAccountId) ?? []).slice(0, limit);
          }),
      };
      const controls = FakeMetrics.of({
        set: (next) => Ref.set(mode, next),
        setPost: (platformPostId, metrics) =>
          Ref.update(postMetrics, (held) => new Map(held).set(platformPostId, metrics)),
        setSocialAccount: (socialAccountId, metrics) =>
          Ref.update(accountMetrics, (held) => new Map(held).set(socialAccountId, metrics)),
        setExternalPosts: (socialAccountId, posts) =>
          Ref.update(externalPosts, (held) => new Map(held).set(socialAccountId, posts)),
        reads: Ref.get(counts),
      });
      const registry = registered
        ? yield* Layer.build(
            metricsAdaptersOf(
              Object.fromEntries(Platform.literals.map((platform) => [platform, adapter])),
            ),
          )
        : yield* Layer.build(NoMetrics);

      return Context.add(registry, FakeMetrics, controls);
    }),
  );

/** The services `fakeMetrics` gives. */
export type FakeMetricsServices = MetricsAdapters | FakeMetrics;
