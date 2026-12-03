import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Modes } from "../Mode.ts";

/**
 * The server's settings the placement reads before the step that spends:
 * what its operator turned on of each network now, the same value the
 * `Operator` middleware provides to a member's command. A placement that
 * finds spending turned off since the boost was asked fails it, nothing
 * having run.
 */
export class Settings extends Context.Service<Settings, { readonly modes: Effect.Effect<Modes> }>()(
  "Peal/Ads/Settings",
) {}

/** Settings that never change, for stories and a server whose settings are fixed at start. */
export const fixedSettings = (modes: Modes) =>
  Layer.succeed(Settings, Settings.of({ modes: Effect.succeed(modes) }));
