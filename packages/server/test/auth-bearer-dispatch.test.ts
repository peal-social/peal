import { describe, expect, it } from "@effect/vitest";
import { NotSignedIn } from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import { AuthService, AuthServiceLive } from "../src/auth/AuthService.ts";
import type { OAuthIntrospectionOutcome, PealBetterAuthShape } from "../src/auth/EnterpriseAuth.ts";
import { PealBetterAuth, PealBetterAuthLive } from "../src/auth/EnterpriseAuth.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import type { OperationalStoreShape } from "../src/db/OperationalStore.ts";
import { OperationalStore, OperationalStoreMemory, sha256Hex } from "../src/db/OperationalStore.ts";
import { MailerMemory } from "../src/mail/Mailer.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";

const WORKSPACE_ID = WorkspaceId.make("ws_auth_dispatch");
const USER_ID = UserId.make("usr_auth_dispatch");
const CLIENT_ID = "client_synthetic_mcp";

// Compact 3-part base64url JWS/JWT syntax exercising A-Z, a-z, 0-9, _ and - in every segment.
const VALID_COMPACT_JWT = "eyJhbGciOiJSUzI1NiJ9_0-9.eyJzdWIiOiJ1c3IifQ_0-9.c3ludGhldGlj_sig-09";
const INVALID_COMPACT_JWT = "eyJhbGciOiJSUzI1NiJ9.eyJleHAiOjF9.aW52YWxpZF9zaWduYXR1cmU";
const OPAQUE_OAUTH_TOKEN = "opaque_synthetic_oauth_bearer_token";

interface DispatchCounters {
  resolveApiKeyAuthContext: number;
  verifyOAuthBearer: number;
}

const buildHarness = (
  verifyOverride?: (token: string) => Effect.Effect<OAuthIntrospectionOutcome>,
) =>
  Effect.gen(function* () {
    const counters: DispatchCounters = {
      resolveApiKeyAuthContext: 0,
      verifyOAuthBearer: 0,
    };

    const countingStore = Layer.effect(
      OperationalStore,
      Effect.gen(function* () {
        const inner = yield* OperationalStore;
        const wrapped: OperationalStoreShape = {
          ...inner,
          resolveApiKeyAuthContext: (secretHash) => {
            counters.resolveApiKeyAuthContext += 1;

            return inner.resolveApiKeyAuthContext(secretHash);
          },
        };

        return wrapped;
      }),
    ).pipe(Layer.provide(OperationalStoreMemory));

    const baseInfra = Layer.mergeAll(
      ServerConfigTest({
        apiUrl: "https://api.peal.example",
        appUrl: "https://app.peal.example",
        billingEnabled: false,
      }),
      PublicHttpFake(() => ({ body: "{}", status: 200 })),
      MailerMemory,
      countingStore,
    );

    const countingBetterAuth = Layer.effect(
      PealBetterAuth,
      Effect.gen(function* () {
        const inner = yield* PealBetterAuth;
        const wrapped: PealBetterAuthShape = {
          ...inner,
          verifyOAuthBearer: (token) => {
            counters.verifyOAuthBearer += 1;

            return verifyOverride !== undefined
              ? verifyOverride(token)
              : inner.verifyOAuthBearer(token);
          },
        };

        return wrapped;
      }),
    ).pipe(Layer.provide(PealBetterAuthLive.pipe(Layer.provide(baseInfra))));

    const appLayer = Layer.mergeAll(
      baseInfra,
      countingBetterAuth,
      AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, countingBetterAuth))),
    );

    const services = yield* Layer.build(appLayer);
    const { auth, store } = yield* Effect.gen(function* () {
      const auth = yield* AuthService;
      const store = yield* OperationalStore;

      return { auth, store };
    }).pipe(Effect.provide(services));

    yield* store.upsertMembership({
      email: "owner@peal.example",
      mfaEnabled: false,
      name: "Owner",
      role: "owner",
      userId: USER_ID,
      workspaceId: WORKSPACE_ID,
    });

    const resetCounters = () => {
      counters.resolveApiKeyAuthContext = 0;
      counters.verifyOAuthBearer = 0;
    };

    return { auth, counters, resetCounters, store };
  });

const expectNotSignedIn = <A>(exit: Exit.Exit<A, NotSignedIn>) => {
  expect(Exit.isFailure(exit)).toBe(true);
  if (Exit.isFailure(exit)) {
    const err = Cause.squash(exit.cause);
    expect(err).toBeInstanceOf(NotSignedIn);
  }
};

