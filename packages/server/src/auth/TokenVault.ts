import { AdNetwork } from "@peal/shared/Ads";
import { SocialPlatform } from "@peal/shared/Platforms";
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
import { ServerConfig } from "../config/ServerConfig.ts";
import type { EncryptedOAuthTokenRecord } from "../db/OperationalStore.ts";
import { OperationalStore } from "../db/OperationalStore.ts";

export class TokenVaultError extends Schema.TaggedError<
  TokenVaultError,
  { readonly brand: unique symbol }
>()("TokenVaultError", {
  reason: Schema.String,
}) {}

const ENVELOPE_PREFIX = "v1:";

const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return globalThis.btoa(binary);
};

const base64ToBytes = (encoded: string): Uint8Array<ArrayBuffer> => {
  const binary = globalThis.atob(encoded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);

  for (let idx = 0; idx < binary.length; idx += 1) {
    bytes[idx] = binary.codePointAt(idx) ?? 0;
  }

  return bytes;
};

const deriveAesKey = async (masterSecret: string): Promise<CryptoKey> => {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(masterSecret),
  );

  return globalThis.crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
};

const encryptWithKey = (
  key: CryptoKey,
  plaintext: string,
): Effect.Effect<string, TokenVaultError> =>
  Effect.tryPromise({
    catch: (err) => new TokenVaultError({ reason: `AES-256-GCM encrypt failed: ${String(err)}` }),
    try: async () => {
      const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
      const cipher = await globalThis.crypto.subtle.encrypt(
        { iv, name: "AES-GCM" },
        key,
        new TextEncoder().encode(plaintext),
      );

      return `${ENVELOPE_PREFIX}${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(cipher))}`;
    },
  });

const decryptWithKey = (key: CryptoKey, envelope: string): Effect.Effect<string, TokenVaultError> =>
  Effect.tryPromise({
    catch: (err) => new TokenVaultError({ reason: `AES-256-GCM decrypt failed: ${String(err)}` }),
    try: async () => {
      if (!envelope.startsWith(ENVELOPE_PREFIX)) {
        throw new Error("Unsupported ciphertext envelope version");
      }

      const [ivB64, ctB64] = envelope.slice(ENVELOPE_PREFIX.length).split(".");
      if (ivB64 === undefined || ctB64 === undefined) {
        throw new Error("Malformed AES-256-GCM envelope");
      }

      const plain = await globalThis.crypto.subtle.decrypt(
        { iv: base64ToBytes(ivB64), name: "AES-GCM" },
        key,
        base64ToBytes(ctB64),
      );

      return new TextDecoder().decode(plain);
    },
  });

/**
 * Encrypts a plaintext secret using AES-256-GCM with a random 96-bit IV (`v1:<iv_b64>.<ct_b64>`).
 */
export const encryptSecret = (
  masterSecret: string,
  plaintext: string,
): Effect.Effect<string, TokenVaultError> =>
  Effect.flatMap(
    Effect.tryPromise({
      catch: (err) => new TokenVaultError({ reason: `Key derivation failed: ${String(err)}` }),
      try: () => deriveAesKey(masterSecret),
    }),
    (key) => encryptWithKey(key, plaintext),
  );

/**
 * Decrypts a `v1:<iv_b64>.<ct_b64>` AES-256-GCM envelope. Fails closed on tampering or wrong key.
 */
export const decryptSecret = (
  masterSecret: string,
  envelope: string,
): Effect.Effect<string, TokenVaultError> =>
  Effect.flatMap(
    Effect.tryPromise({
      catch: (err) => new TokenVaultError({ reason: `Key derivation failed: ${String(err)}` }),
      try: () => deriveAesKey(masterSecret),
    }),
    (key) => decryptWithKey(key, envelope),
  );

export interface StoredSocialCredential {
  readonly accountRefId: string;
  readonly credentials: SocialCredentials;
  readonly expiresAtMs: number | null;
  readonly platform: SocialPlatform;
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
  readonly refreshToken: Redacted.Redacted<string> | null;
  readonly workspaceId: string;
}

export interface StoredByoXAppCredentials {
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
  readonly updatedAtIso: string;
  readonly workspaceId: string;
}

