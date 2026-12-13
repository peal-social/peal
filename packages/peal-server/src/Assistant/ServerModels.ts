import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
  type Endpoint,
  serverIllustrator,
  serverWriter,
  serverWriterFallback,
} from "peal-ai/Models";

/**
 * The server's own models and its daily quota: what the `Terms` middleware
 * reads before a request, and what `Rounds` asks when a request falls to
 * the server. A use with no model of the server's is `Off`: a workspace
 * may still answer it with its own provider.
 *
 * - `text`, `image`: from `PEAL_AI_*` and `PEAL_AI_IMAGE_*` (`peal-ai/Models`).
 * - `dailyRequests`: a workspace's requests a UTC day where nothing bills,
 *   `PEAL_AI_DAILY_REQUESTS` (100).
 * - `imageCost`: what one image costs of that day (5).
 */
export class ServerModels extends Context.Service<
  ServerModels,
  {
    readonly text: Option.Option<Endpoint>;
    readonly textFallback?: Option.Option<Endpoint>;
    readonly image: Option.Option<Endpoint>;
    readonly dailyRequests: number;
    readonly imageCost: number;
  }
>()("Peal/Assistant/ServerModels") {}

/** The server's models from its settings. A setting that names an unknown provider stops the server. */
export const ServerModelsFromConfig = Layer.effect(
  ServerModels,
  Effect.gen(function* () {
    const text = yield* serverWriter;
    const textFallback = yield* serverWriterFallback;
    const image = yield* serverIllustrator;
    const dailyRequests = yield* Config.Int("PEAL_AI_DAILY_REQUESTS").pipe(Config.withDefault(100));

    return { text, textFallback, image, dailyRequests, imageCost: 5 };
  }),
).pipe(Layer.orDie);

/** No model of the server's: every request is a workspace's own, or `Off`. */
export const NoServerModels = Layer.succeed(ServerModels, {
  text: Option.none(),
  textFallback: Option.none(),
  image: Option.none(),
  dailyRequests: 100,
  imageCost: 5,
});