describe("AuthServiceLive Bearer token dispatch", () => {
  it.live("skips API key DB lookup for valid compact 3-part JWT Bearer tokens", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { auth, counters, resetCounters } = yield* buildHarness((token) =>
          Effect.succeed(
            token === VALID_COMPACT_JWT
              ? {
                  active: true,
                  clientId: CLIENT_ID,
                  scopes: ["workspace:read"],
                  userId: USER_ID,
                  workspaceId: WORKSPACE_ID,
                }
              : { active: false, scopes: [] },
          ),
        );

        resetCounters();
        const actor = yield* auth.resolveHeaders(
          Headers.fromInput({ authorization: `Bearer ${VALID_COMPACT_JWT}` }),
        );

        expect(counters.resolveApiKeyAuthContext).toBe(0);
        expect(counters.verifyOAuthBearer).toBe(1);
        expect(actor._tag).toBe("Member");
        if (actor._tag === "Member") {
          expect(actor.via._tag).toBe("OAuthMcp");
          expect(actor.workspaceId).toBe(WORKSPACE_ID);
          expect(actor.userId).toBe(USER_ID);
        }
      }),
    ),
  );

  it.live("fails closed on invalid/expired compact JWT with zero API key DB lookups", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { auth, counters, resetCounters } = yield* buildHarness();

        resetCounters();
        const exit = yield* Effect.exit(
          auth.resolveHeaders(
            Headers.fromInput({ authorization: `Bearer ${INVALID_COMPACT_JWT}` }),
          ),
        );

        expectNotSignedIn(exit);
        expect(counters.resolveApiKeyAuthContext).toBe(0);
        expect(counters.verifyOAuthBearer).toBe(1);
      }),
    ),
  );

  it.live("still queries API keys for peal_sk_ and non-peal_sk_ dot-free keys", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { auth, counters, resetCounters, store } = yield* buildHarness();

        const keys = [
          { id: "key_sk_1", secret: "peal_sk_synthetic_valid_key_001" },
          { id: "key_live_1", secret: "peal_live_synthetic_valid_key_001" },
          { id: "key_custom_1", secret: "sk_test_synthetic_valid_key_001" },
        ] as const;

        for (const key of keys) {
          const secretHash = yield* sha256Hex(key.secret);
          yield* store.saveApiKey({
            createdAtIso: "2026-12-25T00:00:00.000Z",
            id: key.id,
            lastUsedAtIso: null,
            name: key.id,
            prefix: key.secret.slice(0, 12),
            revoked: false,
            role: "owner",
            scopes: ["workspace:read"],
            secretHash,
            userId: USER_ID,
            workspaceId: WORKSPACE_ID,
          });

          resetCounters();
          const actor = yield* auth.resolveHeaders(
            Headers.fromInput({ authorization: `Bearer ${key.secret}` }),
          );

          expect(counters.resolveApiKeyAuthContext).toBe(1);
          expect(counters.verifyOAuthBearer).toBe(0);
          expect(actor._tag).toBe("Member");
          if (actor._tag === "Member") {
            expect(actor.via._tag).toBe("ApiKey");
          }
        }

        // Unknown peal_sk_ key still checks API key table and short-circuits before OAuth.
        resetCounters();
        const unknownExit = yield* Effect.exit(
          auth.resolveHeaders(
            Headers.fromInput({ authorization: "Bearer peal_sk_synthetic_unknown_999" }),
          ),
        );
        expectNotSignedIn(unknownExit);
        expect(counters.resolveApiKeyAuthContext).toBe(1);
        expect(counters.verifyOAuthBearer).toBe(0);
      }),
    ),
  );

  it.live("still checks API keys before falling through to opaque OAuth tokens", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { auth, counters, resetCounters } = yield* buildHarness((token) =>
          Effect.succeed(
            token === OPAQUE_OAUTH_TOKEN
              ? {
                  active: true,
                  clientId: CLIENT_ID,
                  scopes: ["workspace:read"],
                  userId: USER_ID,
                  workspaceId: WORKSPACE_ID,
                }
              : { active: false, scopes: [] },
          ),
        );

        resetCounters();
        const actor = yield* auth.resolveHeaders(
          Headers.fromInput({ authorization: `Bearer ${OPAQUE_OAUTH_TOKEN}` }),
        );

        expect(counters.resolveApiKeyAuthContext).toBe(1);
        expect(counters.verifyOAuthBearer).toBe(1);
        expect(actor._tag).toBe("Member");
        if (actor._tag === "Member") {
          expect(actor.via._tag).toBe("OAuthMcp");
        }
      }),
    ),
  );

  it.live("still checks API keys for malformed and non-JWT dotted tokens", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { auth, counters, resetCounters } = yield* buildHarness();

        const malformedDotted = [
          "..",
          ".b.c",
          "a..c",
          "a.b.",
          "a.b",
          "a.b.c.d",
          "!a.b.c",
          "a.b.c!",
        ] as const;

        for (const token of malformedDotted) {
          resetCounters();
          const exit = yield* Effect.exit(
            auth.resolveHeaders(Headers.fromInput({ authorization: `Bearer ${token}` })),
          );

          expectNotSignedIn(exit);
          expect(counters.resolveApiKeyAuthContext).toBe(1);
        }
      }),
    ),
  );
});
