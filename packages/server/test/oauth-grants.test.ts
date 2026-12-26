import { createHash, randomBytes } from "node:crypto";
import * as ObjectHost from "@alchemy.run/effect-cluster/ObjectHost";
import { describe, expect, it } from "@effect/vitest";
import type { Actor } from "@peal/domain";
import type { WorkspaceRole } from "@peal/shared/Roles";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import { SqlClient } from "effect/sql/SqlClient";
import { AdAdapterRegistryLive, SocialAdapterRegistryLive } from "../src/adapters/Registry.ts";
import { AuthService, AuthServiceLive, SessionLive } from "../src/auth/AuthService.ts";
import {
  EnterpriseAuthError,
  PealBetterAuth,
  PealBetterAuthLive,
  sha256Base64UrlUnpadded,
} from "../src/auth/EnterpriseAuth.ts";
import { splitScopes } from "../src/auth/OAuthGrants.ts";
import { AdCredentialStoreVaultLive, TokenVaultLive } from "../src/auth/TokenVault.ts";
import { makePaymentProviderMemory } from "../src/billing/StripePaymentProvider.ts";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import {
  OperationalStore,
  OperationalStoreMemory,
  OperationalStorePostgres,
} from "../src/db/OperationalStore.ts";
import { PealFullServerRoutes } from "../src/http/PealHttpServer.ts";
import { MailerMemory, ReconnectAlertsLive } from "../src/mail/Mailer.ts";
import { MediaStorageMemory } from "../src/media/MediaStorage.ts";
import { PublicHttpFake } from "../src/outbound/PublicHttp.ts";
import { makeAdExecutorMemory, makePealRuntimeInMemory } from "../src/runtime/PealRuntime.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { PostHogServiceMemory } from "../src/telemetry/PostHogService.ts";
import { ErasureCascadeLive } from "../src/workers/ErasureWorker.ts";
import { PublishDispatcherLive } from "../src/workers/PostDispatchWorker.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"] ?? "";

const API = "https://api.peal.example";
const APP = "https://app.peal.example";
const MCP_RESOURCE = `${API}/api/mcp`;
const REDIRECT = "https://client.example/cb";
const AGENT_SCOPES = "openid offline_access workspace:read workspace:publish";

/** Better Auth trims `grant_type`, so each of these is a refresh to it. */
const REFRESH_GRANT_TYPES = ["refresh_token", "refresh_token ", " refresh_token\t"];

const ClientSchema = Schema.Struct({ client_id: Schema.String });
const OAuthErrorSchema = Schema.Struct({ error: Schema.String });
const RedirectSchema = Schema.Struct({ url: Schema.String });
const SignUpSchema = Schema.Struct({ user: Schema.Struct({ id: Schema.String }) });
const TokenSchema = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
});
type Tokens = typeof TokenSchema.Type;

const GrantSchema = Schema.Struct({
  clientId: Schema.String,
  clientName: Schema.String,
  id: Schema.String,
  memberEmail: Schema.String,
  scopes: Schema.Array(Schema.String),
  selfRegistered: Schema.Boolean,
  workspaceId: Schema.String,
});
const GrantListSchema = Schema.Struct({ grants: Schema.Array(GrantSchema) });

const OpaqueTokenSchema = Schema.Struct({ access_token: Schema.String });
const CreatedWorkspaceSchema = Schema.Struct({
  reply: Schema.Struct({ workspaceId: Schema.String }),
});
const ScimTokenSchema = Schema.Struct({ token: Schema.String });
const ScimUserSchema = Schema.Struct({ id: Schema.String });

const ConsentDetailsSchema = Schema.Struct({
  clientName: Schema.String,
  redirectHost: Schema.String,
  scopes: Schema.Array(Schema.String),
  selfRegistered: Schema.Boolean,
  workspaceIds: Schema.Array(Schema.String),
});

interface User {
  readonly cookie: string;
  readonly email: string;
  readonly id: string;
}

const makeAppLayer = (databaseUrl: string | null) => {
  const cfg = ServerConfigTest({
    apiUrl: API,
    appUrl: APP,
    billingEnabled: false,
    ...(databaseUrl !== null ? { databaseUrl: Option.some(Redacted.make(databaseUrl)) } : {}),
  });
  const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
  const sharedInfra = Layer.mergeAll(
    cfg,
    fakeHttp,
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
    SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
    AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, cfg))),
  );
  const storage =
    databaseUrl !== null
      ? OperationalStorePostgres.pipe(
          Layer.provideMerge(makePostgresSqlLayer(Redacted.make(databaseUrl))),
        )
      : OperationalStoreMemory;
  const baseInfra = Layer.mergeAll(sharedInfra, storage);
  const authAndVault = Layer.mergeAll(PealBetterAuthLive, TokenVaultLive).pipe(
    Layer.provide(baseInfra),
  );
  const fullInfra = Layer.mergeAll(
    baseInfra,
    authAndVault,
    AuthServiceLive.pipe(Layer.provide(Layer.mergeAll(baseInfra, authAndVault))),
    AdCredentialStoreVaultLive.pipe(Layer.provide(authAndVault)),
  );
  const externals = Layer.mergeAll(
    SessionLive,
    ErasureCascadeLive,
    ReconnectAlertsLive,
    makePaymentProviderMemory().layer,
    PublishDispatcherLive,
    makeAdExecutorMemory().layer,
  ).pipe(Layer.provide(fullInfra));

  return Layer.mergeAll(
    fullInfra,
    externals,
    makePealRuntimeInMemory().layer.pipe(Layer.provide(externals)),
  );
};

