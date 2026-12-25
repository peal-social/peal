import type { UnsentTargetOptions } from "@peal/shared/TargetOptions";
import { unsentOptionsWith } from "@peal/shared/TargetOptions";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ServerConfig } from "../config/ServerConfig.ts";

/** The options this server refuses because they would not go out. Tests bring a list of their own. */
export const UnsentOptions = Context.Reference<UnsentTargetOptions>("Peal/UnsentOptions", {
  defaultValue: () => unsentOptionsWith({ threadsLocationTagging: false }),
});

export const UnsentOptionsLive: Layer.Layer<never, never, ServerConfig> = Layer.effect(
  UnsentOptions,
  Effect.map(ServerConfig, ({ threadsLocationTaggingEnabled }) =>
    unsentOptionsWith({ threadsLocationTagging: threadsLocationTaggingEnabled }),
  ),
);
