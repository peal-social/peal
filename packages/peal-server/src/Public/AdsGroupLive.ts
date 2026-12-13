import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import { PublicApi } from "peal-contract/PublicApi";
import { withAccountBoostHandlers } from "./AdsAccountBoostHandlers.ts";
import { withAdSetAndAdHandlers } from "./AdsAdSetAndAdHandlers.ts";
import { withCampaignHandlers } from "./AdsCampaignHandlers.ts";
import { makeAdsGroupContext } from "./AdsGroupContext.ts";

export const AdsGroupLive = HttpApiBuilder.group(PublicApi, "ads", (handlers) =>
  Effect.gen(function* () {
    const ctx = yield* makeAdsGroupContext;

    return withAdSetAndAdHandlers(
      withCampaignHandlers(withAccountBoostHandlers(handlers, ctx), ctx),
      ctx,
    );
  }),
);
