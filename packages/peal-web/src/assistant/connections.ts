import { Cause, Exit, Match, Option, Predicate, Schema } from "effect";
import { addressOf as modelAddressOf } from "peal-domain-assistant/Provider/Address";
import type { AddressProblem } from "peal-domain-assistant/Provider/Address";

import {
  defaultAddressOf,
  isAnotherProvider,
  providerOrder,
  sandboxAddressOf,
} from "#assistant/provider-catalogue.ts";
import type { ProviderId } from "#assistant/provider-catalogue.ts";

export {
  hasFixedAddress,
  sandboxAddressOf,
} from "#assistant/provider-catalogue.ts";

/**
 * A provider the workspace connected, as the assistant model's `Providers`
 * view reads it: its address, never its key (the server keeps that,
 * sealed for the workspace, the provider and that exact address).
 */
export interface SavedConnection {
  readonly baseUrl: string;
  readonly provider: ProviderId;
}

/** The workspace's connections, in the settings' order. */
export const connectionsOf = (
  connections: Readonly<Record<string, { readonly address: string }>>
): readonly SavedConnection[] =>
  providerOrder.flatMap((provider) => {
    const connection = connections[provider];

    return connection === undefined
      ? []
      : [{ baseUrl: connection.address, provider }];
  });

/** What the provider's form holds: which provider, its address, a key typed or not. */
export interface ConnectionDraft {
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly provider: ProviderId;
}

/**
 * The form for a connection the workspace has, or for a new one of this
 * provider, at its own address.
 */
export const draftOf = (
  saved: SavedConnection | null,
  provider: ProviderId
): ConnectionDraft => ({
  apiKey: "",
  baseUrl: saved?.baseUrl ?? defaultAddressOf(provider) ?? "",
  provider: saved?.provider ?? provider,
});

/** The form once the member picks another provider: its own address. */
export const providerChosen = (
  draft: ConnectionDraft,
  provider: ProviderId
): ConnectionDraft => ({
  ...draft,
  baseUrl: defaultAddressOf(provider) ?? "",
  provider,
});

// The address as the model keeps it, for comparing two: none for what is
// not an address yet.
const keptAddressOf = (text: string): string | null =>
  URL.parse(text.trim())?.href.replace(/\/+$/u, "") ?? null;

/** Whether an address is the provider's own, which a row then leaves unsaid. */
export const isOwnAddress = (
  provider: ProviderId,
  address: string
): boolean => {
  const own = defaultAddressOf(provider);

  return own !== null && keptAddressOf(own) === keptAddressOf(address);
};

/**
 * Why the key must be typed now, or null when the saved one is kept: none
 * is saved, or the address changed (its host or its path), where Peal
 * never sends a key given for the first.
 */
export const keyNeeded = (
  draft: ConnectionDraft,
  saved: SavedConnection | null
): "keyAgain" | "noKey" | null => {
  if (saved === null) {
    return "noKey";
  }

  return keptAddressOf(draft.baseUrl) === keptAddressOf(saved.baseUrl)
    ? null
    : "keyAgain";
};

/** Whether the form can be saved: an address, and a key if needed. */
export const isSavable = (
  draft: ConnectionDraft,
  saved: SavedConnection | null
): boolean =>
  draft.baseUrl.trim() !== "" &&
  (draft.apiKey.trim() !== "" || keyNeeded(draft, saved) === null);

/** Whether the provider is one the member names by its address alone. */
export const typesItsAddress = (provider: ProviderId): boolean =>
  isAnotherProvider(provider);

/** Whether an address is the provider's sandbox. */
export const isSandboxAddress = (
  provider: ProviderId,
  address: string
): boolean => {
  const sandbox = sandboxAddressOf(provider);

  return sandbox !== null && keptAddressOf(sandbox) === keptAddressOf(address);
};

/**
 * The form once the member picks the sandbox or production: the sandbox's
 * address, or the provider's own.
 */
export const sandboxChosen = (
  draft: ConnectionDraft,
  sandbox: boolean
): ConnectionDraft => ({
  ...draft,
  baseUrl:
    (sandbox
      ? sandboxAddressOf(draft.provider)
      : defaultAddressOf(draft.provider)) ?? draft.baseUrl,
});

