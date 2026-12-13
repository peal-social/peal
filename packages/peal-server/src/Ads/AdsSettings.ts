import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { CurrentModes } from "peal-domain-ads/CurrentModes.context";
import { allOff, Mode, type Modes, modesOf } from "peal-domain-ads/Mode";
import { Network } from "peal-domain-ads/Network";
import { Operator } from "peal-domain-ads/Operator.middleware";
import { Settings } from "peal-domain-ads/Placement/Settings";

/** The operator's ads settings do not parse: the server does not start, as before. */
export class InvalidAdsSettings extends Schema.TaggedError<
  InvalidAdsSettings,
  { readonly brand: unique symbol }
>()("InvalidAdsSettings", {
  reason: Schema.String,
}) {}

const decodeMode = Schema.decodeUnknownOption(Mode);
const decodeNetwork = Schema.decodeUnknownOption(Network);

/**
 * What the operator offers of each network, from the old server's two
 * settings, read the same way:
 *
 * - `PEAL_ADS`: `off` (unset or blank), `read` or `spend`;
 * - `PEAL_ADS_NETWORKS`: the networks offered, separated by commas, `meta`
 *   when unset or blank.
 *
 * A network not named is off. Google Ads is read only: `spend` gives it
 * `read`. Anything else fails with {@link InvalidAdsSettings}.
 */
export const modesConfig = Effect.gen(function* () {
  const adsMode = yield* Config.option(Config.String("PEAL_ADS"));
  const written = Option.getOrElse(adsMode, () => "").trim();
  const mode = written === "" ? Option.some<Mode>("off") : decodeMode(written);
  if (Option.isNone(mode))
    return yield* InvalidAdsSettings.make({ reason: "PEAL_ADS is off, read or spend" });
  const adsNetworks = yield* Config.option(Config.String("PEAL_ADS_NETWORKS"));
  const names = Option.getOrElse(adsNetworks, () => "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
  const named = new Set<Network>();
  for (const name of names.length === 0 ? ["meta"] : names) {
    const network = decodeNetwork(name);
    if (Option.isNone(network)) {
      return yield* InvalidAdsSettings.make({
        reason: `PEAL_ADS_NETWORKS lists ${Network.literals.join(", ")}, separated by commas`,
      });
    }
    named.add(network.value);
  }
  const googleWriteConfig = yield* Config.option(Config.String("PEAL_ADS_GOOGLE_WRITE"));
  const googleWriteRaw = Option.getOrElse(googleWriteConfig, () => "")
    .trim()
    .toLowerCase();

  const googleWrite = googleWriteRaw === "on" || googleWriteRaw === "true";
  const overrides: Partial<Record<Network, Mode>> = {};
  for (const network of Network.literals) {
    const raw = named.has(network) ? mode.value : "off";
    overrides[network] = network === "google" && raw === "spend" && !googleWrite ? "read" : raw;
  }
  return modesOf(overrides);
});

/**
 * The modes, read once when the server starts: a setting that does not
 * parse stops it. Every Layer below reads this one value.
 */
export class AdsModes extends Context.Service<AdsModes, { readonly modes: Modes }>()(
  "Peal/Ads/AdsModes",
) {}

/** The modes from the settings; a setting that does not parse stops the server. */
export const AdsModesFromConfig = Layer.effect(
  AdsModes,
  Effect.map(modesConfig, (modes) => AdsModes.of({ modes })),
).pipe(Layer.orDie);

/** The modes as a test or the local entry gives them. */
export const fixedModes = (modes: Partial<Modes> = allOff) =>
  Layer.succeed(AdsModes, AdsModes.of({ modes: modesOf(modes) }));

/** The model's `Settings`, which the placement reads before the step that spends. */
export const SettingsLive = Layer.effect(
  Settings,
  Effect.map(AdsModes, ({ modes }) => Settings.of({ modes: Effect.succeed(modes) })),
);

/** The model's `Operator` middleware: provides the operator's modes to every command that lists it. */
export const OperatorLive = Layer.effect(
  Operator,
  Effect.map(
    AdsModes,
    ({ modes }) =>
      (effect) =>
        Effect.provideService(effect, CurrentModes, modes),
  ),
);