export interface TokenVaultShape {
  readonly deleteByoXAppCredentials: (workspaceId: string) => Effect.Effect<void, TokenVaultError>;
  readonly deleteCredential: (accountRefId: string) => Effect.Effect<void, TokenVaultError>;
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
  ) => Effect.Effect<readonly StoredSocialCredential[], TokenVaultError>;
  readonly storeAdCredential: (input: StoredAdCredential) => Effect.Effect<void, TokenVaultError>;
  readonly storeByoXAppCredentials: (input: {
    readonly clientId: string;
    readonly clientSecret: Redacted.Redacted<string>;
    readonly workspaceId: string;
  }) => Effect.Effect<void, TokenVaultError>;
  readonly storeSocialCredential: (
    input: StoredSocialCredential,
  ) => Effect.Effect<void, TokenVaultError>;
  readonly updateXAnalyticsOptIn: (
    workspaceId: string,
    socialAccountId: string,
    enabled: boolean,
  ) => Effect.Effect<void, TokenVaultError>;
}

export class TokenVault extends Context.Service<TokenVault, TokenVaultShape>()("Peal/TokenVault") {}

const isSocialPlatform = Schema.is(SocialPlatform);
const isAdNetwork = Schema.is(AdNetwork);
const mapStoreErr = (err: { readonly reason: string }) =>
  new TokenVaultError({ reason: err.reason });

/**
 * Live AES-256-GCM encrypted OAuth credential vault persisted via `OperationalStore`.
 */
