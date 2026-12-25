import type { SocialPlatform } from "@peal/shared/Platforms";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import {
  MAX_SOCIAL_MEDIA_BYTES,
  makeSharedMediaCache,
  SharedMediaFiles,
} from "../adapters/social/MediaFetch.ts";
import { mediaMemory } from "../media/MediaMemory.ts";
import type { FairBudget } from "../shared/FairBudget.ts";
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

interface TurnMediaLease {
  activeUsers: number;
  readonly fiber: Fiber.Fiber<void>;
  readonly files: ReadonlySet<string>;
  readonly ready: Deferred.Deferred<void>;
  waiters: number;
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

/**
 * Computes a single shared file map for the whole turn when all unique files across the post's
 * remaining targets fit inside one per-holder reservation (or within the largest single target,
 * such as a 100 MB video plus a 1 MB cover image). Posts with distinct large override videos per
 * target return `null` so each file set is leased and evicted one at a time.
 */
const planTurnFiles = (
  targets: readonly MediaTarget[] | undefined,
  perHolderBytes: number,
): ReadonlyMap<string, number> | null => {
  const allFiles = new Map<string, number>();
  let maxTargetBytes = 0;

  for (const target of targets ?? []) {
    const reserved = reservedMediaBytesOf(target);
    let targetBytes = 0;
    for (const [url, bytes] of reserved) {
      targetBytes += bytes;
      allFiles.set(url, Math.max(allFiles.get(url) ?? 0, bytes));
    }
    maxTargetBytes = Math.max(maxTargetBytes, targetBytes);
  }

  let allUniqueBytes = 0;
  for (const bytes of allFiles.values()) {
    allUniqueBytes += bytes;
  }

  return allFiles.size > 0 && allUniqueBytes <= Math.max(perHolderBytes, maxTargetBytes)
    ? allFiles
    : null;
};

const coversFiles = (lease: TurnMediaLease, files: ReadonlyMap<string, number>): boolean => {
  for (const url of files.keys()) {
    if (!lease.files.has(url)) {
      return false;
    }
  }

  return true;
};

const sumBytes = (files: ReadonlyMap<string, number>): number => {
  let total = 0;
  for (const bytes of files.values()) {
    total += bytes;
  }

  return total;
};

/** One turn of a publishing job, which starts now. */
export const startPublishTurn = (input: {
  /** Overrides the shared memory budget (defaults to `mediaMemory`). */
  readonly budget?: FairBudget;
  /** Who shares the media memory (`getShareHolder`). */
  readonly holder: string;
  /** What the earlier turns of the job spent on servers Bluesky doesn't run. */
  readonly independentServerMs: number;
  /** Maximum bytes one holder can reserve in `budget` (defaults to `MAX_SOCIAL_MEDIA_BYTES`). */
  readonly perHolderBytes?: number;
  /** Remaining targets of this turn, used to share one reservation across identical or small file sets. */
  readonly targets?: readonly MediaTarget[];
}) =>
  Effect.gen(function* () {
    const turnScope = yield* Scope.Scope;
    const startedMs = yield* Clock.currentTimeMillis;
    const sharedFiles = yield* makeSharedMediaCache;
    const budget = input.budget ?? mediaMemory;
    const perHolderBytes = input.perHolderBytes ?? MAX_SOCIAL_MEDIA_BYTES;
    const shareHolder = `publish:${input.holder}`;
    const plannedFiles = planTurnFiles(input.targets, perHolderBytes);
    const remainingUsesByUrl =
      input.targets === undefined
        ? null
        : (() => {
            const counts = new Map<string, number>();
            for (const target of input.targets) {
              for (const url of reservedMediaBytesOf(target).keys()) {
                counts.set(url, (counts.get(url) ?? 0) + 1);
              }
            }

            return counts;
          })();
    const hasRemainingTargetFor = (lease: TurnMediaLease): boolean => {
      if (remainingUsesByUrl === null) {
        return true;
      }
      for (const url of lease.files) {
        if ((remainingUsesByUrl.get(url) ?? 0) > 0) {
          return true;
        }
      }

      return false;
    };
    const endsMs = startedMs + Duration.toMillis(PUBLISH_TURN);
    let isOver = false;
    const end = Effect.sync(() => {
      isOver = true;
    });

    let currentLease: TurnMediaLease | null = null;
    let tearingDown: Deferred.Deferred<void> | null = null;
    let leaseChanged = Deferred.makeUnsafe<void>();
    let switchWaiters = 0;

    const notifyLeaseChanged = () => {
      const previous = leaseChanged;
      leaseChanged = Deferred.makeUnsafe<void>();
      Deferred.doneUnsafe(previous, Exit.void);
    };

    const teardownLease = (lease: TurnMediaLease): Effect.Effect<void> =>
      Effect.suspend(() => {
        if (currentLease !== lease) {
          return Effect.void;
        }
        currentLease = null;
        const done = Deferred.makeUnsafe<void>();
        tearingDown = done;

        const evictFiles = Effect.forEach([...lease.files], (url) => sharedFiles.evict(url), {
          concurrency: "unbounded",
          discard: true,
        });

        return Fiber.interrupt(lease.fiber).pipe(
          Effect.andThen(evictFiles),
          Effect.ensuring(
            Effect.sync(() => {
              tearingDown = null;
              Deferred.doneUnsafe(done, Exit.void);
              notifyLeaseChanged();
            }),
          ),
        );
      });

    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => (currentLease === null ? Effect.void : teardownLease(currentLease))),
    );

