import * as Effect from "effect/Effect";
import type { Answer, Ask, Restriction } from "peal-domain-publishing/Lookup/Ask";
import { LookupFailed, Lookups } from "peal-domain-publishing/Lookup/Lookups.external";
import type { PlatformName } from "peal-domain-publishing/Rules/PlatformName";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { AnyAdapter, Grant, ReadRefusal } from "../Platforms/Adapter.ts";
import { type GateFailure, PlatformCalls } from "../Platforms/Calls.ts";
import type { ContentRefused } from "../Platforms/Refusal/ContentRefused.ts";
import { PlatformAdapters } from "../Platforms/Registry.ts";
import { isTikTok } from "../Platforms/TikTok/TikTokAdapter.ts";
import type { TikTokPosting } from "../Platforms/TikTok/TikTokCreator.ts";

/**
 * What a platform's adapter adds to answer the composer's lookups (the
 * publishing model's `Lookups`): `lookup`, called inside the account's gate
 * with the token in force, for each ask the platform has. An ask the
 * platform does not have answers `undefined`, which the composer reads as
 * not supported. A refusal is one of `Refusal/`: `TokenRefused` (the gate
 * renews once, then asks for a reconnect), `RateLimited`, `Unavailable`,
 * and `ContentRefused` for an input the platform refused (a board that is
 * not the account's), read as not found.
 *
 * A platform family adds it to its adapter's object (`PlatformAdapter &
 * Looks`), as TikTok's adapter adds `creator`: nothing else to register.
 * TikTok's `TikTokCreator` and `Restrictions` are answered here from
 * `creator`, which its adapter has already.
 */
export interface Looks {
  readonly lookup: (
    grant: Grant,
    ask: Ask,
  ) => Effect.Effect<Answer | undefined, ReadRefusal | ContentRefused>;
  readonly createPlaylist?: (
    grant: Grant,
    input: {
      readonly title: string;
      readonly description: string | null;
      readonly privacy: "public" | "unlisted" | "private";
    },
  ) => Effect.Effect<
    { readonly id: string; readonly title: string; readonly privacy: string | null },
    ReadRefusal | ContentRefused
  >;
  readonly createBoard?: (
    grant: Grant,
    input: {
      readonly name: string;
      readonly description: string | null;
      readonly privacy: "PUBLIC" | "SECRET";
    },
  ) => Effect.Effect<
    { readonly id: string; readonly name: string; readonly privacy: string | null },
    ReadRefusal | ContentRefused
  >;
}

/** Whether a registered adapter answers lookups. */
export const looks = (adapter: AnyAdapter | undefined): adapter is AnyAdapter & Looks =>
  adapter !== undefined && "lookup" in adapter;

/** TikTok's creator read, as the model's answer. */
const creatorAnswer = (posting: TikTokPosting, takesPhotos: boolean): Answer => ({
  _tag: "TikTokCreator",
  posting:
    posting._tag === "ready"
      ? { _tag: "Ready", creator: posting.creator }
      : { _tag: "Blocked", reason: posting.reason },
  takesPhotos,
});

/** What a TikTok creator's settings restrict on their account: the audiences offered, the interactions off, the longest video. */
export const tiktokRestrictions = (posting: TikTokPosting): Answer => {
  if (posting._tag === "blocked")
    return { _tag: "Restrictions", restrictions: [], blocked: posting.reason };
  const { creator } = posting;
  const restrictions: Array<Restriction> = [
    { _tag: "OptionValues", field: "privacyLevel", values: [...creator.privacyLevels] },
    ...(creator.commentDisabled
      ? [{ _tag: "OptionFixed" as const, field: "disableComment", value: true }]
      : []),
    ...(creator.duetDisabled
      ? [{ _tag: "OptionFixed" as const, field: "disableDuet", value: true }]
      : []),
    ...(creator.stitchDisabled
      ? [{ _tag: "OptionFixed" as const, field: "disableStitch", value: true }]
      : []),
    ...(creator.maxVideoDurationMs === null
      ? []
      : [{ _tag: "VideoDuration" as const, maximumMs: creator.maxVideoDurationMs }]),
  ];
  return { _tag: "Restrictions", restrictions, blocked: null };
};

/** What nothing restricts: a platform that asks its accounts nothing Peal reads. */
const unrestricted: Answer = { _tag: "Restrictions", restrictions: [], blocked: null };

type Failure = ReadRefusal | ContentRefused | GateFailure | LookupFailed;

/** A gate's or a platform's refusal, as the model says it. */
const failedOf = (failure: Failure): LookupFailed => {
  switch (failure._tag) {
    case "LookupFailed":
      return failure;
    case "RateLimited":
      return LookupFailed.make({ reason: "rateLimited" });
    case "ContentRefused":
      return LookupFailed.make({ reason: "notFound" });
    case "TokenRefused":
      return LookupFailed.make({ reason: "reconnectNeeded" });
    case "Unusable":
      return LookupFailed.make({
        reason:
          failure.reason === "noAdapter"
            ? "notSupported"
            : failure.reason === "disconnected"
              ? "notFound"
              : "reconnectNeeded",
      });
    default:
      return LookupFailed.make({ reason: "unavailable" });
  }
};

/**
 * The publishing model's `Lookups`, through the social account's gate
 * (`PlatformCalls.withToken`): the account's adapter answers the ask with
 * the token in force, renewed first if it ran out. TikTok's creator, and
 * what it restricts, come from its adapter's `creator`; every other ask
 * from the adapter's `lookup` (`Looks`); `Restrictions` of a platform with
 * none is nothing restricted. Nothing is kept.
 */
export const LookupsLive = Lookups.toLayer(
  Effect.gen(function* () {
    const calls = yield* PlatformCalls;
    const adapters = yield* PlatformAdapters;

    const isTokenRefused = (failure: { readonly _tag: string }) => failure._tag === "TokenRefused";
    const through = <A, E extends { readonly _tag: string }>(
      socialAccountId: SocialAccountId,
      use: (grant: Grant) => Effect.Effect<A, E>,
    ) => calls.withToken(socialAccountId, use, isTokenRefused);
    return {
      look: ({
        socialAccountId,
        platform,
        ask,
      }: {
        readonly socialAccountId: SocialAccountId;
        readonly platform: PlatformName;
        readonly ask: Ask;
      }) => {
        const adapter = adapters.of(platform);
        const asked: Effect.Effect<Answer, Failure> = (() => {
          if (isTikTok(adapter) && (ask._tag === "TikTokCreator" || ask._tag === "Restrictions")) {
            return through(socialAccountId, (grant) => adapter.creator(grant)).pipe(
              Effect.map((posting) =>
                ask._tag === "TikTokCreator"
                  ? creatorAnswer(posting, adapter.takesPhotos)
                  : tiktokRestrictions(posting),
              ),
            );
          }
          if (looks(adapter)) {
            return through(socialAccountId, (grant) => adapter.lookup(grant, ask)).pipe(
              Effect.flatMap((answer) =>
                answer !== undefined
                  ? Effect.succeed(answer)
                  : ask._tag === "Restrictions"
                    ? Effect.succeed(unrestricted)
                    : Effect.fail(LookupFailed.make({ reason: "notSupported" })),
              ),
            );
          }
          return ask._tag === "Restrictions"
            ? Effect.succeed(unrestricted)
            : Effect.fail(LookupFailed.make({ reason: "notSupported" }));
        })();
        return asked.pipe(Effect.mapError(failedOf));
      },
    };
  }),
);
