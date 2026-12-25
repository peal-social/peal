import type { SocialPlatform } from "@peal/shared/Platforms";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { MAX_SOCIAL_MEDIA_BYTES } from "../adapters/social/MediaFetch.ts";
import { mediaMemory } from "../media/MediaMemory.ts";
import { startWithin } from "../shared/FairBudget.ts";

/**
 * After this long, a post starts on no other account, and its job goes back in line for the rest. So
 * a post that takes hours, such as a large video for many accounts, never keeps a slot from others.
 */
const PUBLISH_TURN = Duration.minutes(2);

/** Networks that get the file itself from Peal, and not only its address. */
const FILE_UPLOAD_PLATFORMS: ReadonlySet<SocialPlatform> = new Set([
  "bluesky",
  "linkedin",
  "tiktok",
  "x",
  "youtube",
]);

interface MediaFile {
  readonly byteSize?: number;
  readonly url: string;
}

interface MediaTarget {
  readonly coverMedia?: MediaFile;
  readonly media: readonly MediaFile[];
  readonly platform: SocialPlatform;
}

/** Every file of a target that Peal may have to hold: what it publishes, and the cover image. */
const filesOf = ({ coverMedia, media }: MediaTarget): readonly MediaFile[] =>
  coverMedia === undefined ? media : [...media, coverMedia];

/** How much memory each file of a target gets while it goes out. One of unknown size gets the most. */
export const reservedMediaBytesOf = (target: MediaTarget): ReadonlyMap<string, number> =>
  new Map(
    FILE_UPLOAD_PLATFORMS.has(target.platform)
      ? filesOf(target).map(
          ({ byteSize = 0, url }) =>
            [url, byteSize > 0 ? byteSize : MAX_SOCIAL_MEDIA_BYTES] as const,
        )
      : [],
  );

/** One turn of a publishing job, which starts now. */
export const startPublishTurn = (input: {
  /** Who shares the media memory (`getShareHolder`). */
  readonly holder: string;
  /** What the earlier turns of the job spent on servers Bluesky doesn't run. */
  readonly independentServerMs: number;
}) =>
  Effect.map(Clock.currentTimeMillis, (startedMs) => {
    const endsMs = startedMs + Duration.toMillis(PUBLISH_TURN);
    let isOver = false;
    const end = Effect.sync(() => {
      isOver = true;
    });

    let independentTargets = 0;
    let independentSinceMs = 0;
    let independentSpentMs = input.independentServerMs;
    const timeOnIndependentServers = Effect.map(
      Clock.currentTimeMillis,
      (nowMs) => independentSpentMs + (independentTargets > 0 ? nowMs - independentSinceMs : 0),
    );
    const countIndependentTarget = (change: -1 | 1) =>
      Effect.gen(function* () {
        independentSpentMs = yield* timeOnIndependentServers;
        independentSinceMs = yield* Clock.currentTimeMillis;
        independentTargets += change;
      });

    return {
      independentServerMs: () => independentSpentMs,
      /** Whether targets were left for the next turn. */
      isOver: () => isOver,
      /** Counts the time `use` takes on a server Bluesky doesn't run. */
      onIndependentServer: <A, E, R>(use: Effect.Effect<A, E, R>) =>
        Effect.acquireUseRelease(
          countIndependentTarget(1),
          () => use,
          () => countIndependentTarget(-1),
        ),
      /**
       * Publishes to a target once there is memory for its files. When the turn ends first, the
       * target is left for the next one.
       */
      publish: <E, R>(
        target: MediaTarget,
        reservedMediaBytes: ReadonlyMap<string, number>,
        use: Effect.Effect<void, E, R>,
      ): Effect.Effect<void, E, R> =>
        Effect.flatMap(Clock.currentTimeMillis, (nowMs) => {
          if (nowMs >= endsMs) {
            return end;
          }

          const mediaBytes = filesOf(target).reduce(
            (sum, { url }) => sum + (reservedMediaBytes.get(url) ?? 0),
            0,
          );

          return mediaBytes === 0
            ? use
            : startWithin({
                onLate: end,
                queue: mediaMemory.withShare(`publish:${input.holder}`, mediaBytes),
                use,
                wait: Duration.millis(endsMs - nowMs),
              });
        }),
      /** Time with at least one target of the post on a server Bluesky doesn't run. */
      timeOnIndependentServers,
    };
  });
