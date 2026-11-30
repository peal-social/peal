import * as Effect from "effect/Effect";

import { access } from "./Access.ts";
import { emailRouting } from "./EmailRouting.ts";
import { linkZone } from "./LinkZone.ts";
import { mainZone } from "./MainZone.ts";
import type { AccountSecrets, AccountSettings } from "./Settings.ts";

/**
 * The Account stack's program: what the whole Cloudflare account shares,
 * whatever the environment. It takes its settings and secrets as arguments,
 * so `alchemy.run.ts` reads them and the tests pass synthetic ones.
 */
export const account = (settings: AccountSettings, secrets: AccountSecrets) =>
  Effect.gen(function* () {
    const { zoneId } = yield* mainZone(settings, secrets);
    const { linkZoneId } = yield* linkZone(settings);
    const policies = yield* access(settings, secrets);
    yield* emailRouting(settings, secrets, zoneId);

    return { zoneId, linkZoneId, ...policies };
  });
