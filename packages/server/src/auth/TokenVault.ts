import type { AdNetwork } from "@peal/shared/Ads";
import type { SocialPlatform } from "@peal/shared/Platforms";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { AdCredentials } from "../adapters/ads/AdAdapter.ts";
import { AdAdapterError, AdCredentialStore } from "../adapters/ads/AdAdapter.ts";
import type { SocialCredentials } from "../adapters/social/SocialAdapter.ts";
import { SocialAdapterError } from "../adapters/social/SocialAdapter.ts";
import { ServerConfig } from "../config/ServerConfig.ts";
import type {
  ConnectedToken,
  ConnectTokenOutcome,
  EncryptedOAuthTokenRecord,
  OperationalStoreError,
  SocialServerScope,
} from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";
import { isAdNetwork, isSocialPlatform } from "../shared/ServerHelpers.ts";

export class TokenVaultError extends Schema.TaggedError<
  TokenVaultError,
  { readonly brand: unique symbol }
>()("TokenVaultError", {
  reason: Schema.String,
}) {}

const asVaultError = (error: OperationalStoreError | TokenVaultError): TokenVaultError =>
  error._tag === "TokenVaultError" ? error : new TokenVaultError({ reason: error.reason });

/**
 * Distinguishes permanent credential absence/mismatch/corruption errors from transient
 * backing-store failures (e.g. Postgres connection reset or timeout) so workers retry
 * store blips instead of falsely disconnecting healthy social accounts.
 */
export const isPermanentVaultCredentialError = (error: TokenVaultError): boolean =>
  error.reason.startsWith("No encrypted social credentials found") ||
  error.reason.startsWith("No encrypted ad credentials found") ||
  error.reason.includes("does not belong to workspace") ||
  error.reason.includes(", expected ") ||
  error.reason.startsWith("Unknown social platform") ||
  error.reason.startsWith("Unknown ad network") ||
  error.reason.startsWith("AES-256-GCM decrypt failed");

const ENVELOPE_PREFIX = "v1:";
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();
const aesKeyCache = new Map<string, Promise<CryptoKey>>();
const MAX_AES_KEY_CACHE = 16;

const bytesToBase64 = (bytes: Uint8Array): string =>
  Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64");

const base64ToBytes = (encoded: string): Uint8Array<ArrayBuffer> => {
  const buf = Buffer.from(encoded, "base64");
  if (buf.toString("base64") !== encoded) {
    throw new Error("Malformed base64 encoding");
  }
  const out = new Uint8Array(new ArrayBuffer(buf.byteLength));
  out.set(buf);

  return out;
};

const deriveAesKey = (masterSecret: string): Promise<CryptoKey> => {
  const cached = aesKeyCache.get(masterSecret);

  if (cached !== undefined) {
    return cached;
  }

  const keyPromise = globalThis.crypto.subtle
    .digest("SHA-256", utf8Encoder.encode(masterSecret))
    .then((digest) =>
      globalThis.crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, [
        "encrypt",
        "decrypt",
      ]),
    );

  if (aesKeyCache.size >= MAX_AES_KEY_CACHE) {
    aesKeyCache.clear();
  }

  aesKeyCache.set(masterSecret, keyPromise);

  return keyPromise;
};

/**
 * Encrypts a plaintext secret using AES-256-GCM with a random 96-bit IV (`v1:<iv_b64>.<ct_b64>`).
 */
export const encryptSecret = (
  masterSecret: string,
  plaintext: string,
): Effect.Effect<string, TokenVaultError> =>
  Effect.tryPromise({
    catch: (error) =>
      new TokenVaultError({ reason: `AES-256-GCM encrypt failed: ${String(error)}` }),
    try: async () => {
      const key = await deriveAesKey(masterSecret);
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const cipher = await globalThis.crypto.subtle.encrypt(
        { iv, name: "AES-GCM" },
        key,
        utf8Encoder.encode(plaintext),
      );

      return `${ENVELOPE_PREFIX}${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(cipher))}`;
    },
  });

/**
 * Decrypts a `v1:<iv_b64>.<ct_b64>` AES-256-GCM envelope. Fails closed on tampering or wrong key.
 */
