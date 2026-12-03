import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

/**
 * The memo map every entrypoint of this process builds through
 * {@link oncePerProcess}: one per runner.
 */
const processMemo = Layer.makeMemoMapUnsafe();

/**
 * `layer`, built once in this process however many entrypoints ask for it,
 * and released once the last of them is released.
 *
 * A runner builds each module it loads (the models' `Peal.ts`, each cron's
 * own module) with a memo map of its own. Built in each, the models' Layer
 * would host Peal's object entity once per module; the runner keeps the
 * first one only, so the classes the others declared are never served
 * (`Cluster.ObjectClassNotHosted: … holds no class for …`), and every model,
 * projection and workflow would run once per module. Through this, every
 * module shares the first one's build.
 */
export const oncePerProcess = <A, E, R>(layer: Layer.Layer<A, E, R>): Layer.Layer<A, E, R> =>
  Layer.effectContext(
    Effect.flatMap(Effect.scope, (scope) => Layer.buildWithMemoMap(layer, processMemo, scope)),
  );
