import { describe, expect, it } from "@effect/vitest";
import { PealApi } from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as TestClock from "effect/testing/TestClock";
import { TokenVault } from "../src/auth/TokenVault.ts";
import type { FakeHttpReply } from "../src/outbound/PublicHttp.ts";
import type {
  AccountRefreshLockEntry,
  RefusedRenewalEntry,
} from "../src/workers/TokenHealthWorker.ts";
import {
  AccountRefreshLockStore,
  RefusedRenewalBackoffStore,
  renewSocialLogin,
  runTokenHealthOnce,
} from "../src/workers/TokenHealthWorker.ts";
import {
  jsonReply,
  makeConnectionHarness,
  seedConnectionWorkspace,
  seedXAccount,
  xConfig,
} from "./connection-harness.ts";

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const THREE_DAYS_MS = 3 * ONE_DAY_MS;
const FOUR_DAYS_MS = 4 * ONE_DAY_MS;
const SCANS_PER_DAY = 96;

const renewedReply = jsonReply({
  access_token: "tok_renewed",
  expires_in: 7200,
  refresh_token: "ref_renewed",
});

const refusedReply = jsonReply({ error: "invalid_grant" }, 400);

const withExpiredXAccount = <E, R>(
  input: {
    readonly accountId: string;
    readonly expiresInMs: number;
    readonly onRenew: (
      request: HttpClientRequest.HttpClientRequest,
      attempt: number,
    ) => FakeHttpReply | Effect.Effect<FakeHttpReply, HttpClientError.HttpClientError>;
    readonly prefix: string;
    readonly workspaceId: WorkspaceId;
  },
  use: (ctx: {
    readonly attempts: () => number;
    readonly backoff: Map<string, RefusedRenewalEntry>;
    readonly drain: Effect.Effect<unknown>;
    readonly headers: Headers.Headers;
    readonly locks: Map<string, AccountRefreshLockEntry>;
  }) => Effect.Effect<void, E, R>,
) =>
  Effect.gen(function* () {
    yield* TestClock.setTime(1_800_000_000_000);
    let renewAttempts = 0;
    const locks = new Map<string, AccountRefreshLockEntry>();
    const backoff = new Map<string, RefusedRenewalEntry>();

    const { runtime, sharedLayer } = yield* makeConnectionHarness({
      config: { billingEnabled: false, ...xConfig },
      onOutbound: (request) => {
        const { pathname } = new URL(request.url);
        if (pathname === "/2/oauth2/token") {
          renewAttempts += 1;

          return input.onRenew(request, renewAttempts);
        }

        return jsonReply({});
      },
    });
    const headers = Headers.fromInput({ authorization: `Bearer ${input.prefix}_owner` });

    return yield* Effect.gen(function* () {
      yield* seedConnectionWorkspace({
        prefix: input.prefix,
        tier: "pro",
        workspaceId: input.workspaceId,
      });
      yield* seedXAccount({
        accountId: input.accountId,
        expiresInMs: input.expiresInMs,
        oauthClientId: "x_peal_client",
        prefix: input.prefix,
        workspaceId: input.workspaceId,
      });
      yield* runtime.control.drain;

      yield* use({
        attempts: () => renewAttempts,
        backoff,
        drain: runtime.control.drain,
        headers,
        locks,
      });
    }).pipe(
      Effect.provide(sharedLayer),
      Effect.provideService(AccountRefreshLockStore, locks),
      Effect.provideService(RefusedRenewalBackoffStore, backoff),
    );
  }).pipe(Effect.scoped);