    /**
     * Shares one `mediaMemory` reservation across targets of this post that use the same files.
     * At most one `budget.withShare` reservation is active per turn at any instant, preventing
     * incremental ABBA deadlocks across concurrent posts of the same workspace.
     */
    const withMediaLease = <A, E, R>(
      targetFiles: ReadonlyMap<string, number>,
      run: Effect.Effect<A, E, R>,
    ): Effect.Effect<A, E, R> =>
      Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const leaseFiles = plannedFiles ?? targetFiles;
          const leaseBytes = sumBytes(leaseFiles);

          let seat: TurnMediaLease;
          while (true) {
            if (tearingDown !== null) {
              yield* restore(Deferred.await(tearingDown));
              continue;
            }

            if (currentLease !== null) {
              if (coversFiles(currentLease, targetFiles)) {
                seat = currentLease;
                seat.waiters += 1;
                break;
              }

              if (currentLease.activeUsers === 0 && currentLease.waiters === 0) {
                yield* teardownLease(currentLease);
                continue;
              }

              const waitForChange = leaseChanged;
              switchWaiters += 1;
              yield* restore(Deferred.await(waitForChange)).pipe(
                Effect.ensuring(
                  Effect.sync(() => {
                    switchWaiters -= 1;
                  }),
                ),
              );
              continue;
            }

            const ready = yield* Deferred.make<void>();
            const fiber = yield* Effect.forkIn(
              budget.withShare(
                shareHolder,
                leaseBytes,
              )(Deferred.succeed(ready, undefined).pipe(Effect.andThen(Effect.never))),
              turnScope,
            );
            seat = {
              activeUsers: 0,
              fiber,
              files: new Set(leaseFiles.keys()),
              ready,
              waiters: 1,
            };
            currentLease = seat;
            break;
          }

          let promoted = false;
          const releaseSeat = Effect.suspend(() => {
            if (promoted) {
              seat.activeUsers -= 1;
            } else {
              seat.waiters -= 1;
            }

            if (remainingUsesByUrl !== null) {
              for (const url of targetFiles.keys()) {
                remainingUsesByUrl.set(url, (remainingUsesByUrl.get(url) ?? 0) - 1);
              }
            }

            const isEmpty = seat.activeUsers === 0 && seat.waiters === 0;
            if (
              isEmpty &&
              (!promoted || switchWaiters > 0 || isOver || !hasRemainingTargetFor(seat))
            ) {
              return teardownLease(seat);
            }

            return Effect.void;
          });

          return yield* restore(Deferred.await(seat.ready)).pipe(
            Effect.flatMap(() =>
              Effect.suspend(() => {
                seat.waiters -= 1;
                seat.activeUsers += 1;
                promoted = true;

                return restore(run);
              }),
            ),
            Effect.ensuring(releaseSeat),
          );
        }),
      );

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

          const targetFiles = new Map<string, number>();
          for (const { url } of filesOf(target)) {
            const bytes = reservedMediaBytes.get(url) ?? 0;
            if (bytes > 0) {
              targetFiles.set(url, bytes);
            }
          }

          return targetFiles.size === 0
            ? use
            : startWithin({
                onLate: end,
                queue: (run) => withMediaLease(targetFiles, run),
                use: use.pipe(Effect.provideService(SharedMediaFiles, sharedFiles)),
                wait: Duration.millis(endsMs - nowMs),
              });
        }),
      /** Time with at least one target of the post on a server Bluesky doesn't run. */
      timeOnIndependentServers,
    };
  });