export const decryptSecret = (
  masterSecret: string,
  envelope: string,
): Effect.Effect<string, TokenVaultError> =>
  Effect.tryPromise({
    catch: (error) =>
      new TokenVaultError({ reason: `AES-256-GCM decrypt failed: ${String(error)}` }),
    try: async () => {
      if (!envelope.startsWith(ENVELOPE_PREFIX)) {
        throw new Error("Unsupported ciphertext envelope version");
      }

      const dotIndex = envelope.indexOf(".", ENVELOPE_PREFIX.length);

      if (dotIndex === -1 || envelope.indexOf(".", dotIndex + 1) !== -1) {
        throw new Error("Malformed AES-256-GCM envelope");
      }

      const ivB64 = envelope.slice(ENVELOPE_PREFIX.length, dotIndex);
      const ctB64 = envelope.slice(dotIndex + 1);
      const key = await deriveAesKey(masterSecret);
      const plain = await globalThis.crypto.subtle.decrypt(
        { iv: base64ToBytes(ivB64), name: "AES-GCM" },
        key,
        base64ToBytes(ctB64),
      );

      return utf8Decoder.decode(plain);
    },
  });

export interface StoredSocialCredential {
  readonly accountRefId: string;
  readonly credentials: SocialCredentials;
  readonly expiresAtMs: number | null;
  readonly oauthClientId?: string | null;
  /** Over the plan limit: the login is kept, but nothing may publish or sync with it. */
  readonly paused?: boolean;
  readonly platform: SocialPlatform;
  readonly providerUserId?: string | null;
  readonly refreshToken: Redacted.Redacted<string> | null;
  readonly scopes: string;
  readonly workspaceId: string;
  readonly xAnalyticsOptIn: boolean;
}

export interface StoredAdCredential {
  readonly accountRefId: string;
  readonly credentials: AdCredentials;
  readonly expiresAtMs: number | null;
  readonly network: AdNetwork;
  readonly providerUserId?: string | null;
  readonly refreshToken: Redacted.Redacted<string> | null;
  /** What the network granted. Left out when it never said, and then stored as an empty string. */
  readonly scopes?: string;
  readonly workspaceId: string;
}

export interface StoredByoXAppCredentials {
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
  readonly updatedAtIso: string;
  readonly workspaceId: string;
}

export interface TokenVaultShape {
  /** Stores a newly authorized ad account, reusing the row of one the workspace already has. */
  readonly connectAdCredential: (
    input: StoredAdCredential,
  ) => Effect.Effect<ConnectedToken, TokenVaultError>;
  /** Like {@link connectAdCredential}, and refuses a new account at the plan's `maxAccounts`. */
  readonly connectSocialCredential: (
    input: StoredSocialCredential,
    maxAccounts: number | null,
  ) => Effect.Effect<ConnectTokenOutcome, TokenVaultError>;
  readonly deleteByoXAppCredentials: (workspaceId: string) => Effect.Effect<void, TokenVaultError>;
  readonly deleteCredential: (
    workspaceId: string,
    accountRefId: string,
  ) => Effect.Effect<void, TokenVaultError>;
  readonly getAdCredential: (
    adAccountId: string,
    expected?: { readonly network?: AdNetwork; readonly workspaceId?: string },
  ) => Effect.Effect<StoredAdCredential, TokenVaultError>;
  readonly getByoXAppCredentials: (
    workspaceId: string,
  ) => Effect.Effect<StoredByoXAppCredentials | null, TokenVaultError>;
  readonly getSocialCredential: (
    socialAccountId: string,
    expected?: { readonly platform?: SocialPlatform; readonly workspaceId?: string },
  ) => Effect.Effect<StoredSocialCredential, TokenVaultError>;
  readonly listWorkspaceAdCredentials: (
    workspaceId: string,
  ) => Effect.Effect<readonly StoredAdCredential[], TokenVaultError>;
  readonly listWorkspaceSocialCredentials: (
    workspaceId: string,
    serverScope?: SocialServerScope,
  ) => Effect.Effect<readonly StoredSocialCredential[], TokenVaultError>;
  /** Replaces an ad credential that is still stored. Returns `false` when it was disconnected. */
  readonly replaceAdCredential: (
    input: StoredAdCredential,
  ) => Effect.Effect<boolean, TokenVaultError>;
  readonly storeAdCredential: (input: StoredAdCredential) => Effect.Effect<void, TokenVaultError>;
  readonly storeByoXAppCredentials: (input: {
    readonly clientId: string;
    readonly clientSecret: Redacted.Redacted<string>;
    readonly workspaceId: string;
  }) => Effect.Effect<void, TokenVaultError>;
  readonly storeSocialCredential: (
    input: StoredSocialCredential,
  ) => Effect.Effect<void, TokenVaultError>;
  readonly updateAdAccountCurrency: (input: {
    readonly workspaceId: string;
    readonly adAccountId: string;
    readonly currency: string;
  }) => Effect.Effect<void, TokenVaultError>;
  readonly updateSocialAccountHandle: (input: {
    readonly workspaceId: string;
    readonly socialAccountId: string;
    readonly handle: string;
  }) => Effect.Effect<void, TokenVaultError>;
  readonly updateXAnalyticsOptIn: (input: {
    readonly workspaceId: string;
    readonly socialAccountId: string;
    readonly enabled: boolean;
  }) => Effect.Effect<void, TokenVaultError>;
}

