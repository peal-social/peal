import { Effect, Schema } from "effect";
import { Command, Router } from "effect/ui";

/**
 * Effect UI `Command.Service` reading the current URL `#hash` fragment from
 * Effect UI's `Router` service instead of touching `window.location.hash`.
 */
export class ReadRouterHashCommand extends Command.Service<ReadRouterHashCommand>()(
  "peal/Router/ReadHash",
  {
    args: Schema.Struct({}),
    success: Schema.String,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(Router.Router, (router) => () => Effect.sync(() => router.location().hash)),
  );

  static readonly emptyLayer = this.toLayer(Effect.succeed(() => Effect.succeed("")));
}