/** The real HTTP server with a browser-like client for sign-up, consent, and token exchange. */
const makeHarness = Effect.fn(function* (databaseUrl: string | null) {
  const context = yield* Layer.build(makeAppLayer(databaseUrl));
  const { dispose, handler } = HttpRouter.toWebHandler(
    PealFullServerRoutes.pipe(Layer.provide(Layer.succeedContext(context))),
    { disableLogger: true },
  );
  yield* Effect.addFinalizer(() => Effect.promise(dispose));

  return yield* Effect.gen(function* () {
    const auth = yield* AuthService;
    const betterAuth = yield* PealBetterAuth;
    const store = yield* OperationalStore;
    const maybeSql = yield* Effect.serviceOption(SqlClient);
    if (Option.isSome(maybeSql)) {
      yield* ObjectHost.migrate(maybeSql.value);
    }
    const suffix = randomBytes(6).toString("hex");

    const send = (
      path: string,
      init: {
        readonly body?: Readonly<Record<string, Schema.Json>>;
        readonly cookie?: string;
        readonly form?: Readonly<Record<string, string>>;
        readonly headers?: Readonly<Record<string, string>>;
        readonly method?: string;
      } = {},
    ) => {
      const headers = new globalThis.Headers({ origin: APP, ...init.headers });
      if (init.cookie !== undefined) {
        headers.set("cookie", init.cookie);
      }
      let body: string | undefined;
      if (init.body !== undefined) {
        headers.set("content-type", "application/json");
        body = JSON.stringify(init.body);
      } else if (init.form !== undefined) {
        headers.set("content-type", "application/x-www-form-urlencoded");
        body = new URLSearchParams(init.form).toString();
      }

      return Effect.promise(() =>
        handler(
          new Request(`${API}${path}`, {
            ...(body !== undefined ? { body } : {}),
            headers,
            method: init.method ?? (body !== undefined ? "POST" : "GET"),
          }),
        ),
      );
    };

    const json = <S extends Schema.Decoder<unknown, never>>(response: Response, schema: S) =>
      Effect.promise(() => response.json()).pipe(Effect.map(Schema.decodeUnknownSync(schema)));

    const signUp = Effect.fn(function* (name: string) {
      const email = `${name}-${suffix}@peal.example`;
      const res = yield* send("/api/auth/sign-up/email", {
        body: { email, name, password: "Synthetic-Pass!2026" },
      });
      expect(res.status).toBe(200);
      const cookie = res.headers
        .getSetCookie()
        .map((entry) => entry.split(";")[0] ?? "")
        .join("; ");
      const { user } = yield* json(res, SignUpSchema);

      return { cookie, email, id: user.id } satisfies User;
    });

    const join = (user: User, workspaceId: string, role: WorkspaceRole) =>
      store.upsertMembership({
        email: user.email,
        mfaEnabled: false,
        name: user.email,
        role,
        userId: user.id,
        workspaceId,
      });

    const registerClient = Effect.fn(function* (
      clientName: string,
      redirectUri: string = REDIRECT,
      applicationType: "native" | "web" = "web",
    ) {
      const res = yield* send("/api/auth/oauth2/register", {
        body: {
          application_type: applicationType,
          client_name: clientName,
          grant_types: ["authorization_code", "refresh_token"],
          redirect_uris: [redirectUri],
          response_types: ["code"],
          scope: AGENT_SCOPES,
          token_endpoint_auth_method: "none",
        },
      });
      expect(res.status).toBe(201);

      return (yield* json(res, ClientSchema)).client_id;
    });

    /** Opens the authorization link and returns where Peal sends the browser next. */
    const authorize = Effect.fn(function* (
      user: User,
      clientId: string,
      options: {
        readonly claims?: string;
        readonly redirectUri?: string;
        readonly resource?: string | null;
        readonly scope?: string;
      } = {},
    ) {
      const resource = options.resource === undefined ? MCP_RESOURCE : options.resource;
      const verifier = randomBytes(32).toString("base64url");
      const query = new URLSearchParams({
        client_id: clientId,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        redirect_uri: options.redirectUri ?? REDIRECT,
        response_type: "code",
        scope: options.scope ?? AGENT_SCOPES,
        state: "state-1",
        ...(options.claims !== undefined ? { claims: options.claims } : {}),
        ...(resource !== null ? { resource } : {}),
      });
      const res = yield* send(`/api/auth/oauth2/authorize?${query.toString()}`, {
        cookie: user.cookie,
      });
      const location = res.headers.get("location") ?? "";

      return { location, oauthQuery: location.split("?")[1] ?? "", verifier };
    });

    const consent = (
      user: User,
      oauthQuery: string,
      workspaceId: string | number | null | undefined,
      accept = true,
    ) =>
      send("/api/auth/oauth2/consent", {
        body: {
          accept,
          oauth_query: oauthQuery,
          ...(workspaceId !== undefined ? { workspace_id: workspaceId } : {}),
        },
        cookie: user.cookie,
      });

    const connect = Effect.fn(function* (
      user: User,
      clientId: string,
      workspaceId: string | undefined,
      scope?: string,
    ) {
      const started = yield* authorize(user, clientId, scope !== undefined ? { scope } : {});
      expect(started.location.split("?")[0]).toBe(`${APP}/oauth/consent`);
      const approved = yield* consent(user, started.oauthQuery, workspaceId);
      expect(approved.status).toBe(200);
      const { url } = yield* json(approved, RedirectSchema);
      const code = new URL(url).searchParams.get("code") ?? "";
      expect(code.length).toBeGreaterThan(0);
      const res = yield* send("/api/auth/oauth2/token", {
        form: {
          client_id: clientId,
          code,
          code_verifier: started.verifier,
          grant_type: "authorization_code",
          redirect_uri: REDIRECT,
          resource: MCP_RESOURCE,
        },
      });
      expect(res.status).toBe(200);

      return yield* json(res, TokenSchema);
    });

    /** Runs a domain command as a signed-in person, in the workspace it names if it names one. */
    const command = (user: User, name: string, input: Readonly<Record<string, string>>) =>
      send(`/v1/${name}`, {
        body: { input },
        cookie: user.cookie,
        ...(input["workspaceId"] !== undefined
          ? { headers: { "x-peal-workspace-id": input["workspaceId"] } }
          : {}),
      }).pipe(
        Effect.tap((res) =>
          res.status === 200
            ? Effect.void
            : Effect.promise(() => res.text()).pipe(
                Effect.flatMap((text) => Effect.die(new Error(`${name}: ${text}`))),
              ),
        ),
      );

    const createTeam = Effect.fn(function* (owner: User) {
      const created = yield* command(owner, "CreateWorkspace", {
        name: "Synthetic Team",
        ownerId: owner.id,
        slug: `team-${suffix}`,
        timeZone: "UTC",
      });

      return (yield* json(created, CreatedWorkspaceSchema)).reply.workspaceId;
    });

    /** Stores a grant with working tokens for someone who has no browser session to approve it. */
    const storeGrant = Effect.fn(function* (userId: string, clientId: string, workspaceId: string) {
      const accessToken = randomBytes(24).toString("hex");
      const refreshToken = randomBytes(24).toString("hex");
      const accessHash = yield* sha256Base64UrlUnpadded(accessToken);
      const refreshHash = yield* sha256Base64UrlUnpadded(refreshToken);
      const now = new Date();
      const expiresAt = new Date(Date.now() + 3_600_000);
      const shared = {
        clientId,
        createdAt: now,
        referenceId: workspaceId,
        scopes: AGENT_SCOPES.split(" "),
        userId,
      };
      yield* Effect.promise(async () => {
        const { adapter } = await betterAuth.auth.$context;
        await adapter.create({
          data: { ...shared, resources: [MCP_RESOURCE], updatedAt: now },
          model: "oauthConsent",
        });
        await adapter.create({
          data: { ...shared, expiresAt, token: accessHash },
          model: "oauthAccessToken",
        });
        await adapter.create({
          data: { ...shared, expiresAt, token: refreshHash },
          model: "oauthRefreshToken",
        });
      });

      return { access_token: accessToken, refresh_token: refreshToken } satisfies Tokens;
    });

    const refresh = (clientId: string, refreshToken: string, grantType = "refresh_token") =>
      send("/api/auth/oauth2/token", {
        form: {
          client_id: clientId,
          grant_type: grantType,
          refresh_token: refreshToken,
          resource: MCP_RESOURCE,
        },
      });

    const expectRefreshRefused = Effect.fn(function* (clientId: string, refreshToken: string) {
      for (const grantType of REFRESH_GRANT_TYPES) {
        const res = yield* refresh(clientId, refreshToken, grantType);
        expect(res.status).toBe(400);
        expect((yield* json(res, OAuthErrorSchema)).error).toBe("invalid_grant");
      }
    });

    /** Checks which workspace a bearer token acts in. Null means the token is refused. */
    const expectWorkspace = (
      expected: string | null,
      accessToken: string,
      requestedWorkspaceId?: string,
    ) =>
      auth
        .resolveHeaders(
          Headers.fromInput({
            authorization: `Bearer ${accessToken}`,
            ...(requestedWorkspaceId !== undefined
              ? { "x-peal-workspace-id": requestedWorkspaceId }
              : {}),
          }),
        )
        .pipe(
          Effect.map((actor: Actor) => (actor._tag === "Member" ? actor.workspaceId : null)),
          Effect.orElseSucceed(() => null),
          Effect.map((workspaceId) => {
            expect(workspaceId).toBe(expected);
          }),
        );

    const grantsAt = Effect.fn(function* (user: User, path: string) {
      const res = yield* send(path, { cookie: user.cookie });
      expect(res.status).toBe(200);

      return (yield* json(res, GrantListSchema)).grants;
    });

    return {
      auth,
      authorize,
      betterAuth,
      command,
      connect,
      createTeam,
      consent,
      expectRefreshRefused,
      expectWorkspace,
      grantsAt,
      join,
      json,
      refresh,
      registerClient,
      send,
      signUp,
      store,
      storeGrant,
      ws: (name: string) => `ws_${name}_${suffix}`,
    };
  }).pipe(Effect.provide(Layer.succeedContext(context)));
});