describe("backing off permanently-refused token renewals", () => {
  it.effect(
    "tries a permanently-refused token expired 4 days ago once over 96 scans in 24h, then retries at 24h",
    () => {
      let allowRenewal = false;

      return withExpiredXAccount(
        {
          accountId: "soc_dead_4d",
          expiresInMs: -FOUR_DAYS_MS,
          onRenew: () => (allowRenewal ? renewedReply : refusedReply),
          prefix: "dead4d",
          workspaceId: WorkspaceId.make("ws_dead_4d"),
        },
        ({ attempts, backoff }) =>
          Effect.gen(function* () {
            for (let scan = 0; scan < SCANS_PER_DAY; scan += 1) {
              if (scan > 0) {
                yield* TestClock.adjust("15 minutes");
              }
              yield* runTokenHealthOnce();
            }

            expect(attempts()).toBe(1);
            expect(backoff.has("soc_dead_4d")).toBe(true);

            // At exactly 24h after the refusal (scan 97), the scheduled scan retries once
            // and clears the backoff entry when renewal succeeds.
            allowRenewal = true;
            yield* TestClock.adjust("15 minutes");
            const retrySummary = yield* runTokenHealthOnce();
            expect(attempts()).toBe(2);
            expect(retrySummary.refreshedCount).toBe(1);
            expect(backoff.has("soc_dead_4d")).toBe(false);
          }),
      );
    },
  );

  it.effect(
    "renews a token expired 4 days ago on the first scan when its refresh token is valid",
    () =>
      withExpiredXAccount(
        {
          accountId: "soc_valid_4d",
          expiresInMs: -FOUR_DAYS_MS,
          onRenew: () => renewedReply,
          prefix: "valid4d",
          workspaceId: WorkspaceId.make("ws_valid_4d"),
        },
        ({ attempts, backoff, drain, headers }) =>
          Effect.gen(function* () {
            const summary = yield* runTokenHealthOnce();
            yield* drain;

            expect(attempts()).toBe(1);
            expect(summary.refreshedCount).toBe(1);
            expect(backoff.has("soc_valid_4d")).toBe(false);

            const peal = yield* PealApi.Client;
            const connections = yield* peal.WorkspaceConnections.get(
              WorkspaceId.make("ws_valid_4d"),
              {
                headers,
              },
            );
            expect(connections?.connections["soc_valid_4d"]?.status).toBe("active");
          }),
      ),
  );

  it.effect("does not back off until a token has been expired for more than 3 days", () =>
    withExpiredXAccount(
      {
        accountId: "soc_dead_3d_edge",
        expiresInMs: -(THREE_DAYS_MS - FIFTEEN_MINUTES_MS),
        onRenew: () => refusedReply,
        prefix: "dead3d",
        workspaceId: WorkspaceId.make("ws_dead_3d"),
      },
      ({ attempts }) =>
        Effect.gen(function* () {
          // Scan 1: expired 2d 23h 45m ago -> tries and fails permanently.
          yield* runTokenHealthOnce();
          expect(attempts()).toBe(1);

          // Scan 2: expired exactly 3d 0m ago (not > 3d) -> still retries immediately.
          yield* TestClock.adjust("15 minutes");
          yield* runTokenHealthOnce();
          expect(attempts()).toBe(2);

          // Scan 3: expired 3d 15m ago (> 3d) -> backs off.
          yield* TestClock.adjust("15 minutes");
          yield* runTokenHealthOnce();
          expect(attempts()).toBe(2);
        }),
    ),
  );

  it.effect("does not slow temporary failures (429, 5xx, and network errors)", () =>
    withExpiredXAccount(
      {
        accountId: "soc_temp_4d",
        expiresInMs: -FOUR_DAYS_MS,
        onRenew: (request, attempt) => {
          if (attempt === 1) {
            return { body: "", status: 429 };
          }
          if (attempt === 2) {
            return { body: "", status: 503 };
          }
          if (attempt === 3) {
            return Effect.fail(
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({
                  description: "network reset",
                  request,
                }),
              }),
            );
          }

          return renewedReply;
        },
        prefix: "temp4d",
        workspaceId: WorkspaceId.make("ws_temp_4d"),
      },
      ({ attempts, backoff }) =>
        Effect.gen(function* () {
          for (let scan = 0; scan < 4; scan += 1) {
            if (scan > 0) {
              yield* TestClock.adjust("15 minutes");
            }
            yield* runTokenHealthOnce();
          }

          expect(attempts()).toBe(4);
          expect(backoff.has("soc_temp_4d")).toBe(false);
        }),
    ),
  );

  it.effect(
    "retries immediately on the next scan when the account reconnects with a new token",
    () => {
      let shouldSucceed = false;

      return withExpiredXAccount(
        {
          accountId: "soc_reconn_4d",
          expiresInMs: -FOUR_DAYS_MS,
          onRenew: () => (shouldSucceed ? renewedReply : refusedReply),
          prefix: "reconn4d",
          workspaceId: WorkspaceId.make("ws_reconn_4d"),
        },
        ({ attempts, backoff }) =>
          Effect.gen(function* () {
            const workspaceId = WorkspaceId.make("ws_reconn_4d");

            yield* runTokenHealthOnce();
            expect(attempts()).toBe(1);
            expect(backoff.has("soc_reconn_4d")).toBe(true);

            yield* TestClock.adjust("15 minutes");
            yield* runTokenHealthOnce();
            expect(attempts()).toBe(1);

            // Store a new credential (new accessTokenCiphertext) while keeping expiresAtMs >3d old
            // so only the ciphertext change lifts the backoff.
            const vault = yield* TokenVault;
            const nowMs = yield* Clock.currentTimeMillis;
            yield* vault.storeSocialCredential({
              accountRefId: "soc_reconn_4d",
              credentials: {
                accessToken: Redacted.make("tok_reconnected"),
                externalAccountId: "ext_soc_reconn_4d",
                handle: "@soc_reconn_4d",
              },
              expiresAtMs: nowMs - FOUR_DAYS_MS,
              oauthClientId: "x_peal_client",
              platform: "x",
              refreshToken: Redacted.make("ref_reconnected"),
              scopes: "tweet.read tweet.write users.read media.write offline.access",
              workspaceId,
              xAnalyticsOptIn: false,
            });
            shouldSucceed = true;

            yield* TestClock.adjust("15 minutes");
            const summary = yield* runTokenHealthOnce();
            expect(attempts()).toBe(2);
            expect(summary.refreshedCount).toBe(1);
            expect(backoff.has("soc_reconn_4d")).toBe(false);
          }),
      );
    },
  );

  it.effect("still allows direct renewSocialLogin while scan backoff is active", () => {
    let allowRenewal = false;

    return withExpiredXAccount(
      {
        accountId: "soc_direct_4d",
        expiresInMs: -FOUR_DAYS_MS,
        onRenew: () => (allowRenewal ? renewedReply : refusedReply),
        prefix: "direct4d",
        workspaceId: WorkspaceId.make("ws_direct_4d"),
      },
      ({ attempts, backoff, headers }) =>
        Effect.gen(function* () {
          yield* runTokenHealthOnce();
          expect(attempts()).toBe(1);
          expect(backoff.has("soc_direct_4d")).toBe(true);

          yield* TestClock.adjust("15 minutes");
          yield* runTokenHealthOnce();
          expect(attempts()).toBe(1);

          // Direct renewal during publishing still runs even while scheduled scans back off.
          allowRenewal = true;
          const result = yield* renewSocialLogin({
            accountRefId: "soc_direct_4d",
            headers,
            neededForMs: 60_000,
          });

          expect(result).toBe("renewed");
          expect(attempts()).toBe(2);
          expect(backoff.has("soc_direct_4d")).toBe(false);
        }),
    );
  });

  it.effect("backs off a permanently-refused ad token expired 4 days ago to once per 24h", () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(1_800_000_000_000);
      const workspaceId = WorkspaceId.make("ws_dead_ad_4d");
      let renewAttempts = 0;
      const locks = new Map<string, AccountRefreshLockEntry>();
      const backoff = new Map<string, RefusedRenewalEntry>();

      const { runtime, sharedLayer } = yield* makeConnectionHarness({
        config: {
          billingEnabled: false,
          googleAdsClientId: Option.some("gads_client"),
          googleAdsClientSecret: Option.some(Redacted.make("gads_secret_1234")),
        },
        onOutbound: () => {
          renewAttempts += 1;

          return refusedReply;
        },
      });

      yield* Effect.gen(function* () {
        yield* seedConnectionWorkspace({ prefix: "deadad", tier: "pro", workspaceId });
        yield* runtime.control.drain;

        const vault = yield* TokenVault;
        const nowMs = yield* Clock.currentTimeMillis;
        yield* vault.storeAdCredential({
          accountRefId: "ad_google_dead_4d",
          credentials: {
            accessToken: Redacted.make("ad_tok_dead"),
            externalAccountId: "9998887777",
          },
          expiresAtMs: nowMs - FOUR_DAYS_MS,
          network: "google",
          refreshToken: Redacted.make("ad_ref_dead"),
          workspaceId,
        });

        for (let scan = 0; scan < SCANS_PER_DAY; scan += 1) {
          if (scan > 0) {
            yield* TestClock.adjust("15 minutes");
          }
          yield* runTokenHealthOnce();
        }

        expect(renewAttempts).toBe(1);
        expect(backoff.has("ad_google_dead_4d")).toBe(true);

        // Disconnecting the account lets its backoff entry expire cleanly at 24h.
        yield* vault.deleteCredential(workspaceId, "ad_google_dead_4d");
        yield* TestClock.adjust("15 minutes");
        yield* runTokenHealthOnce();
        expect(backoff.has("ad_google_dead_4d")).toBe(false);
      }).pipe(
        Effect.provide(sharedLayer),
        Effect.provideService(AccountRefreshLockStore, locks),
        Effect.provideService(RefusedRenewalBackoffStore, backoff),
      );
    }).pipe(Effect.scoped),
  );
});
