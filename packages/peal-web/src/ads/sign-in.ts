import { Effect, Option, Schema } from "effect";
import { AccountStatus } from "peal-domain-ads/AdAccount/AccountStatus";
import { Network } from "peal-domain-ads/Network";
import type { Network as NetworkType } from "peal-domain-ads/Network";
import type { RouteRefused } from "#api/server-route.ts";
import { callRoute } from "#api/server-route.ts";
import { BrowserStorage } from "#browser/storage.ts";
import type { Translator } from "#i18n/translator.ts";
import type { AdsError } from "./errors.ts";

// Pending ad network sign-in remembered in sessionStorage between redirecting
// to Meta/Google and returning to `/connect/ads/:network/callback`.
const storageKey = "peal.ads.pending-sign-in";

const PendingAdSignInSchema = Schema.Struct({
  network: Network,
  workspaceId: Schema.String,
});

export type PendingAdSignIn = typeof PendingAdSignInSchema.Type;

const decodePending = Schema.decodeUnknownOption(Schema.fromJsonString(PendingAdSignInSchema));
const encodePending = Schema.encodeEffect(Schema.fromJsonString(PendingAdSignInSchema));

/** Remembers the ad sign-in about to leave for the ad network via `BrowserStorage`. */
export const rememberAdSignInEffect = (
  pending: PendingAdSignIn,
): Effect.Effect<void, never, BrowserStorage> =>
  Effect.gen(function* remember() {
    const { session } = yield* BrowserStorage;

    yield* encodePending(pending).pipe(
      Effect.flatMap((json) => session.set(storageKey, json)),
      Effect.ignore,
    );
  });

/** The workspace of the sign-in this tab started for `network`, or null. */
export const pendingAdWorkspaceEffect = (
  network: NetworkType,
): Effect.Effect<string | null, never, BrowserStorage> =>
  Effect.gen(function* readPending() {
    const { session } = yield* BrowserStorage;
    const raw = yield* session.get(storageKey).pipe(Effect.orElseSucceed(() => undefined));

    return Option.fromUndefinedOr(raw).pipe(
      Option.flatMap(decodePending),
      Option.filter((pending) => pending.network === network),
      Option.map(({ workspaceId }) => workspaceId),
      Option.getOrNull,
    );
  });

/** Forgets the pending ad sign-in once the callback finishes. */
export const forgetAdSignInEffect: Effect.Effect<void, never, BrowserStorage> = Effect.gen(
  function* forget() {
    const { session } = yield* BrowserStorage;

    yield* session.remove(storageKey).pipe(Effect.ignore);
  },
);

/** An ad account a sign-in reaches. */
export const OfferedAdAccountSchema = Schema.Struct({
  connectable: Schema.Boolean,
  currency: Schema.String,
  name: Schema.String,
  networkAccountId: Schema.String,
  status: AccountStatus,
  timeZone: Schema.NullOr(Schema.String),
});

export type OfferedAdAccount = typeof OfferedAdAccountSchema.Type;

export const AdListingSchema = Schema.Struct({
  accounts: Schema.Array(OfferedAdAccountSchema),
  selection: Schema.String,
});

export type AdListing = typeof AdListingSchema.Type;

const pathOf = (network: NetworkType, step = "") => `/api/v1/ads/connect/${network}${step}`;

/** Starts an ad network OAuth sign-in and returns the redirect URL. */
export const startAdSignIn = (workspaceId: string, network: NetworkType) =>
  callRoute(
    { body: {}, path: pathOf(network), workspaceId },
    Schema.Struct({ url: Schema.String }),
  ).pipe(Effect.map(({ url }) => url));

/** Removes an ad network sign-in and disconnects its accounts. */
export const removeAdSignIn = (workspaceId: string, signInId: string) =>
  callRoute(
    {
      body: {},
      path: `/api/v1/ads/sign-ins/${encodeURIComponent(signInId)}/remove`,
      workspaceId,
    },
    Schema.Struct({ adAccountIds: Schema.Array(Schema.String) }),
  );

/** Sends the ad network callback parameters to the server and returns offered accounts. */
export const completeAdSignIn = (
  workspaceId: string,
  network: NetworkType,
  returned: {
    readonly code?: string;
    readonly error?: string;
    readonly state: string;
  },
) =>
  callRoute(
    {
      body: {
        ...(returned.code === undefined ? {} : { code: returned.code }),
        ...(returned.error === undefined ? {} : { error: returned.error }),
        state: returned.state,
      },
      path: pathOf(network, "/callback"),
      workspaceId,
    },
    AdListingSchema,
  );

/** Connects the ad accounts selected from a sign-in listing. */
export const connectAdAccounts = (
  workspaceId: string,
  network: NetworkType,
  request: { readonly picked: readonly string[]; readonly selection: string },
) =>
  callRoute(
    {
      body: { picked: request.picked, selection: request.selection },
      path: pathOf(network, "/accounts"),
      workspaceId,
    },
    Schema.Struct({ adAccountIds: Schema.Array(Schema.String) }),
  );

const signInReasons = new Map<string, "denied" | "expired">([
  ["expired", "expired"],
  ["notYours", "expired"],
  ["refused", "denied"],
]);

/** Maps a route refusal from an ad sign-in route to an Ads.errors key. */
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

/** Formats an ad sign-in route refusal into localized copy, supplying required ICU arguments. */
export const formatAdSignInError = (tr: Translator, refused: RouteRefused): string => {
  const err = signInErrorOf(refused);

  switch (err.key) {
    case "signInFailed": {
      return tr.t("Ads.errors.signInFailed", { reason: err.reason });
    }

    case "networkUnavailable": {
      return tr.t("Ads.errors.networkUnavailable", { seconds: 0, wait: "other" });
    }

    default: {
      return tr.has(`Ads.errors.${err.key}`)
        ? tr.t(`Ads.errors.${err.key}`)
        : tr.t("Ads.errors.unknown");
    }
  }
};