export class TokenVault extends Context.Service<TokenVault, TokenVaultShape>()("Peal/TokenVault") {}

/**
 * Live AES-256-GCM encrypted OAuth credential vault persisted via `OperationalStore`.
 */
export const TokenVaultLive: Layer.Layer<TokenVault, never, ServerConfig | OperationalStore> =
  Layer.effect(
    TokenVault,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const store = yield* OperationalStore;
      const masterSecret = Redacted.value(config.encryptionKey);

      const decodeSocial = Effect.fn(function* (row: EncryptedOAuthTokenRecord) {
        if (!isSocialPlatform(row.platform)) {
          return yield* new TokenVaultError({
            reason: `Unknown social platform "${row.platform}" in vault`,
          });
        }

        const accessToken = yield* decryptSecret(masterSecret, row.accessTokenCiphertext);
        let refreshToken: Redacted.Redacted<string> | null = null;
        if (row.refreshTokenCiphertext !== null) {
          const decryptedRefresh = yield* decryptSecret(masterSecret, row.refreshTokenCiphertext);
          refreshToken = Redacted.make(decryptedRefresh);
        }

        return {
          accountRefId: row.accountRefId,
          credentials: {
            accessToken: Redacted.make(accessToken),
            externalAccountId: row.externalAccountId,
            handle: row.handle,
            ...(row.serviceUrl !== null ? { serviceUrl: row.serviceUrl } : {}),
          },
          expiresAtMs: row.expiresAtMs,
          oauthClientId: row.oauthClientId ?? null,
          paused: row.paused === true,
          platform: row.platform,
          providerUserId: row.providerUserId ?? null,
          refreshToken,
          scopes: row.scopes,
          workspaceId: row.workspaceId,
          xAnalyticsOptIn: row.xAnalyticsOptIn,
        } satisfies StoredSocialCredential;
      });

      const decodeAd = Effect.fn(function* (row: EncryptedOAuthTokenRecord) {
        if (!isAdNetwork(row.platform)) {
          return yield* new TokenVaultError({
            reason: `Unknown ad network "${row.platform}" in vault`,
          });
        }

        const accessToken = yield* decryptSecret(masterSecret, row.accessTokenCiphertext);
        let refreshToken: Redacted.Redacted<string> | null = null;
        if (row.refreshTokenCiphertext !== null) {
          const decryptedRefresh = yield* decryptSecret(masterSecret, row.refreshTokenCiphertext);
          refreshToken = Redacted.make(decryptedRefresh);
        }

        return {
          accountRefId: row.accountRefId,
          credentials: {
            accessToken: Redacted.make(accessToken),
            ...(row.currency !== null && row.currency !== undefined
              ? { currency: row.currency }
              : {}),
            externalAccountId: row.externalAccountId,
            ...(row.loginCustomerId !== null ? { loginCustomerId: row.loginCustomerId } : {}),
          },
          expiresAtMs: row.expiresAtMs,
          network: row.platform,
          providerUserId: row.providerUserId ?? null,
          refreshToken,
          scopes: row.scopes,
          workspaceId: row.workspaceId,
        } satisfies StoredAdCredential;
      });

      const encryptPair = (
        accessToken: Redacted.Redacted<string>,
        refreshToken: Redacted.Redacted<string> | null,
      ) =>
        Effect.all(
          {
            accessTokenCiphertext: encryptSecret(masterSecret, Redacted.value(accessToken)),
            refreshTokenCiphertext:
              refreshToken !== null
                ? encryptSecret(masterSecret, Redacted.value(refreshToken))
                : Effect.succeed(null),
          },
          { concurrency: 2 },
        );

      const encodeAd = (
        input: StoredAdCredential,
      ): Effect.Effect<EncryptedOAuthTokenRecord, TokenVaultError> =>
        encryptPair(input.credentials.accessToken, input.refreshToken).pipe(
          Effect.map((ciphertexts) => ({
            ...ciphertexts,
            accountKind: "ad" as const,
            accountRefId: input.accountRefId,
            currency: input.credentials.currency ?? null,
            expiresAtMs: input.expiresAtMs,
            externalAccountId: input.credentials.externalAccountId,
            handle: input.credentials.externalAccountId,
            loginCustomerId: input.credentials.loginCustomerId ?? null,
            platform: input.network,
            providerUserId: input.providerUserId ?? null,
            scopes: input.scopes ?? "",
            serviceUrl: null,
            workspaceId: input.workspaceId,
            xAnalyticsOptIn: false,
          })),
        );

      const encodeSocial = (
        input: StoredSocialCredential,
      ): Effect.Effect<EncryptedOAuthTokenRecord, TokenVaultError> =>
        encryptPair(input.credentials.accessToken, input.refreshToken).pipe(
          Effect.map((ciphertexts) => ({
            ...ciphertexts,
            accountKind: "social" as const,
            accountRefId: input.accountRefId,
            expiresAtMs: input.expiresAtMs,
            externalAccountId: input.credentials.externalAccountId,
            handle: input.credentials.handle,
            loginCustomerId: null,
            oauthClientId: input.oauthClientId ?? null,
            platform: input.platform,
            providerUserId: input.providerUserId ?? null,
            scopes: input.scopes,
            serviceUrl: input.credentials.serviceUrl ?? null,
            workspaceId: input.workspaceId,
            xAnalyticsOptIn: input.xAnalyticsOptIn,
          })),
        );

      return {
        connectAdCredential: (input) =>
          encodeAd(input).pipe(
            Effect.flatMap((record) => store.connectEncryptedToken(record, null)),
            Effect.filterOrFail(
              (outcome): outcome is ConnectedToken => outcome._tag === "Connected",
              () => new TokenVaultError({ reason: "Ad account could not be stored" }),
            ),
            Effect.mapError(asVaultError),
          ),

        connectSocialCredential: (input, maxAccounts) =>
          encodeSocial(input).pipe(
            Effect.flatMap((record) => store.connectEncryptedToken(record, maxAccounts)),
            Effect.mapError(asVaultError),
          ),

        deleteByoXAppCredentials: (workspaceId) =>
          store
            .deleteByoXApp(workspaceId)
            .pipe(Effect.mapError((error) => new TokenVaultError({ reason: error.reason }))),

        deleteCredential: (workspaceId, accountRefId) =>
          store
            .deleteEncryptedToken({ workspaceId, accountRefId })
            .pipe(Effect.mapError((error) => new TokenVaultError({ reason: error.reason }))),

        getAdCredential: Effect.fn(function* (adAccountId, expected) {
          const row = yield* store
            .getEncryptedToken(adAccountId)
            .pipe(Effect.mapError((error) => new TokenVaultError({ reason: error.reason })));

          if (row === null || row.accountKind !== "ad") {
            return yield* new TokenVaultError({
              reason: `No encrypted ad credentials found for ${adAccountId}`,
            });
          }

          if (expected?.workspaceId !== undefined && row.workspaceId !== expected.workspaceId) {
            return yield* new TokenVaultError({
              reason: `Ad credential ${adAccountId} does not belong to workspace ${expected.workspaceId}`,
            });
          }

          if (expected?.network !== undefined && row.platform !== expected.network) {
            return yield* new TokenVaultError({
              reason: `Ad credential ${adAccountId} is for "${row.platform}", expected "${expected.network}"`,
            });
          }

          return yield* decodeAd(row);
        }),

        getByoXAppCredentials: Effect.fn(function* (workspaceId) {
          const row = yield* store
            .getByoXApp(workspaceId)
            .pipe(Effect.mapError((error) => new TokenVaultError({ reason: error.reason })));

          if (row === null) {
            return null;
          }

          const clientSecret = yield* decryptSecret(masterSecret, row.clientSecretCiphertext);

          return {
            clientId: row.clientId,
            clientSecret: Redacted.make(clientSecret),
            updatedAtIso: row.updatedAtIso,
            workspaceId: row.workspaceId,
          } satisfies StoredByoXAppCredentials;
        }),

        getSocialCredential: Effect.fn(function* (socialAccountId, expected) {
          const row = yield* store
            .getEncryptedToken(socialAccountId)
            .pipe(Effect.mapError((error) => new TokenVaultError({ reason: error.reason })));

          if (row === null || row.accountKind !== "social") {
            return yield* new TokenVaultError({
              reason: `No encrypted social credentials found for ${socialAccountId}`,
            });
          }

          if (expected?.workspaceId !== undefined && row.workspaceId !== expected.workspaceId) {
            return yield* new TokenVaultError({
              reason: `Social credential ${socialAccountId} does not belong to workspace ${expected.workspaceId}`,
            });
          }

          if (expected?.platform !== undefined && row.platform !== expected.platform) {
            return yield* new TokenVaultError({
              reason: `Social credential ${socialAccountId} is for "${row.platform}", expected "${expected.platform}"`,
            });
          }

          return yield* decodeSocial(row);
        }),

        listWorkspaceAdCredentials: Effect.fn(function* (workspaceId) {
          const rows = yield* store
            .listWorkspaceTokens(workspaceId, "ad")
            .pipe(Effect.mapError((error) => new TokenVaultError({ reason: error.reason })));

          return yield* Effect.forEach(rows, decodeAd, { concurrency: 4 });
        }),

        listWorkspaceSocialCredentials: Effect.fn(function* (
          workspaceId,
          serverScope?: SocialServerScope,
        ) {
          const rows = yield* store
            .listWorkspaceTokens(workspaceId, "social", serverScope)
            .pipe(Effect.mapError((error) => new TokenVaultError({ reason: error.reason })));

          return yield* Effect.forEach(rows, decodeSocial, { concurrency: 4 });
        }),

        replaceAdCredential: (input) =>
          encodeAd(input).pipe(
            Effect.flatMap((record) => store.replaceEncryptedToken(record)),
            Effect.mapError(asVaultError),
          ),

        storeAdCredential: (input) =>
          encodeAd(input).pipe(
            Effect.flatMap(store.saveEncryptedToken),
            Effect.mapError(asVaultError),
          ),

        storeByoXAppCredentials: Effect.fn(function* (input) {
          const clientSecretCiphertext = yield* encryptSecret(
            masterSecret,
            Redacted.value(input.clientSecret),
          );
          const nowMs = yield* Clock.currentTimeMillis;

          yield* store
            .saveByoXApp({
              clientId: input.clientId,
              clientSecretCiphertext,
              updatedAtIso: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
              workspaceId: input.workspaceId,
            })
            .pipe(Effect.mapError((error) => new TokenVaultError({ reason: error.reason })));
        }),

        storeSocialCredential: (input) =>
          encodeSocial(input).pipe(
            Effect.flatMap(store.saveEncryptedToken),
            Effect.mapError(asVaultError),
          ),

        updateAdAccountCurrency: ({ workspaceId, adAccountId, currency }) =>
          store
            .updateTokenCurrency({ workspaceId, accountRefId: adAccountId, currency })
            .pipe(Effect.mapError((error) => new TokenVaultError({ reason: error.reason }))),

        updateSocialAccountHandle: ({ workspaceId, socialAccountId, handle }) =>
          store
            .updateTokenHandle({ workspaceId, accountRefId: socialAccountId, handle })
            .pipe(Effect.mapError((error) => new TokenVaultError({ reason: error.reason }))),

        updateXAnalyticsOptIn: ({ workspaceId, socialAccountId, enabled }) =>
          store
            .updateTokenXAnalyticsOptIn({ workspaceId, accountRefId: socialAccountId, enabled })
            .pipe(Effect.mapError((error) => new TokenVaultError({ reason: error.reason }))),
      };
    }),
  );