/** What a save sends: the address as the model keeps it, and the key when typed. */
export interface ConnectionRequest {
  /** The address, as the model's own rules write it. */
  readonly address: string;
  /** The key typed, trimmed; null keeps the saved one. */
  readonly key: string | null;
  readonly provider: ProviderId;
}

/** The message of `Assistant.connections.errors` that says why. */
export type ConnectionErrorKey =
  | "credentials"
  | "fixedAddress"
  | "forbidden"
  | "generic"
  | "keyRequired"
  | "malformed"
  | "notConfigured"
  | "notHttps"
  | "notPublic"
  | "queryOrFragment"
  | "tooLong"
  | "unknownHost";

const problemKeys: Readonly<Record<AddressProblem, ConnectionErrorKey>> = {
  credentials: "credentials",
  fixedAddress: "fixedAddress",
  invalid: "malformed",
  missing: "malformed",
  notHttps: "notHttps",
  port: "notHttps",
  query: "queryOrFragment",
  tooLong: "tooLong",
};

/**
 * The request a save sends, by the model's own address rules (so the
 * member hears before anything is sent), or why the address is refused.
 */
export const connectionRequestOf = (
  draft: ConnectionDraft
):
  | { readonly _tag: "Refused"; readonly key: ConnectionErrorKey }
  | { readonly _tag: "Request"; readonly request: ConnectionRequest } => {
  const typed = draft.baseUrl.trim();

  const address = modelAddressOf(
    draft.provider,
    isOwnAddress(draft.provider, typed) ? null : typed
  );

  if (address._tag === "Problem") {
    return { _tag: "Refused", key: problemKeys[address.problem] };
  }

  // A pasted key comes with spaces, which no key holds.
  const key = draft.apiKey.trim();

  return {
    _tag: "Request",
    request: {
      address: address.address,
      key: key === "" ? null : key,
      provider: draft.provider,
    },
  };
};

const ConnectionFailureSchema = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal("AddressRejected"),
    problem: Schema.Literals([
      "missing",
      "invalid",
      "notHttps",
      "port",
      "credentials",
      "query",
      "tooLong",
      "fixedAddress",
    ]),
  }),
  // The server's outbound guard, before the key is sealed.
  Schema.Struct({
    _tag: Schema.Literal("AddressRefused"),
    reason: Schema.Literals(["notPublic", "unknownHost"]),
  }),
  Schema.Struct({
    _tag: Schema.Literals([
      "KeyRequired",
      "KeysNotConfigured",
      "MissingPermission",
      "ImpersonationRefused",
    ]),
  }),
]);

/** A refusal of the model or of the key route that the form words. */
export type ConnectionFailure = typeof ConnectionFailureSchema.Type;

const decodeFailure = Schema.decodeUnknownOption(ConnectionFailureSchema);

/**
 * The refusal a failed save or removal ended with: the model's, or the
 * key route's answer (`KeyRefused`); none for anything else.
 */
export const connectionFailureOf = <A, E>(
  exit: Exit.Exit<A, E>
): Option.Option<ConnectionFailure> => {
  if (Exit.isSuccess(exit)) {
    return Option.none();
  }

  const failure = Option.getOrNull(Cause.findErrorOption(exit.cause));

  return decodeFailure(
    Predicate.isTagged(failure, "KeyRefused") &&
      Predicate.hasProperty(failure, "answer")
      ? failure.answer
      : failure
  );
};

const keyOf = (known: ConnectionFailure): ConnectionErrorKey =>
  Match.valueTags(known, {
    AddressRefused: ({ reason }): ConnectionErrorKey => reason,
    AddressRejected: ({ problem }) => problemKeys[problem],
    ImpersonationRefused: (): ConnectionErrorKey => "forbidden",
    KeyRequired: (): ConnectionErrorKey => "keyRequired",
    KeysNotConfigured: (): ConnectionErrorKey => "notConfigured",
    MissingPermission: (): ConnectionErrorKey => "forbidden",
  });

/** Why a save or a removal failed, in `Assistant.connections.errors`. */
export const connectionErrorKey = (
  failure: Option.Option<ConnectionFailure>
): ConnectionErrorKey =>
  Option.match(failure, {
    onNone: (): ConnectionErrorKey => "generic",
    onSome: keyOf,
  });
