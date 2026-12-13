import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { Mode } from "../Mode.ts";
import { Network, traits } from "../Network.ts";
import { readAds } from "../Permissions.ts";
import { Settings } from "../Placement/Settings.ts";

/** What this server offers of one ad network: off, read, or spend too. */
export const NetworkOffer = Schema.Struct({ network: Network, mode: Mode, spends: Schema.Boolean });
export type NetworkOffer = typeof NetworkOffer.Type;

/** What this server's operator turned on of each ad network, for members to know what to offer. */
export class Networks extends Domain.Query(
  "Networks",
  {
    input: {},
    success: Schema.Array(NetworkOffer),
    middleware: [Session],
    rejects: [MissingPermission],
  },
  {
    description:
      "What this server offers of each ad network: `off`, `read` (accounts connect and their numbers are read) or `spend` (boosts too), and whether the network can ever spend. Needs ads:read.",
  },
) {}

export const NetworksLive = Networks.toLayer(
  Effect.gen(function* () {
    const settings = yield* Settings;

    return Effect.fn(function* () {
      yield* memberWith(readAds);
      const modes = yield* settings.modes;

      return Network.literals.map((network) => ({
        network,
        mode: modes[network],
        spends: traits[network].spends,
      }));
    });
  }),
);
