import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";

/**
 * The settings the server's runtime image sets itself
 * (`packages/peal-docker/runtime.Dockerfile`), with their values there.
 */
export const imageSettings = { NODE_ENV: "production" } as const;

const hidden = new Set<string>(Object.keys(imageSettings));

/**
 * Runs a deploy's evaluation without the settings the runtime image sets.
 *
 * A deploy binds every `Config` read onto the process it declares, as a
 * wrapped value only `Config` unwraps (`{"_tag":"Redacted",…}`). Mail's and
 * product analytics' settings read `NODE_ENV`, so the Api and the runners
 * got the deploying machine's `NODE_ENV`, wrapped, over the image's plain
 * `production`: a library reading `process.env.NODE_ENV` saw neither. Read
 * as unset here, it is never bound, and each process reads the image's.
 * At run time nothing is hidden.
 */
export const withoutImageSettings = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    if (globalThis.__ALCHEMY_RUNTIME__) return yield* effect;
    const sources = yield* ConfigProvider.ConfigProvider;
    const deploying = ConfigProvider.make((path) =>
      hidden.has(path.join("_")) ? Effect.succeed(undefined) : sources.load(path),
    );
    return yield* effect.pipe(Effect.provideService(ConfigProvider.ConfigProvider, deploying));
  });
