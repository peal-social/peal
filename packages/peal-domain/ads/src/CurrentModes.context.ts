import * as Domain from "@alchemy.run/domain";
import { Modes } from "./Mode.ts";

/**
 * What the server offers of each network for the command being decided:
 * `Operator` provides it from the server's settings, so `decide` reads the
 * operator's choice as data, never a constant of the model.
 */
export class CurrentModes extends Domain.RequestContext<CurrentModes>()(
  "Peal/Ads/CurrentModes",
  Modes,
) {}
