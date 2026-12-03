import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { countedPlatforms, type Platform } from "./Platform.ts";

/**
 * Which platforms this server reads metrics on now: those Peal counts
 * (`countedPlatforms`) that the server has a reader for, which the
 * operator's settings decide (X only where its reads are turned on). The
 * server answers it from its readers; stories give a list.
 */
export class Counting extends Context.Service<
  Counting,
  { readonly platforms: Effect.Effect<ReadonlyArray<Platform>> }
>()("Peal/Analytics/Counting") {}

/** A server that reads the platforms named, of those Peal counts. */
export const countingOf = (platforms: ReadonlyArray<Platform>) =>
  Layer.succeed(
    Counting,
    Counting.of({
      platforms: Effect.succeed(countedPlatforms.filter((each) => platforms.includes(each))),
    }),
  );

/** A server that reads every platform Peal counts: stories. */
export const CountingEverything = countingOf(countedPlatforms);
