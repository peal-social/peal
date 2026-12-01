import { Cause, Exit, Option, Schema } from "effect";

import type { SavedConnection } from "#assistant/connections.ts";
import {
  capabilityOrder,
  modelsFor,
  offers,
  providerOrder,
} from "#assistant/provider-catalogue.ts";
import type { ProviderId, Use } from "#assistant/provider-catalogue.ts";

/** What a use is on: the workspace's provider and its model, or neither. */
export interface UseChoice {
  readonly capability: Use;
  readonly model: string | null;
  readonly provider: ProviderId | null;
  /** Whether this server has a model of its own for the use. */
  readonly serverModel: boolean;
}

/**
 * Whether this server writes or draws with a model of its own when the
 * workspace chose none: text (`PEAL_AI_PROVIDER`) and images
 * (`PEAL_AI_IMAGE_PROVIDER`), never the other uses. The server does not
 * say whether it has them set (MIGRATION.md in this folder), so a row
 * offers "This server's model" for those two.
 */
export const serverModelFor = (use: Use): boolean =>
  use === "text" || use === "image";

/** Each use's choice, in the settings' order, from the `Providers` view's `choices`. */
export const choicesOf = (
  choices: Readonly<
    Record<string, { readonly model: string; readonly provider: ProviderId }>
  >
): readonly UseChoice[] =>
  capabilityOrder.map((capability) => {
    const chosen = choices[capability];

    return {
      capability,
      model: chosen?.model ?? null,
      provider: chosen?.provider ?? null,
      serverModel: serverModelFor(capability),
    };
  });

/**
 * The providers a use's select offers: those the workspace connected that
 * offer it, in the settings' order.
 */
export const providerChoicesFor = (
  capability: Use,
  connections: readonly SavedConnection[]
): readonly ProviderId[] =>
  providerOrder.filter(
    (provider) =>
      offers(provider, capability) &&
      connections.some((connection) => connection.provider === provider)
  );

/**
 * The model a use starts with once its provider is chosen: the one it
 * had there, else the first the catalogue suggests; null when the
 * catalogue suggests none, and the member types one.
 */
export const startingModelOf = (
  provider: ProviderId,
  capability: Use,
  before: {
    readonly model: string | null;
    readonly provider: ProviderId | null;
  }
): string | null =>
  before.provider === provider && before.model !== null
    ? before.model
    : (modelsFor(provider, capability)[0] ?? null);

/** Whether the model is one the catalogue suggests, so its select shows it. */
export const isSuggested = (
  provider: ProviderId,
  capability: Use,
  model: string
): boolean => modelsFor(provider, capability).includes(model.trim());

/** The message of `Assistant.models.errors` that says why. */
export type ModelErrorKey =
  | "forbidden"
  | "generic"
  | "notConnected"
  | "notOffered";

const ModelFailureSchema = Schema.Struct({
  _tag: Schema.Literals([
    "ProviderNotConnected",
    "UseNotOffered",
    "MissingPermission",
    "ImpersonationRefused",
  ]),
});

/** A refusal of a choice that the row words. */
export type ModelFailure = typeof ModelFailureSchema.Type;

const decodeFailure = Schema.decodeUnknownOption(ModelFailureSchema);

/** The refusal a failed choice ended with; none for anything else. */
export const modelFailureOf = <A, E>(
  exit: Exit.Exit<A, E>
): Option.Option<ModelFailure> =>
  Exit.isSuccess(exit)
    ? Option.none()
    : decodeFailure(Option.getOrNull(Cause.findErrorOption(exit.cause)));

const keys: Readonly<Record<ModelFailure["_tag"], ModelErrorKey>> = {
  ImpersonationRefused: "forbidden",
  MissingPermission: "forbidden",
  ProviderNotConnected: "notConnected",
  UseNotOffered: "notOffered",
};

/** Why a choice failed, in `Assistant.models.errors`. */
export const modelErrorKey = (
  failure: Option.Option<ModelFailure>
): ModelErrorKey =>
  Option.match(failure, {
    onNone: (): ModelErrorKey => "generic",
    onSome: ({ _tag }) => keys[_tag],
  });
