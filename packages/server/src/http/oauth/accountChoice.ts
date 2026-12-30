import { AdNetwork, Iso4217Currency } from "@peal/shared/Ads";
import { SocialLoginKind, SocialPlatform } from "@peal/shared/Platforms";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { decryptSecret, encryptSecret, TokenVaultError } from "../../auth/TokenVault.ts";
import type {
  OAuthConnectStateRecord,
  OperationalStore,
  OperationalStoreError,
} from "../../db/OperationalStore.ts";
import { randomTokenHex } from "../HttpHelpers.ts";
import { OAUTH_STATE_TTL_MS } from "./descriptors.ts";

const ACCOUNT_CHOICE_STATE_PREFIX = "ost_choice_";

const SocialCandidate = Schema.Struct({
  displayName: Schema.String,
  effectiveAccessToken: Schema.optionalKey(Schema.String),
  externalAccountId: Schema.NonEmptyString,
  handle: Schema.String,
  providerUserId: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const AdCandidate = Schema.Struct({
  currency: Schema.optionalKey(Iso4217Currency),
  displayName: Schema.String,
  externalAccountId: Schema.NonEmptyString,
  loginCustomerId: Schema.optionalKey(Schema.NonEmptyString),
  managerDisplayName: Schema.optionalKey(Schema.String),
  providerUserId: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

/** What a social sign-in brought back, before anyone says which of its Pages to connect. */
export const SocialGrant = Schema.Struct({
  accessToken: Schema.String,
  expiresAtMs: Schema.NullOr(Schema.Finite),
  isLongLivedMetaToken: Schema.Boolean,
  loginKind: Schema.NullOr(SocialLoginKind),
  oauthClientId: Schema.NullOr(Schema.String),
  refreshToken: Schema.NullOr(Schema.String),
  scopes: Schema.String,
});
export type SocialGrant = typeof SocialGrant.Type;

/** What an ads sign-in brought back, before anyone says which of its ad accounts to connect. */
export const AdGrant = Schema.Struct({
  accessToken: Schema.String,
  expiresAtMs: Schema.NullOr(Schema.Finite),
  refreshToken: Schema.NullOr(Schema.String),
  scopes: Schema.optionalKey(Schema.String),
  tiktokAdvertiserIds: Schema.Array(Schema.String),
});
export type AdGrant = typeof AdGrant.Type;

const PendingAccountChoice = Schema.Union([
  Schema.Struct({
    candidates: Schema.Array(SocialCandidate),
    grant: SocialGrant,
    kind: Schema.tag("social"),
    provider: SocialPlatform,
  }),
  Schema.Struct({
    candidates: Schema.Array(AdCandidate),
    grant: AdGrant,
    kind: Schema.tag("ad"),
    provider: AdNetwork,
  }),
]);
export type PendingAccountChoice = typeof PendingAccountChoice.Type;

const PendingAccountChoiceJson = Schema.fromJsonString(PendingAccountChoice);

export interface OpenAccountChoice {
  readonly pending: PendingAccountChoice;
  readonly record: OAuthConnectStateRecord;
}

interface AccountChoiceServices {
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly store: OperationalStore["Service"];
}

/**
 * Keeps a sign-in that reaches several accounts until the person picks one. The tokens are encrypted,
 * and the row expires and is used up like the state of the sign-in it follows.
 */
export const saveAccountChoice = (
  { encryptionKey, store }: AccountChoiceServices,
  {
    pending,
    signIn,
  }: { readonly pending: PendingAccountChoice; readonly signIn: OAuthConnectStateRecord },
): Effect.Effect<string, OperationalStoreError | TokenVaultError> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const state = `${ACCOUNT_CHOICE_STATE_PREFIX}${randomTokenHex(24)}`;
    const sealed = yield* Schema.encodeEffect(PendingAccountChoiceJson)(pending).pipe(
      Effect.mapError(() => new TokenVaultError({ reason: "The accounts could not be encoded" })),
      Effect.flatMap((json) => encryptSecret(Redacted.value(encryptionKey), json)),
    );

    yield* store.saveOAuthState({
      ...signIn,
      codeVerifier: sealed,
      expiresAtMs: nowMs + OAUTH_STATE_TTL_MS,
      state,
    });

    return state;
  });

/** The choice a browser's state cookie opens, or `null` when it is unknown, expired or used up. */
export const readAccountChoice = (
  { encryptionKey, store }: AccountChoiceServices,
  state: string | null,
): Effect.Effect<OpenAccountChoice | null, OperationalStoreError> =>
  Effect.gen(function* () {
    if (state === null || !state.startsWith(ACCOUNT_CHOICE_STATE_PREFIX)) {
      return null;
    }

    const record = yield* store.peekOAuthState(state);
    if (record === null) {
      return null;
    }

    const maybePending = yield* decryptSecret(
      Redacted.value(encryptionKey),
      record.codeVerifier,
    ).pipe(Effect.flatMap(Schema.decodeEffect(PendingAccountChoiceJson)), Effect.option);

    return Option.match(maybePending, {
      onNone: () => null,
      onSome: (pending) => ({ pending, record }),
    });
  });
