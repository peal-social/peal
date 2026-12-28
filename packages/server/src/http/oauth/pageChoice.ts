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

const PAGE_CHOICE_STATE_PREFIX = "ost_choice_";

const PageCandidate = Schema.Struct({
  displayName: Schema.String,
  effectiveAccessToken: Schema.optionalKey(Schema.String),
  externalAccountId: Schema.NonEmptyString,
  handle: Schema.String,
  providerUserId: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

/** What a sign-in brought back, before anyone says which of its Pages to connect. */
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

const PendingPageChoice = Schema.Struct({
  candidates: Schema.Array(PageCandidate),
  grant: SocialGrant,
});
type PendingPageChoice = typeof PendingPageChoice.Type;

const PendingPageChoiceJson = Schema.fromJsonString(PendingPageChoice);

export interface OpenPageChoice extends PendingPageChoice {
  readonly platform: SocialPlatform;
  readonly record: OAuthConnectStateRecord;
}

interface PageChoiceServices {
  readonly encryptionKey: Redacted.Redacted<string>;
  readonly store: OperationalStore["Service"];
}

/**
 * Keeps a sign-in that reaches several Pages until the person picks one. The tokens are encrypted,
 * and the row expires and is used up like the state of the sign-in it follows.
 */
export const savePageChoice = (
  { encryptionKey, store }: PageChoiceServices,
  {
    pending,
    signIn,
  }: { readonly pending: PendingPageChoice; readonly signIn: OAuthConnectStateRecord },
): Effect.Effect<string, OperationalStoreError | TokenVaultError> =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const state = `${PAGE_CHOICE_STATE_PREFIX}${randomTokenHex(24)}`;
    const sealed = yield* Schema.encodeEffect(PendingPageChoiceJson)(pending).pipe(
      Effect.mapError(() => new TokenVaultError({ reason: "The Pages could not be encoded" })),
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
export const readPageChoice = (
  { encryptionKey, store }: PageChoiceServices,
  state: string | null,
): Effect.Effect<OpenPageChoice | null, OperationalStoreError> =>
  Effect.gen(function* () {
    if (state === null || !state.startsWith(PAGE_CHOICE_STATE_PREFIX)) {
      return null;
    }

    const record = yield* store.peekOAuthState(state);
    const maybePlatform = Schema.decodeUnknownOption(SocialPlatform)(record?.provider);
    if (record === null || record.kind !== "social" || Option.isNone(maybePlatform)) {
      return null;
    }

    const maybePending = yield* decryptSecret(
      Redacted.value(encryptionKey),
      record.codeVerifier,
    ).pipe(Effect.flatMap(Schema.decodeEffect(PendingPageChoiceJson)), Effect.option);

    return Option.match(maybePending, {
      onNone: () => null,
      onSome: (pending) => ({ ...pending, platform: maybePlatform.value, record }),
    });
  });
