import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { LinkStanding } from "./ShortLinks/LinkStanding.ts";
import { RandomShortCodes } from "./ShortLinks/ShortCodes.ts";
import { ShortLinkBase } from "./ShortLinks/ShortLinkBase.ts";

/**
 * What the short-links use cases need besides the models. The other contexts'
 * answers are open (every part live, every workspace in good standing), as
 * the server's tests take them today; the base comes from `SHORT_LINK_BASE`.
 */
export const Ports = (defaultBase: string) =>
  Layer.mergeAll(
    RandomShortCodes,
    Layer.succeed(LinkStanding, {
      isLive: () => Effect.succeed(true),
      isWorkspaceActive: () => Effect.succeed(true),
    }),
    Layer.effect(
      ShortLinkBase,
      Effect.map(
        Config.String("SHORT_LINK_BASE").pipe(Config.withDefault(defaultBase)),
        (base) => ({
          base: Option.some(new URL(base)),
        }),
      ),
    ),
  );