type Harness = Effect.Success<ReturnType<typeof makeHarness>>;

describe("scopes of a grant", () => {
  it("are none for an empty text, and separate words otherwise", () => {
    expect(splitScopes("")).toEqual([]);
    expect(splitScopes(" openid  workspace:read ")).toEqual(["openid", "workspace:read"]);
    expect(splitScopes(["openid"])).toEqual(["openid"]);
  });
});

const grantSuite = (
  run: (
    body: (harness: Harness) => Effect.Effect<void, unknown, Scope.Scope>,
  ) => () => Effect.Effect<void, unknown, Scope.Scope>,
) => {
  it.live(
    "limits a token to the workspace chosen at consent, also after a refresh",
    run((t) =>
      Effect.gen(function* () {
        const alice = yield* t.signUp("alice");
        // The first workspace by id is the one an unbound token used to fall back to.
        const other = t.ws("a_other");
        const chosen = t.ws("b_chosen");
        yield* t.join(alice, other, "owner");
        yield* t.join(alice, chosen, "owner");
        const clientId = yield* t.registerClient("Synthetic Agent");

        const tokens = yield* t.connect(alice, clientId, chosen);
        yield* t.expectWorkspace(chosen, tokens.access_token);
        yield* t.expectWorkspace(chosen, tokens.access_token, chosen);
        yield* t.expectWorkspace(null, tokens.access_token, other);

        const refreshed = yield* t.refresh(clientId, tokens.refresh_token);
        expect(refreshed.status).toBe(200);
        const next = yield* t.json(refreshed, TokenSchema);
        yield* t.expectWorkspace(chosen, next.access_token);
        yield* t.expectWorkspace(null, next.access_token, other);
      }),
    ),
  );

  it.live(
    "refuses consent without a workspace, or for a workspace the user is not a member of",
    run((t) =>
      Effect.gen(function* () {
        const alice = yield* t.signUp("alice");
        const mallory = yield* t.signUp("mallory");
        const mine = t.ws("mine");
        const theirs = t.ws("theirs");
        yield* t.join(alice, mine, "owner");
        yield* t.join(mallory, theirs, "owner");
        const clientId = yield* t.registerClient("Synthetic Agent");
        const { oauthQuery } = yield* t.authorize(alice, clientId);

        for (const missing of [undefined, null, "", 5]) {
          expect((yield* t.consent(alice, oauthQuery, missing)).status).toBe(400);
        }
        expect((yield* t.consent(alice, oauthQuery, theirs)).status).toBe(403);
        // None of the refused approvals left a grant behind, so the page still shows.
        const grants = yield* t.grantsAt(alice, "/api/oauth-grants");
        expect(grants).toEqual([]);
        const { location } = yield* t.authorize(alice, clientId);
        expect(location.split("?")[0]).toBe(`${APP}/oauth/consent`);
        // Refusing access never needs a workspace.
        expect((yield* t.consent(alice, oauthQuery, undefined, false)).status).toBe(200);
      }),
    ),
  );

  it.live(
    "rejects editors and approvers from authorizing OAuth/MCP consent (403) and hides non-owned workspaces",
    run((t) =>
      Effect.gen(function* () {
        const editor = yield* t.signUp("editor");
        const approver = yield* t.signUp("approver");
        const team = t.ws("team");
        const owned = t.ws("owned");
        yield* t.join(editor, team, "editor");
        yield* t.join(editor, owned, "owner");
        yield* t.join(approver, team, "approver");
        const clientId = yield* t.registerClient("Synthetic DCR Agent");

        const editorAuth = yield* t.authorize(editor, clientId);
        const editorDetailsRes = yield* t.send("/api/auth/oauth2/consent-details", {
          body: { oauth_query: editorAuth.oauthQuery },
          cookie: editor.cookie,
        });
        expect(editorDetailsRes.status).toBe(200);
        const editorDetails = yield* t.json(editorDetailsRes, ConsentDetailsSchema);
        expect(editorDetails.workspaceIds).toEqual([owned]);

        expect((yield* t.consent(editor, editorAuth.oauthQuery, team)).status).toBe(403);
        const editorGrants = yield* t.grantsAt(editor, "/api/oauth-grants");
        expect(editorGrants).toEqual([]);

        const approverAuth = yield* t.authorize(approver, clientId);
        const approverDetailsRes = yield* t.send("/api/auth/oauth2/consent-details", {
          body: { oauth_query: approverAuth.oauthQuery },
          cookie: approver.cookie,
        });
        expect(approverDetailsRes.status).toBe(200);
        const approverDetails = yield* t.json(approverDetailsRes, ConsentDetailsSchema);
        expect(approverDetails.workspaceIds).toEqual([]);

        expect((yield* t.consent(approver, approverAuth.oauthQuery, team)).status).toBe(403);
        const approverGrants = yield* t.grantsAt(approver, "/api/oauth-grants");
        expect(approverGrants).toEqual([]);
      }),
    ),
  );

  it.live(
    "stops working when the member leaves the workspace",
    run((t) =>
      Effect.gen(function* () {
        const alice = yield* t.signUp("alice");
        const left = t.ws("a_left");
        const kept = t.ws("b_kept");
        yield* t.join(alice, left, "owner");
        yield* t.join(alice, kept, "owner");
        const clientId = yield* t.registerClient("Synthetic Agent");
        const tokens = yield* t.connect(alice, clientId, left);
        yield* t.expectWorkspace(left, tokens.access_token);

        yield* t.store.deleteMembership(left, alice.id);

        yield* t.expectWorkspace(null, tokens.access_token);
        yield* t.expectRefreshRefused(clientId, tokens.refresh_token);
      }),
    ),
  );

  it.live(
    "deletes a member's grants on removal, and one that was left behind when they rejoin",
    run((t) =>
      Effect.gen(function* () {
        const owner = yield* t.signUp("owner");
        const alice = yield* t.signUp("alice");
        yield* Effect.promise(async () => {
          const { internalAdapter } = await t.betterAuth.auth.$context;
          await internalAdapter.updateUser(alice.id, { emailVerified: true });
        });
        const kept = t.ws("kept");
        yield* t.join(alice, kept, "owner");
        const team = yield* t.createTeam(owner);
        const joinTeam = Effect.fn(function* (invitationId: string) {
          yield* t.command(owner, "InviteMember", {
            email: alice.email,
            invitationId,
            role: "owner",
            workspaceId: team,
          });
          yield* t.command(alice, "AcceptInvitation", {
            email: alice.email,
            invitationId,
            userId: alice.id,
            workspaceId: team,
          });
        });
        const removeAlice = t.command(owner, "RemoveMember", {
          userId: alice.id,
          workspaceId: team,
        });
        const grantsInTeam = t.grantsAt(owner, `/api/enterprise/${team}/oauth-grants`);
        const clientId = yield* t.registerClient("Synthetic Agent");

        yield* joinTeam(t.ws("inv_1"));
        const tokens = yield* t.connect(alice, clientId, team);
        const elsewhere = yield* t.connect(alice, clientId, kept);
        const owners = yield* t.connect(owner, clientId, team);
        yield* t.expectWorkspace(team, tokens.access_token);

        yield* removeAlice;
        expect((yield* grantsInTeam).map((grant) => grant.memberEmail)).toEqual([owner.email]);
        expect(
          (yield* t.grantsAt(alice, "/api/oauth-grants")).map((grant) => grant.workspaceId),
        ).toEqual([kept]);
        yield* t.expectWorkspace(null, tokens.access_token);

        // A consent that raced the removal, or that the removal failed to delete.
        const leftBehind = yield* t.storeGrant(alice.id, clientId, team);
        yield* t.expectWorkspace(null, leftBehind.access_token);

        yield* joinTeam(t.ws("inv_2"));
        for (const old of [tokens, leftBehind]) {
          yield* t.expectWorkspace(null, old.access_token);
          yield* t.expectRefreshRefused(clientId, old.refresh_token);
        }
        yield* t.expectWorkspace(kept, elsewhere.access_token);
        yield* t.expectWorkspace(team, owners.access_token);
        const again = yield* t.connect(alice, clientId, team);
        yield* t.expectWorkspace(team, again.access_token);

        // A removal whose operational record was still there when they rejoined.
        yield* removeAlice;
        yield* t.join(alice, team, "editor");
        const survived = yield* t.storeGrant(alice.id, clientId, team);
        yield* t.expectWorkspace(team, survived.access_token);
        yield* joinTeam(t.ws("inv_3"));
        yield* t.expectWorkspace(null, survived.access_token);
        yield* t.expectRefreshRefused(clientId, survived.refresh_token);
      }),
    ),
    20_000,
  );

  it.live(
    "deletes an earlier grant when a join that could not delete it is sent again",
    run((t) =>
      Effect.gen(function* () {
        const owner = yield* t.signUp("owner");
        const alice = yield* t.signUp("alice");
        yield* Effect.promise(async () => {
          const { internalAdapter } = await t.betterAuth.auth.$context;
          await internalAdapter.updateUser(alice.id, { emailVerified: true });
        });
        const team = yield* t.createTeam(owner);
        const clientId = yield* t.registerClient("Synthetic Agent");
        // A membership record, and a grant, that an earlier removal has not reached yet.
        yield* t.join(alice, team, "owner");
        const survived = yield* t.storeGrant(alice.id, clientId, team);
        yield* t.expectWorkspace(team, survived.access_token);

        const invitationId = t.ws("inv");
        const invitation = { email: alice.email, invitationId, workspaceId: team };
        yield* t.command(owner, "InviteMember", { ...invitation, role: "owner" });
        const accept = t.send("/v1/AcceptInvitation", {
          body: { commandId: t.ws("accept"), input: { ...invitation, userId: alice.id } },
          cookie: alice.cookie,
        });
        const { deleteMemberOAuthGrants } = t.betterAuth;
        const failing = {
          deleteMemberOAuthGrants: () =>
            Effect.fail(new EnterpriseAuthError({ reason: "synthetic outage" })),
        };
        Object.assign(t.betterAuth, failing);
        const failed = yield* accept.pipe(
          Effect.ensuring(
            Effect.sync(() => Object.assign(t.betterAuth, { deleteMemberOAuthGrants })),
          ),
        );
        expect(failed.status).toBe(500);

        const finished = yield* accept;
        expect(finished.status).toBe(200);
        yield* t.expectWorkspace(null, survived.access_token);
        yield* t.expectRefreshRefused(clientId, survived.refresh_token);
        expect((yield* t.store.getMembership(team, alice.id))?.role).toBe("owner");

        // Sending it once more leaves a connection made since then alone.
        const current = yield* t.connect(alice, clientId, team);
        expect((yield* accept).status).toBe(200);
        yield* t.expectWorkspace(team, current.access_token);
      }),
    ),
    20_000,
  );

  it.live(
    "deletes a member's grants when the company directory deactivates them",
    run((t) =>
      Effect.gen(function* () {
        const owner = yield* t.signUp("owner");
        const team = yield* t.createTeam(owner);
        const domain = `${t.ws("directory").replaceAll("_", "-")}.example`;
        yield* t.store.upsertSamlConfig({
          acsUrl: "",
          certificate: "",
          domain,
          domainVerified: true,
          enabled: false,
          entityId: "",
          issuer: "",
          metadataUrl: "",
          providerId: `peal_${team}`,
          workspaceId: team,
        });
        const clientId = yield* t.registerClient("Synthetic Agent");
        const rotated = yield* t.send(`/api/enterprise/${team}/scim/rotate-token`, {
          cookie: owner.cookie,
          method: "POST",
        });
        expect(rotated.status).toBe(200);
        const scim = { authorization: `Bearer ${(yield* t.json(rotated, ScimTokenSchema)).token}` };
        const email = `provisioned@${domain}`;
        const created = yield* t.send("/api/auth/scim/v2/Users", {
          body: {
            active: true,
            displayName: "Provisioned Member",
            emails: [{ primary: true, value: email }],
            schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
            userName: email,
          },
          headers: scim,
        });
        expect(created.status).toBe(201);
        const scimUser = yield* t.json(created, ScimUserSchema);
        const setEntry = Effect.fn(function* (path: string, value: boolean | string) {
          const res = yield* t.send(`/api/auth/scim/v2/Users/${scimUser.id}`, {
            body: {
              Operations: [{ op: "replace", path, value }],
              schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
            },
            headers: scim,
            method: "PATCH",
          });
          expect(res.status).toBe(200);
        });
        const member = (yield* t.store.listWorkspaceMembers(team)).find(
          (entry) => entry.email === email,
        );
        const memberId = member?.userId ?? "";
        const tokens = yield* t.storeGrant(memberId, clientId, team);
        yield* t.expectWorkspace(team, tokens.access_token);
        // A sync that changes nothing keeps the grant.
        yield* setEntry("active", true);
        yield* t.expectWorkspace(team, tokens.access_token);

        yield* setEntry("active", false);
        const remaining = yield* t.grantsAt(owner, `/api/enterprise/${team}/oauth-grants`);
        expect(remaining).toEqual([]);
        const leftBehind = yield* t.storeGrant(memberId, clientId, team);

        yield* setEntry("active", true);
        expect((yield* t.store.getMembership(team, memberId))?.role).toBe("editor");
        for (const old of [tokens, leftBehind]) {
          yield* t.expectWorkspace(null, old.access_token);
          yield* t.expectRefreshRefused(clientId, old.refresh_token);
        }

        // A removal whose operational record was still there when the directory added them back.
        yield* t.command(owner, "RemoveMember", { userId: memberId, workspaceId: team });
        yield* t.join({ cookie: "", email, id: memberId }, team, "editor");
        const survived = yield* t.storeGrant(memberId, clientId, team);
        yield* t.expectWorkspace(team, survived.access_token);
        yield* setEntry("displayName", "Added Back");
        expect((yield* t.store.getMembership(team, memberId))?.role).toBe("editor");
        yield* t.expectWorkspace(null, survived.access_token);
        yield* t.expectRefreshRefused(clientId, survived.refresh_token);
      }),
    ),
    20_000,
  );

  it.live(
    "keeps a refresh token dead after its consent was removed, also once approved again",
    run((t) =>
      Effect.gen(function* () {
        const alice = yield* t.signUp("alice");
        const workspaceId = t.ws("mine");
        yield* t.join(alice, workspaceId, "owner");
        const clientId = yield* t.registerClient("Synthetic Agent");
        const before = yield* t.connect(alice, clientId, workspaceId);
        const [grant] = yield* t.grantsAt(alice, "/api/oauth-grants");

        // Removes the consent alone, so the refresh token's row survives.
        const removed = yield* t.send("/api/auth/oauth2/delete-consent", {
          body: { id: grant?.id ?? "" },
          cookie: alice.cookie,
        });
        expect(removed.status).toBe(200);
        yield* t.expectRefreshRefused(clientId, before.refresh_token);

        yield* Effect.sleep("1100 millis");
        const after = yield* t.connect(alice, clientId, workspaceId);
        yield* t.expectRefreshRefused(clientId, before.refresh_token);
        // The check doesn't get in the way of a current token.
        expect((yield* t.refresh(clientId, after.refresh_token, "refresh_token ")).status).toBe(
          200,
        );
      }),
    ),
    20_000,
  );

  it.live(
    "refuses grants stored without a workspace and asks for consent again",
    run((t) =>
      Effect.gen(function* () {
        const alice = yield* t.signUp("alice");
        const workspaceId = t.ws("only");
        yield* t.join(alice, workspaceId, "owner");
        const clientId = yield* t.registerClient("Synthetic Agent");
        const opaque = randomBytes(24).toString("hex");
        const refreshToken = randomBytes(24).toString("hex");
        const now = new Date();
        const expiresAt = new Date(Date.now() + 3_600_000);
        const shared = {
          clientId,
          createdAt: now,
          scopes: AGENT_SCOPES.split(" "),
          userId: alice.id,
        };
        const accessHash = yield* sha256Base64UrlUnpadded(opaque);
        const refreshHash = yield* sha256Base64UrlUnpadded(refreshToken);
        yield* Effect.promise(async () => {
          const { adapter } = await t.betterAuth.auth.$context;
          await adapter.create({
            data: { ...shared, resources: [MCP_RESOURCE], updatedAt: now },
            model: "oauthConsent",
          });
          await adapter.create({
            data: { ...shared, expiresAt, token: accessHash },
            model: "oauthAccessToken",
          });
          await adapter.create({
            data: { ...shared, expiresAt, token: refreshHash },
            model: "oauthRefreshToken",
          });
        });

        yield* t.expectWorkspace(null, opaque);
        yield* t.expectWorkspace(null, opaque, workspaceId);
        expect((yield* t.refresh(clientId, refreshToken)).status).toBe(400);
        const { location } = yield* t.authorize(alice, clientId);
        expect(location.split("?")[0]).toBe(`${APP}/oauth/consent`);
      }),
    ),
  );

  it.live(
    "keeps a workspace's own OAuth app inside that workspace",
    run((t) =>
      Effect.gen(function* () {
        const alice = yield* t.signUp("alice");
        const home = t.ws("home");
        const other = t.ws("other");
        yield* t.join(alice, home, "owner");
        yield* t.join(alice, other, "owner");
        const clientId = yield* t.registerClient("Workspace App");
        yield* t.store.createOAuthApp({
          clientId,
          createdAtIso: "2026-12-17T00:00:00.000Z",
          createdByUserId: alice.id,
          id: `oapp_${randomBytes(8).toString("hex")}`,
          name: "Workspace App",
          redirectUri: REDIRECT,
          scopes: ["workspace:read"],
          status: "active",
          workspaceId: home,
        });
        const { oauthQuery } = yield* t.authorize(alice, clientId);

        expect((yield* t.consent(alice, oauthQuery, other)).status).toBe(403);
        const details = yield* t.send("/api/auth/oauth2/consent-details", {
          body: { oauth_query: oauthQuery },
          cookie: alice.cookie,
        });
        expect(details.status).toBe(200);
        const shown = yield* t.json(details, ConsentDetailsSchema);
        expect(shown.selfRegistered).toBe(false);
        expect(shown.workspaceIds).toEqual([home]);
        const tokens = yield* t.connect(alice, clientId, home);
        yield* t.expectWorkspace(home, tokens.access_token);
      }),
    ),
  );

  it.live(
    "describes the client on the consent page from the signed request",
    run((t) =>
      Effect.gen(function* () {
        const alice = yield* t.signUp("alice");
        const workspaceId = t.ws("mine");
        yield* t.join(alice, workspaceId, "owner");
        const clientId = yield* t.registerClient("  Peal\u202E Official\n Agent  ");
        const { oauthQuery } = yield* t.authorize(alice, clientId);
        const detailsOf = (query: string, cookie?: string) =>
          t.send("/api/auth/oauth2/consent-details", {
            body: { oauth_query: query },
            ...(cookie !== undefined ? { cookie } : {}),
          });

        const res = yield* detailsOf(oauthQuery, alice.cookie);
        expect(res.status).toBe(200);
        const shown = yield* t.json(res, ConsentDetailsSchema);
        expect(shown).toEqual({
          clientName: "Peal Official Agent",
          redirectHost: "client.example",
          scopes: AGENT_SCOPES.split(" "),
          selfRegistered: true,
          workspaceIds: [workspaceId],
        });

        const forged = new URLSearchParams(oauthQuery);
        forged.set("redirect_uri", "https://trusted.example/cb");
        expect((yield* detailsOf(forged.toString(), alice.cookie)).status).toBe(400);
        expect((yield* detailsOf(oauthQuery)).status).toBe(401);

        const nativeUri = "http://127.0.0.1:33418/callback";
        const nativeClient = yield* t.registerClient("Desktop Agent", nativeUri, "native");
        const native = yield* t.authorize(alice, nativeClient, { redirectUri: nativeUri });
        const nativeRes = yield* detailsOf(native.oauthQuery, alice.cookie);
        expect((yield* t.json(nativeRes, ConsentDetailsSchema)).redirectHost).toBe(
          "127.0.0.1:33418",
        );
      }),
    ),
  );

  it.live(
    "gives a client only the personal details its visible scopes name",
    run((t) =>
      Effect.gen(function* () {
        const alice = yield* t.signUp("alice");
        const workspaceId = t.ws("mine");
        yield* t.join(alice, workspaceId, "owner");
        const clientId = yield* t.registerClient("Synthetic Agent");
        const claims = JSON.stringify({
          userinfo: {
            email: { essential: true },
            email_verified: null,
            family_name: null,
            given_name: null,
            name: null,
            picture: null,
          },
        });
        // Without a resource the token is opaque, the only kind that carries requested claims.
        const userInfoFor = Effect.fn(function* (scope: string) {
          const started = yield* t.authorize(alice, clientId, { claims, resource: null, scope });
          const approved = yield* t.consent(alice, started.oauthQuery, workspaceId);
          expect(approved.status).toBe(200);
          const { url } = yield* t.json(approved, RedirectSchema);
          const exchanged = yield* t.send("/api/auth/oauth2/token", {
            form: {
              client_id: clientId,
              code: new URL(url).searchParams.get("code") ?? "",
              code_verifier: started.verifier,
              grant_type: "authorization_code",
              redirect_uri: REDIRECT,
            },
          });
          expect(exchanged.status).toBe(200);
          const { access_token: token } = yield* t.json(exchanged, OpaqueTokenSchema);
          const res = yield* t.send("/api/auth/oauth2/userinfo", {
            headers: { authorization: `Bearer ${token}` },
          });
          expect(res.status).toBe(200);

          return yield* t.json(res, Schema.Record(Schema.String, Schema.Json));
        });

        const anonymous = yield* userInfoFor("openid");
        expect(anonymous).toEqual({ sub: alice.id });
        const withEmail = yield* userInfoFor("openid email");
        expect(withEmail).toEqual({
          email: alice.email,
          email_verified: false,
          sub: alice.id,
        });
      }),
    ),
  );

  it.live(
    "lists a user's own grants and stops every token as soon as one is revoked",
    run((t) =>
      Effect.gen(function* () {
        const alice = yield* t.signUp("alice");
        const bob = yield* t.signUp("bob");
        const first = t.ws("a_first");
        const second = t.ws("b_second");
        yield* t.join(alice, first, "owner");
        yield* t.join(alice, second, "owner");
        yield* t.join(bob, first, "owner");
        const clientId = yield* t.registerClient("Synthetic Agent");
        const inFirst = yield* t.connect(alice, clientId, first);
        const inSecond = yield* t.connect(alice, clientId, second);
        const bobs = yield* t.connect(bob, clientId, first);

        const mine = yield* t.grantsAt(alice, "/api/oauth-grants");
        expect(mine.map((grant) => grant.workspaceId).toSorted()).toEqual([first, second]);
        expect(mine.every((grant) => grant.selfRegistered && grant.clientId === clientId)).toBe(
          true,
        );
        expect(mine.every((grant) => grant.memberEmail === alice.email)).toBe(true);
        const target = mine.find((grant) => grant.workspaceId === first);

        // Another member can neither see nor revoke it.
        const revokePath = `/api/oauth-grants/${target?.id ?? ""}`;
        expect((yield* t.send(revokePath, { cookie: bob.cookie, method: "DELETE" })).status).toBe(
          404,
        );
        expect((yield* t.send(revokePath, { method: "DELETE" })).status).toBe(401);
        // An agent can't manage grants with its own token.
        expect(
          (yield* t.send("/api/oauth-grants", {
            headers: { authorization: `Bearer ${inFirst.access_token}` },
          })).status,
        ).toBe(403);

        expect((yield* t.send(revokePath, { cookie: alice.cookie, method: "DELETE" })).status).toBe(
          200,
        );

        yield* t.expectWorkspace(null, inFirst.access_token);
        expect((yield* t.refresh(clientId, inFirst.refresh_token)).status).toBe(400);
        const userInfo = yield* t.send("/api/auth/oauth2/userinfo", {
          headers: { authorization: `Bearer ${inFirst.access_token}` },
        });
        expect(userInfo.status).toBe(401);
        // The same client keeps its other grants.
        yield* t.expectWorkspace(second, inSecond.access_token);
        expect((yield* t.refresh(clientId, inSecond.refresh_token)).status).toBe(200);
        yield* t.expectWorkspace(first, bobs.access_token);
        expect(
          (yield* t.grantsAt(alice, "/api/oauth-grants")).map((grant) => grant.workspaceId),
        ).toEqual([second]);

        // Tokens issued before the revocation stay dead when the user approves again.
        yield* Effect.sleep("1100 millis");
        const again = yield* t.connect(alice, clientId, first);
        yield* t.expectWorkspace(first, again.access_token);
        yield* t.expectWorkspace(null, inFirst.access_token);
      }),
    ),
    20_000,
  );

  it.live(
    "lets owners list and revoke every agent in their workspace, and members only their own",
    run((t) =>
      Effect.gen(function* () {
        const owner = yield* t.signUp("owner");
        const editor = yield* t.signUp("editor");
        const outsider = yield* t.signUp("outsider");
        const workspaceId = t.ws("team");
        const elsewhere = t.ws("elsewhere");
        yield* t.join(owner, workspaceId, "owner");
        yield* t.join(editor, workspaceId, "editor");
        yield* t.join(editor, elsewhere, "owner");
        yield* t.join(outsider, elsewhere, "owner");
        const clientId = yield* t.registerClient("Synthetic Agent");
        const ownerTokens = yield* t.connect(owner, clientId, workspaceId);
        // Simulate a pre-existing grant (e.g., before role demotion) for the editor in `workspaceId`.
        const editorTokens = yield* t.storeGrant(editor.id, clientId, workspaceId);
        const editorElsewhere = yield* t.connect(editor, clientId, elsewhere);
        const path = `/api/enterprise/${workspaceId}/oauth-grants`;

        const seenByOwner = yield* t.grantsAt(owner, path);
        expect(seenByOwner.map((grant) => grant.memberEmail).toSorted()).toEqual(
          [editor.email, owner.email].toSorted(),
        );
        const seenByEditor = yield* t.grantsAt(editor, path);
        expect(seenByEditor.map((grant) => grant.memberEmail)).toEqual([editor.email]);
        expect((yield* t.send(path, { cookie: outsider.cookie })).status).toBe(403);

        const idOf = (email: string) =>
          seenByOwner.find((grant) => grant.memberEmail === email)?.id ?? "";
        const revoke = (user: User, grantId: string) =>
          t.send(`${path}/${grantId}`, { cookie: user.cookie, method: "DELETE" });
        expect((yield* revoke(editor, idOf(owner.email))).status).toBe(404);
        // An owner can't reach a grant that acts in another workspace.
        const elsewhereGrant = (yield* t.grantsAt(editor, "/api/oauth-grants")).find(
          (grant) => grant.workspaceId === elsewhere,
        );
        expect((yield* revoke(owner, elsewhereGrant?.id ?? "")).status).toBe(404);
        expect((yield* revoke(owner, idOf(editor.email))).status).toBe(200);

        yield* t.expectWorkspace(null, editorTokens.access_token);
        yield* t.expectWorkspace(workspaceId, ownerTokens.access_token);
        yield* t.expectWorkspace(elsewhere, editorElsewhere.access_token);
        const audit = yield* t.store.listAuditEvents(workspaceId, 10);
        expect(audit.some((event) => event.action === "oauth_grant.revoked")).toBe(true);
      }),
    ),
    20_000,
  );

  it.live(
    "never gives a token more scopes than the grant holds now",
    run((t) =>
      Effect.gen(function* () {
        const alice = yield* t.signUp("alice");
        const workspaceId = t.ws("mine");
        yield* t.join(alice, workspaceId, "owner");
        const clientId = yield* t.registerClient("Synthetic Agent");
        const broad = yield* t.connect(alice, clientId, workspaceId);
        yield* t.connect(alice, clientId, workspaceId, "openid offline_access workspace:read");

        const actor = yield* t.auth.resolveHeaders(
          Headers.fromInput({ authorization: `Bearer ${broad.access_token}` }),
        );
        expect(
          actor._tag === "Member" && actor.via._tag === "OAuthMcp" && actor.via.scopes,
        ).toEqual(["workspace:read"]);
      }),
    ),
  );

  it.live(
    "deletes a workspace's grants with the workspace",
    run((t) =>
      Effect.gen(function* () {
        const alice = yield* t.signUp("alice");
        const erased = t.ws("erased");
        const kept = t.ws("kept");
        yield* t.join(alice, erased, "owner");
        yield* t.join(alice, kept, "owner");
        const clientId = yield* t.registerClient("Synthetic Agent");
        const gone: Tokens = yield* t.connect(alice, clientId, erased);
        const stays = yield* t.connect(alice, clientId, kept);

        yield* t.betterAuth.deleteWorkspaceAuthDataStrict(erased);

        yield* t.expectWorkspace(null, gone.access_token);
        expect((yield* t.refresh(clientId, gone.refresh_token)).status).toBe(400);
        yield* t.expectWorkspace(kept, stays.access_token);
      }),
    ),
  );
};

describe("OAuth grants bound to one workspace", () => {
  grantSuite((body) => () => Effect.scoped(Effect.flatMap(makeHarness(null), body)));
});

describe.skipIf(postgresUrl.length === 0)("OAuth grants bound to one workspace on Postgres", () => {
  grantSuite((body) => () => Effect.scoped(Effect.flatMap(makeHarness(postgresUrl), body)));
});