/**
 * `AdCredentialStore` backed by the encrypted `TokenVault` with cross-tenant workspace & network checks.
 */
export const AdCredentialStoreVaultLive: Layer.Layer<AdCredentialStore, never, TokenVault> =
  Layer.effect(
    AdCredentialStore,
    Effect.gen(function* () {
      const vault = yield* TokenVault;

      return {
        resolve: (adAccountId, expected) =>
          vault.getAdCredential(adAccountId, expected).pipe(
            Effect.mapBoth({
              onFailure: (error) =>
                new AdAdapterError({
                  kind: "auth_expired",
                  network: expected?.network ?? "meta",
                  reason: error.reason,
                }),
              onSuccess: (stored) => stored.credentials,
            }),
          ),
      };
    }),
  );

/**
 * Typed lookup helper for social publishing workers backed by `TokenVault` with tenant & platform checks.
 */
export const resolveSocialCredentials = (
  socialAccountId: string,
  platform: SocialPlatform,
  workspaceId?: string,
): Effect.Effect<StoredSocialCredential, SocialAdapterError, TokenVault> =>
  Effect.flatMap(TokenVault, (vault) =>
    vault
      .getSocialCredential(socialAccountId, {
        platform,
        ...(workspaceId !== undefined ? { workspaceId } : {}),
      })
      .pipe(
        Effect.mapError(
          (error) =>
            new SocialAdapterError({
              kind: "auth_expired",
              platform,
              reason: error.reason,
            }),
        ),
      ),
  );
