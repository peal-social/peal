import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Partnering } from "peal-domain-access/Partner/Partnering.middleware";
import { PartnerTerms } from "peal-domain-access/Partner/PartnerTerms.context";

/** `PEAL_PARTNER_SELF_SERVICE`: whether a workspace's owners and admins open a partner account themselves (on by default; set `false` so only staff open one). */
export const partnerSelfService = Config.Boolean("PEAL_PARTNER_SELF_SERVICE").pipe(
  Config.withDefault(true),
);

/** The access model's {@link Partnering}, from this server's setting, read once when it starts. */
export const PartneringLive = Layer.effect(
  Partnering,
  Effect.gen(function* () {
    const selfService = yield* partnerSelfService;

    return (effect) => Effect.provideService(effect, PartnerTerms, { selfService });
  }),
);

/** The same, with the terms given: for tests and the local entry. */
export const partneringWith = (selfService: boolean) =>
  Layer.succeed(Partnering, (effect) =>
    Effect.provideService(effect, PartnerTerms, { selfService }),
  );
