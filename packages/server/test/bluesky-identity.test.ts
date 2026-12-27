import { describe, expect, it } from "@effect/vitest";
import { WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import { refreshSocialOAuthToken } from "../src/http/oauth/refresh.ts";
import type { FakeHttpReply } from "../src/outbound/PublicHttp.ts";
import type { FakeBlueskyAccount } from "./connection-harness.ts";
import {
  blueskyIdentityReply,
  jsonReply,
  makeConnectionHarness,
  seedConnectionWorkspace,
} from "./connection-harness.ts";

const VICTIM = {
  did: "did:plc:victim",
  handle: "victim.example",
  pds: "https://pds.victim.example",
} as const;

const CONNECTED_ID = "soc_bluesky_victim";

const ErrorResponse = Schema.Struct({ error: Schema.Struct({ message: Schema.String }) });

/** Submits an app password to a server that answers with `session`, and reports what was stored. */
const connectThrough = (input: {
  readonly accounts: readonly FakeBlueskyAccount[];
  readonly directoryDown?: boolean;
  readonly name: string;
  readonly serviceUrl?: string;
  readonly session: { readonly did: string; readonly handle: string };
}) =>
  Effect.scoped(
    Effect.gen(function* () {
      const workspaceId = WorkspaceId.make(`ws_bsky_${input.name}`);
      const { req, runtime, sharedLayer } = yield* makeConnectionHarness({
        onOutbound: (request): FakeHttpReply => {
          if (request.url.endsWith("/xrpc/com.atproto.server.createSession")) {
            return jsonReply({ accessJwt: "new_jwt", refreshJwt: "new_refresh", ...input.session });
          }
          if (input.directoryDown === true) {
            return jsonReply({}, 503);
          }

          return blueskyIdentityReply(request, input.accounts) ?? jsonReply({}, 404);
        },
      });

      return yield* Effect.gen(function* () {
        const { apiHeaders } = yield* seedConnectionWorkspace({ prefix: input.name, workspaceId });
        const vault = yield* TokenVault;
        yield* vault.storeSocialCredential({
          accountRefId: CONNECTED_ID,
          credentials: {
            accessToken: Redacted.make("victim_jwt"),
            externalAccountId: VICTIM.did,
            handle: `@${VICTIM.handle}`,
            serviceUrl: VICTIM.pds,
          },
          expiresAtMs: null,
          platform: "bluesky",
          refreshToken: Redacted.make("victim_refresh"),
          scopes: "atproto.app-password",
          workspaceId,
          xAnalyticsOptIn: false,
        });
        yield* runtime.control.drain;

        const response = yield* req("/v1/connections/bluesky/app-password", {
          body: JSON.stringify({
            appPassword: "app-pass",
            identifier: input.session.handle,
            ...(input.serviceUrl !== undefined ? { serviceUrl: input.serviceUrl } : {}),
          }),
          headers: apiHeaders,
          method: "POST",
        });
        const raw = yield* Effect.promise(() => response.json());
        const store = yield* OperationalStore;
        const connected = yield* vault.getSocialCredential(CONNECTED_ID, { workspaceId });

        return {
          accountCount: yield* store.countWorkspaceTokens(workspaceId, "social"),
          connectedServer: connected.credentials.serviceUrl,
          connectedToken: Redacted.value(connected.credentials.accessToken),
          message: response.ok ? null : Schema.decodeUnknownSync(ErrorResponse)(raw).error.message,
          status: response.status,
        };
      }).pipe(Effect.provide(sharedLayer));
    }),
  );

const UNCHANGED = {
  accountCount: 1,
  connectedServer: VICTIM.pds,
  connectedToken: "victim_jwt",
} as const;

describe("Bluesky account identity", () => {
  it.live(
    "refuses a server that claims an account hosted elsewhere, and keeps its connection",
    () =>
      Effect.gen(function* () {
        const result = yield* connectThrough({
          accounts: [VICTIM],
          name: "claims_other",
          serviceUrl: "https://pds.other.example",
          session: VICTIM,
        });

        expect(result).toMatchObject({ ...UNCHANGED, status: 400 });
        expect(result.message).toContain("does not host");
      }),
  );

  it.live("refuses an account whose DID document cannot be found", () =>
    Effect.gen(function* () {
      const result = yield* connectThrough({
        accounts: [],
        name: "unknown_did",
        serviceUrl: "https://pds.other.example",
        session: { did: "did:plc:nobody", handle: "nobody.example" },
      });

      expect(result).toMatchObject({ ...UNCHANGED, status: 400 });
    }),
  );

  it.live("refuses a did:web account when its own site names another server", () =>
    Effect.gen(function* () {
      const result = yield* connectThrough({
        accounts: [
          {
            did: "did:web:brand.example",
            handle: "brand.example",
            pds: "https://pds.brand.example",
          },
        ],
        name: "web_did",
        serviceUrl: "https://pds.other.example",
        session: { did: "did:web:brand.example", handle: "brand.example" },
      });

      expect(result).toMatchObject({ ...UNCHANGED, status: 400 });
    }),
  );

  it.live("refuses a handle that the account's DID document does not list", () =>
    Effect.gen(function* () {
      const result = yield* connectThrough({
        accounts: [
          { did: "did:plc:own", handle: "own.example", pds: "https://pds.own.example" },
          VICTIM,
        ],
        name: "handle_not_listed",
        serviceUrl: "https://pds.own.example",
        session: { did: "did:plc:own", handle: VICTIM.handle },
      });

      expect(result).toMatchObject({ ...UNCHANGED, status: 400 });
      expect(result.message).toContain(VICTIM.handle);
    }),
  );

  it.live("refuses a listed handle that resolves to a different account", () =>
    Effect.gen(function* () {
      const result = yield* connectThrough({
        accounts: [
          {
            did: "did:plc:own",
            handle: "famous.example",
            handleResolvesTo: "did:plc:famous",
            pds: "https://pds.own.example",
          },
        ],
        name: "handle_elsewhere",
        serviceUrl: "https://pds.own.example",
        session: { did: "did:plc:own", handle: "famous.example" },
      });

      expect(result).toMatchObject({ ...UNCHANGED, status: 400 });
    }),
  );

  it.live("asks to try again when the DID directory does not answer", () =>
    Effect.gen(function* () {
      const result = yield* connectThrough({
        accounts: [VICTIM],
        directoryDown: true,
        name: "directory_down",
        serviceUrl: VICTIM.pds,
        session: VICTIM,
      });

      expect(result).toMatchObject({ ...UNCHANGED, status: 503 });
    }),
  );

  it.live("reconnects an account through the server its DID document names", () =>
    Effect.gen(function* () {
      const result = yield* connectThrough({
        accounts: [VICTIM],
        name: "own_server",
        serviceUrl: VICTIM.pds,
        session: VICTIM,
      });

      expect(result).toMatchObject({
        accountCount: 1,
        connectedServer: VICTIM.pds,
        connectedToken: "new_jwt",
        status: 200,
      });
    }),
  );

  it.live("connects a Bluesky-hosted account through bsky.social", () =>
    Effect.gen(function* () {
      const result = yield* connectThrough({
        accounts: [
          {
            did: "did:plc:hosted",
            handle: "hosted.bsky.social",
            pds: "https://morel.us-east.host.bsky.network",
          },
        ],
        name: "entryway",
        session: { did: "did:plc:hosted", handle: "hosted.bsky.social" },
      });

      expect(result).toMatchObject({ ...UNCHANGED, accountCount: 2, status: 200 });
    }),
  );

  it.live("does not let another host pass for a Bluesky-run server", () =>
    Effect.gen(function* () {
      const result = yield* connectThrough({
        accounts: [
          {
            did: "did:plc:hosted",
            handle: "hosted.bsky.social",
            pds: "https://morel.us-east.host.bsky.network",
          },
        ],
        name: "fake_entryway",
        serviceUrl: "https://bsky.social.other.example",
        session: { did: "did:plc:hosted", handle: "hosted.bsky.social" },
      });

      expect(result).toMatchObject({ ...UNCHANGED, status: 400 });
    }),
  );

  it.live("refuses a token refresh that answers for a different account", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { sharedLayer } = yield* makeConnectionHarness({
          onOutbound: () =>
            jsonReply({ accessJwt: "other_jwt", did: "did:plc:other", handle: "other.example" }),
        });
        const outcome = yield* refreshSocialOAuthToken({
          accountRefId: CONNECTED_ID,
          credentials: {
            accessToken: Redacted.make("victim_jwt"),
            externalAccountId: VICTIM.did,
            handle: `@${VICTIM.handle}`,
            serviceUrl: VICTIM.pds,
          },
          expiresAtMs: 0,
          platform: "bluesky",
          refreshToken: Redacted.make("victim_refresh"),
          scopes: "atproto.app-password",
          workspaceId: "ws_bsky_refresh",
          xAnalyticsOptIn: false,
        }).pipe(Effect.flip, Effect.provide(sharedLayer));

        expect(outcome.reason).toBe("Bluesky refreshSession returned a different account");
      }),
    ),
  );
});
