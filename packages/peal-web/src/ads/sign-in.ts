import { Effect, Option, Schema } from "effect";
import { AccountStatus } from "peal-domain-ads/AdAccount/AccountStatus";
import { Network } from "peal-domain-ads/Network";

import type { RouteRefused } from "#api/server-route.ts";
import { callRoute } from "#api/server-route.ts";

import type { AdsError } from "./errors.ts";

// Connecting ad accounts goes through a sign-in at the ad network, which
// the server's routes carry (`/api/v1/ads/connect/<network>`): leaving
// for the network, the callback, and the accounts picked. The network
// sends the browser back to one page for every workspace, so the tab
// remembers which workspace it started in; the server checks the sign-in
// is this member's, in this workspace, at every step either way.

const storageKey = "peal.ads.pending-sign-in";

const PendingSchema = Schema.Struct({
  network: Network,
  workspaceId: Schema.String,
});

export type PendingAdSignIn = typeof PendingSchema.Type;

const decodePending = Schema.decodeUnknownOption(
  Schema.fromJsonString(PendingSchema)
);

const storage = (): Option.Option<Storage> => {
  try {
    return Option.some(globalThis.sessionStorage);
  } catch {
    // Storage the browser refuses (some private modes) remembers nothing.
    return Option.none();
  }
};

/** Remembers the sign-in about to leave for the ad network. */
export const rememberAdSignIn = (pending: PendingAdSignIn): void => {
  for (const tab of Option.toArray(storage())) {
    tab.setItem(storageKey, JSON.stringify(pending));
  }
};

/** The workspace of the sign-in this tab started at the network, or null when it started none. */
export const pendingAdWorkspace = (network: Network): string | null =>
  storage().pipe(
    Option.flatMap((tab) => Option.fromNullOr(tab.getItem(storageKey))),
    Option.flatMap(decodePending),
    Option.filter((pending) => pending.network === network),
    Option.map(({ workspaceId }) => workspaceId),
    Option.getOrNull
  );

/** Forgets the sign-in once the network sent the member back. */
export const forgetAdSignIn = (): void => {
  for (const tab of Option.toArray(storage())) {
    tab.removeItem(storageKey);
  }
};

/** What an ad network adds to the callback page's address. */
export const AdSignInCallbackSchema = Schema.Struct({
  code: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
  state: Schema.String,
});

export type AdSignInCallback = typeof AdSignInCallbackSchema.Type;

/** An ad account a sign-in reaches. `connectable` is false where the network gives no time zone Peal counts in. */
const OfferedSchema = Schema.Struct({
  connectable: Schema.Boolean,
  currency: Schema.String,
  name: Schema.String,
  networkAccountId: Schema.String,
  status: AccountStatus,
  timeZone: Schema.NullOr(Schema.String),
});

export type OfferedAdAccount = typeof OfferedSchema.Type;

const ListingSchema = Schema.Struct({
  accounts: Schema.Array(OfferedSchema),
  selection: Schema.String,
});

export type AdListing = typeof ListingSchema.Type;

const pathOf = (network: Network, step = "") =>
  `/api/v1/ads/connect/${network}${step}`;

/** Where to send the browser to sign in to the network for the workspace. */
export const startAdSignIn = (workspaceId: string, network: Network) =>
  Effect.gen(function* started() {
    const answer = yield* callRoute(
      { body: {}, path: pathOf(network), workspaceId },
      Schema.Struct({ url: Schema.String })
    );

    return answer.url;
  });

/**
 * Removes a sign-in, as the docs promise: the server disconnects each ad
 * account it connected (refused while one of their boosts runs), then
 * forgets the sign-in and its token.
 */
export const removeAdSignIn = (workspaceId: string, signInId: string) =>
  callRoute(
    {
      body: {},
      path: `/api/v1/ads/sign-ins/${encodeURIComponent(signInId)}/remove`,
      workspaceId,
    },
    Schema.Struct({ adAccountIds: Schema.Array(Schema.String) })
  );

/** Hands what the network sent back to the server, answering the accounts the sign-in reaches. */
export const completeAdSignIn = (
  workspaceId: string,
  network: Network,
  returned: AdSignInCallback
) =>
  callRoute(
    { body: { ...returned }, path: pathOf(network, "/callback"), workspaceId },
    ListingSchema
  );

/** Connects the accounts picked from a sign-in's listing. */
export const connectAdAccounts = (
  workspaceId: string,
  network: Network,
  request: { readonly selection: string; readonly picked: readonly string[] }
) =>
  callRoute(
    {
      body: { picked: request.picked, selection: request.selection },
      path: pathOf(network, "/accounts"),
      workspaceId,
    },
    Schema.Struct({ adAccountIds: Schema.Array(Schema.String) })
  );

// The server's reasons a sign-in failed, as the catalogue words them.
const signInReasons = new Map<string, "denied" | "expired">([
  ["refused", "denied"],
  ["expired", "expired"],
  ["notYours", "expired"],
]);

/** Why a step of the sign-in failed, as the Ads.errors catalogue explains it. */
export const signInErrorOf = (refused: RouteRefused): AdsError => {
  switch (refused.kind) {
    case "SignInFailed": {
      return {
        key: "signInFailed",
        reason: signInReasons.get(refused.reason ?? "") ?? "other",
      };
    }

    case "AdsUnavailable":
    case "NetworkNotConnectable": {
      return { key: "adsUnavailable" };
    }

    case "MissingPermission":
    case "PersonRequired": {
      return { key: "forbidden" };
    }

    case "ListingLimited": {
      return { key: "listingLimited" };
    }

    case "NotOffered": {
      return { key: "accountNotFound" };
    }

    case "NetworkUnavailable": {
      return { key: "networkUnavailable" };
    }

    case "BoostsRunning": {
      return { key: "boostsRunning" };
    }

    default: {
      return { key: "unknown" };
    }
  }
};

/** A step's failure, explained; no refusal of the route (the server down) is unknown. */
export const explainSignIn = (failure: RouteRefused | undefined): AdsError =>
  failure === undefined ? { key: "unknown" } : signInErrorOf(failure);