export const TokenVaultLive: Layer.Layer<TokenVault, never, ServerConfig | OperationalStore> =
  Layer.effect(
    TokenVault,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const store = yield* OperationalStore;
      const aesKey = yield* Effect.promise(() =>
        deriveAesKey(Redacted.value(config.encryptionKey)),
      );

      const encryptPair = (
        accessToken: Redacted.Redacted<string>,
        refreshToken: Redacted.Redacted<string> | null,
      ) =>
        Effect.gen(function* () {
          const accessTokenCiphertext = yield* encryptWithKey(aesKey, Redacted.value(accessToken));
          const refreshTokenCiphertext =
            refreshToken !== null
              ? yield* encryptWithKey(aesKey, Redacted.value(refreshToken))
              : null;

          return { accessTokenCiphertext, refreshTokenCiphertext };
        });

      const decryptPair = (row: EncryptedOAuthTokenRecord) =>
        Effect.gen(function* () {
          const rawAccess = yield* decryptWithKey(aesKey, row.accessTokenCiphertext);
          const rawRefresh =
            row.refreshTokenCiphertext !== null
              ? yield* decryptWithKey(aesKey, row.refreshTokenCiphertext)
              : null;

          return {
            accessToken: Redacted.make(rawAccess),
            refreshToken: rawRefresh !== null ? Redacted.make(rawRefresh) : null,
          };
        });

      const decodeSocial = Effect.fn(function* (row: EncryptedOAuthTokenRecord) {
        if (!isSocialPlatform(row.platform)) {
          return yield* new TokenVaultError({
            reason: `Unknown social platform "${row.platform}" in vault`,
          });
        }

        const { accessToken, refreshToken } = yield* decryptPair(row);

        return {
          accountRefId: row.accountRefId,
          credentials: {
            accessToken,
            externalAccountId: row.externalAccountId,
            handle: row.handle,
            ...(row.serviceUrl !== null ? { serviceUrl: row.serviceUrl } : {}),
          },
          expiresAtMs: row.expiresAtMs,
          platform: row.platform,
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

        const { accessToken, refreshToken } = yield* decryptPair(row);

        return {
          accountRefId: row.accountRefId,
          credentials: {
            accessToken,
            externalAccountId: row.externalAccountId,
            ...(row.loginCustomerId !== null ? { loginCustomerId: row.loginCustomerId } : {}),
          },
          expiresAtMs: row.expiresAtMs,
          network: row.platform,
          refreshToken,
          workspaceId: row.workspaceId,
        } satisfies StoredAdCredential;
      });

      const getVerifiedTokenRow = Effect.fn(function* (
        accountKind: "ad" | "social",
        accountRefId: string,
        expected?: { readonly platform?: string; readonly workspaceId?: string },
      ) {
        const label = accountKind === "ad" ? "ad" : "social";
        const row = yield* store.getEncryptedToken(accountRefId).pipe(Effect.mapError(mapStoreErr));

        if (row === null || row.accountKind !== accountKind) {
          return yield* new TokenVaultError({
            reason: `No encrypted ${label} credentials found for ${accountRefId}`,
          });
        }

        if (expected?.workspaceId !== undefined && row.workspaceId !== expected.workspaceId) {
          return yield* new TokenVaultError({
            reason: `${label === "ad" ? "Ad" : "Social"} credential ${accountRefId} does not belong to workspace ${expected.workspaceId}`,
          });
        }

        if (expected?.platform !== undefined && row.platform !== expected.platform) {
          return yield* new TokenVaultError({
            reason: `${label === "ad" ? "Ad" : "Social"} credential ${accountRefId} is for "${row.platform}", expected "${expected.platform}"`,
          });
        }

        return row;
      });

      return {
        deleteByoXAppCredentials: (workspaceId) =>
          store.deleteByoXApp(workspaceId).pipe(Effect.mapError(mapStoreErr)),

        deleteCredential: (accountRefId) =>
          store.deleteEncryptedToken(accountRefId).pipe(Effect.mapError(mapStoreErr)),

        getAdCredential: (adAccountId, expected) =>
          Effect.flatMap(
            getVerifiedTokenRow("ad", adAccountId, {
              ...(expected?.network !== undefined ? { platform: expected.network } : {}),
              ...(expected?.workspaceId !== undefined ? { workspaceId: expected.workspaceId } : {}),
            }),
            decodeAd,
          ),

        getByoXAppCredentials: Effect.fn(function* (workspaceId) {
          const row = yield* store.getByoXApp(workspaceId).pipe(Effect.mapError(mapStoreErr));
          if (row === null) {
            return null;
          }

          const clientSecret = yield* decryptWithKey(aesKey, row.clientSecretCiphertext);

          return {
            clientId: row.clientId,
            clientSecret: Redacted.make(clientSecret),
            updatedAtIso: row.updatedAtIso,
            workspaceId: row.workspaceId,
          } satisfies StoredByoXAppCredentials;
        }),

        getSocialCredential: (socialAccountId, expected) =>
          Effect.flatMap(getVerifiedTokenRow("social", socialAccountId, expected), decodeSocial),

        listWorkspaceAdCredentials: (workspaceId) =>
          store.listWorkspaceTokens(workspaceId, "ad").pipe(
            Effect.mapError(mapStoreErr),
            Effect.flatMap((rows) => Effect.forEach(rows, decodeAd, { concurrency: 4 })),
          ),

        listWorkspaceSocialCredentials: (workspaceId) =>
          store.listWorkspaceTokens(workspaceId, "social").pipe(
            Effect.mapError(mapStoreErr),
            Effect.flatMap((rows) => Effect.forEach(rows, decodeSocial, { concurrency: 4 })),
          ),

        storeAdCredential: Effect.fn(function* (input) {
          const { accessTokenCiphertext, refreshTokenCiphertext } = yield* encryptPair(
            input.credentials.accessToken,
            input.refreshToken,
          );

          yield* store
            .saveEncryptedToken({
              accessTokenCiphertext,
              accountKind: "ad",
              accountRefId: input.accountRefId,
              expiresAtMs: input.expiresAtMs,
              externalAccountId: input.credentials.externalAccountId,
              handle: input.credentials.externalAccountId,
              loginCustomerId: input.credentials.loginCustomerId ?? null,
              platform: input.network,
              refreshTokenCiphertext,
              scopes: "ads_management",
              serviceUrl: null,
              workspaceId: input.workspaceId,
              xAnalyticsOptIn: false,
            })
            .pipe(Effect.mapError(mapStoreErr));
        }),

        storeByoXAppCredentials: Effect.fn(function* (input) {
          const clientSecretCiphertext = yield* encryptWithKey(
            aesKey,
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
            .pipe(Effect.mapError(mapStoreErr));
        }),

        storeSocialCredential: Effect.fn(function* (input) {
          const { accessTokenCiphertext, refreshTokenCiphertext } = yield* encryptPair(
            input.credentials.accessToken,
            input.refreshToken,
          );

          yield* store
            .saveEncryptedToken({
              accessTokenCiphertext,
              accountKind: "social",
              accountRefId: input.accountRefId,
              expiresAtMs: input.expiresAtMs,
              externalAccountId: input.credentials.externalAccountId,
              handle: input.credentials.handle,
              loginCustomerId: null,
              platform: input.platform,
              refreshTokenCiphertext,
              scopes: input.scopes,
              serviceUrl: input.credentials.serviceUrl ?? null,
              workspaceId: input.workspaceId,
              xAnalyticsOptIn: input.xAnalyticsOptIn,
            })
            .pipe(Effect.mapError(mapStoreErr));
        }),

        updateXAnalyticsOptIn: (workspaceId, socialAccountId, enabled) =>
          store
            .updateTokenXAnalyticsOptIn(workspaceId, socialAccountId, enabled)
            .pipe(Effect.mapError(mapStoreErr)),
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
              onFailure: (err) =>
                new AdAdapterError({
                  network: expected?.network ?? "meta",
                  reason: err.reason,
                }),
              onSuccess: (stored) => stored.credentials,
            }),
          ),
      };
    }),
  );
