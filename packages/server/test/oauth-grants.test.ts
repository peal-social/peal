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
  const config = ServerConfigTest({
    apiUrl: API,
    appUrl: APP,
    billingEnabled: false,
    ...(databaseUrl !== null ? { databaseUrl: Option.some(Redacted.make(databaseUrl)) } : {}),
  });
  const fakeHttp = PublicHttpFake(() => ({ body: "{}", status: 200 }));
  const sharedInfra = Layer.mergeAll(
    config,
    fakeHttp,
    MailerMemory,
    PostHogServiceMemory,
    MediaStorageMemory,
    SocialAdapterRegistryLive.pipe(Layer.provide(fakeHttp)),
    AdAdapterRegistryLive.pipe(Layer.provide(Layer.mergeAll(fakeHttp, config))),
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
      const response = yield* send("/api/auth/sign-up/email", {
        body: { email, name, password: "Synthetic-Pass!2026" },
      });
      expect(response.status).toBe(200);
      const cookie = response.headers
        .getSetCookie()
        .map((entry) => entry.split(";")[0] ?? "")
        .join("; ");
      const { user } = yield* json(response, SignUpSchema);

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
      {
        applicationType = "web",
        redirectUri = REDIRECT,
      }: { readonly applicationType?: "native" | "web"; readonly redirectUri?: string } = {},
    ) {
      const response = yield* send("/api/auth/oauth2/register", {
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
      expect(response.status).toBe(201);

      return (yield* json(response, ClientSchema)).client_id;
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
      const response = yield* send(`/api/auth/oauth2/authorize?${query.toString()}`, {
        cookie: user.cookie,
      });
      const location = response.headers.get("location") ?? "";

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
      {
        clientId,
        scope,
        workspaceId,
      }: {
        readonly clientId: string;
        readonly scope?: string;
        readonly workspaceId: string | undefined;
      },
    ) {
      const started = yield* authorize(user, clientId, scope !== undefined ? { scope } : {});
      expect(started.location.split("?")[0]).toBe(`${APP}/oauth/consent`);
      const approved = yield* consent(user, started.oauthQuery, workspaceId);
      expect(approved.status).toBe(200);
      const { url } = yield* json(approved, RedirectSchema);
      const code = new URL(url).searchParams.get("code") ?? "";
      expect(code.length).toBeGreaterThan(0);
      const response = yield* send("/api/auth/oauth2/token", {
        form: {
          client_id: clientId,
          code,
          code_verifier: started.verifier,
          grant_type: "authorization_code",
          redirect_uri: REDIRECT,
          resource: MCP_RESOURCE,
        },
      });
      expect(response.status).toBe(200);

      return yield* json(response, TokenSchema);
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
        Effect.tap((response) =>
          response.status === 200
            ? Effect.void
            : Effect.promise(() => response.text()).pipe(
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
    const storeGrant = Effect.fn(function* (
      userId: string,
      { clientId, workspaceId }: { readonly clientId: string; readonly workspaceId: string },
    ) {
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

    const refresh = (
      clientId: string,
      {
        grantType = "refresh_token",
        refreshToken,
      }: { readonly grantType?: string; readonly refreshToken: string },
    ) =>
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
        const response = yield* refresh(clientId, { grantType, refreshToken });
        expect(response.status).toBe(400);
        expect((yield* json(response, OAuthErrorSchema)).error).toBe("invalid_grant");
      }
    });

    /** Checks which workspace a bearer token acts in. Null means the token is refused. */
    const expectWorkspace = (
      accessToken: string,
      {
        expected,
        requestedWorkspaceId,
      }: { readonly expected: string | null; readonly requestedWorkspaceId?: string },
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
      const response = yield* send(path, { cookie: user.cookie });
      expect(response.status).toBe(200);

      return (yield* json(response, GrantListSchema)).grants;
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
    run((harness) =>
      Effect.gen(function* () {
        const alice = yield* harness.signUp("alice");
        // The first workspace by id is the one an unbound token used to fall back to.
        const other = harness.ws("a_other");
        const chosen = harness.ws("b_chosen");
        yield* harness.join(alice, other, "owner");
        yield* harness.join(alice, chosen, "owner");
        const clientId = yield* harness.registerClient("Synthetic Agent");

        const tokens = yield* harness.connect(alice, { clientId, workspaceId: chosen });
        yield* harness.expectWorkspace(tokens.access_token, { expected: chosen });
        yield* harness.expectWorkspace(tokens.access_token, {
          expected: chosen,
          requestedWorkspaceId: chosen,
        });
        // `pruneUnusedOAuthClients` keeps an app for good once these differ.
        const client = yield* Effect.promise(async () => {
          const { adapter } = await harness.betterAuth.auth.$context;

          return await adapter.findOne<{ readonly createdAt: Date; readonly updatedAt: Date }>({
            model: "oauthClient",
            where: [{ field: "clientId", value: clientId }],
          });
        });
        expect(client?.updatedAt.getTime()).toBeGreaterThan(client?.createdAt.getTime() ?? 0);
        yield* harness.expectWorkspace(tokens.access_token, {
          expected: null,
          requestedWorkspaceId: other,
        });

        const refreshed = yield* harness.refresh(clientId, { refreshToken: tokens.refresh_token });
        expect(refreshed.status).toBe(200);
        const next = yield* harness.json(refreshed, TokenSchema);
        yield* harness.expectWorkspace(next.access_token, { expected: chosen });
        yield* harness.expectWorkspace(next.access_token, {
          expected: null,
          requestedWorkspaceId: other,
        });
      }),
    ),
  );

  it.live(
    "refuses consent without a workspace, or for a workspace the user is not a member of",
    run((harness) =>
      Effect.gen(function* () {
        const alice = yield* harness.signUp("alice");
        const mallory = yield* harness.signUp("mallory");
        const mine = harness.ws("mine");
        const theirs = harness.ws("theirs");
        yield* harness.join(alice, mine, "owner");
        yield* harness.join(mallory, theirs, "owner");
        const clientId = yield* harness.registerClient("Synthetic Agent");
        const { oauthQuery } = yield* harness.authorize(alice, clientId);

        for (const missing of [undefined, null, "", 5]) {
          expect((yield* harness.consent(alice, oauthQuery, missing)).status).toBe(400);
        }
        expect((yield* harness.consent(alice, oauthQuery, theirs)).status).toBe(403);
        // None of the refused approvals left a grant behind, so the page still shows.
        const grants = yield* harness.grantsAt(alice, "/api/oauth-grants");
        expect(grants).toEqual([]);
        const { location } = yield* harness.authorize(alice, clientId);
        expect(location.split("?")[0]).toBe(`${APP}/oauth/consent`);
        // Refusing access never needs a workspace.
        expect((yield* harness.consent(alice, oauthQuery, undefined, false)).status).toBe(200);
      }),
    ),
  );

  it.live(
    "rejects editors and approvers from authorizing OAuth/MCP consent (403) and hides non-owned workspaces",
    run((harness) =>
      Effect.gen(function* () {
        const editor = yield* harness.signUp("editor");
        const approver = yield* harness.signUp("approver");
        const team = harness.ws("team");
        const owned = harness.ws("owned");
        yield* harness.join(editor, team, "editor");
        yield* harness.join(editor, owned, "owner");
        yield* harness.join(approver, team, "approver");
        const clientId = yield* harness.registerClient("Synthetic DCR Agent");

        const editorAuth = yield* harness.authorize(editor, clientId);
        const editorDetailsRes = yield* harness.send("/api/auth/oauth2/consent-details", {
          body: { oauth_query: editorAuth.oauthQuery },
          cookie: editor.cookie,
        });
        expect(editorDetailsRes.status).toBe(200);
        const editorDetails = yield* harness.json(editorDetailsRes, ConsentDetailsSchema);
        expect(editorDetails.workspaceIds).toEqual([owned]);

        expect((yield* harness.consent(editor, editorAuth.oauthQuery, team)).status).toBe(403);
        const editorGrants = yield* harness.grantsAt(editor, "/api/oauth-grants");
        expect(editorGrants).toEqual([]);

        const approverAuth = yield* harness.authorize(approver, clientId);
        const approverDetailsRes = yield* harness.send("/api/auth/oauth2/consent-details", {
          body: { oauth_query: approverAuth.oauthQuery },
          cookie: approver.cookie,
        });
        expect(approverDetailsRes.status).toBe(200);
        const approverDetails = yield* harness.json(approverDetailsRes, ConsentDetailsSchema);
        expect(approverDetails.workspaceIds).toEqual([]);

        expect((yield* harness.consent(approver, approverAuth.oauthQuery, team)).status).toBe(403);
        const approverGrants = yield* harness.grantsAt(approver, "/api/oauth-grants");
        expect(approverGrants).toEqual([]);
      }),
    ),
  );

  it.live(
    "stops working when the member leaves the workspace",
    run((harness) =>
      Effect.gen(function* () {
        const alice = yield* harness.signUp("alice");
        const left = harness.ws("a_left");
        const kept = harness.ws("b_kept");
        yield* harness.join(alice, left, "owner");
        yield* harness.join(alice, kept, "owner");
        const clientId = yield* harness.registerClient("Synthetic Agent");
        const tokens = yield* harness.connect(alice, { clientId, workspaceId: left });
        yield* harness.expectWorkspace(tokens.access_token, { expected: left });

        yield* harness.store.deleteMembership(left, alice.id);

        yield* harness.expectWorkspace(tokens.access_token, { expected: null });
        yield* harness.expectRefreshRefused(clientId, tokens.refresh_token);
      }),
    ),
  );

  it.live(
    "deletes a member's grants on removal, and one that was left behind when they rejoin",
    run((harness) =>
      Effect.gen(function* () {
        const owner = yield* harness.signUp("owner");
        const alice = yield* harness.signUp("alice");
        yield* Effect.promise(async () => {
          const { internalAdapter } = await harness.betterAuth.auth.$context;
          await internalAdapter.updateUser(alice.id, { emailVerified: true });
        });
        const kept = harness.ws("kept");
        yield* harness.join(alice, kept, "owner");
        const team = yield* harness.createTeam(owner);
        const joinTeam = Effect.fn(function* (invitationId: string) {
          yield* harness.command(owner, "InviteMember", {
            email: alice.email,
            invitationId,
            role: "owner",
            workspaceId: team,
          });
          yield* harness.command(alice, "AcceptInvitation", {
            email: alice.email,
            invitationId,
            userId: alice.id,
            workspaceId: team,
          });
        });
        const removeAlice = harness.command(owner, "RemoveMember", {
          userId: alice.id,
          workspaceId: team,
        });
        const grantsInTeam = harness.grantsAt(owner, `/api/enterprise/${team}/oauth-grants`);
        const clientId = yield* harness.registerClient("Synthetic Agent");

        yield* joinTeam(harness.ws("inv_1"));
        const tokens = yield* harness.connect(alice, { clientId, workspaceId: team });
        const elsewhere = yield* harness.connect(alice, { clientId, workspaceId: kept });
        const owners = yield* harness.connect(owner, { clientId, workspaceId: team });
        yield* harness.expectWorkspace(tokens.access_token, { expected: team });

        yield* removeAlice;
        expect((yield* grantsInTeam).map((grant) => grant.memberEmail)).toEqual([owner.email]);
        expect(
          (yield* harness.grantsAt(alice, "/api/oauth-grants")).map((grant) => grant.workspaceId),
        ).toEqual([kept]);
        yield* harness.expectWorkspace(tokens.access_token, { expected: null });

        // A consent that raced the removal, or that the removal failed to delete.
        const leftBehind = yield* harness.storeGrant(alice.id, { clientId, workspaceId: team });
        yield* harness.expectWorkspace(leftBehind.access_token, { expected: null });

        yield* joinTeam(harness.ws("inv_2"));
        for (const old of [tokens, leftBehind]) {
          yield* harness.expectWorkspace(old.access_token, { expected: null });
          yield* harness.expectRefreshRefused(clientId, old.refresh_token);
        }
        yield* harness.expectWorkspace(elsewhere.access_token, { expected: kept });
        yield* harness.expectWorkspace(owners.access_token, { expected: team });
        const again = yield* harness.connect(alice, { clientId, workspaceId: team });
        yield* harness.expectWorkspace(again.access_token, { expected: team });

        // A removal whose operational record was still there when they rejoined.
        yield* removeAlice;
        yield* harness.join(alice, team, "editor");
        const survived = yield* harness.storeGrant(alice.id, { clientId, workspaceId: team });
        yield* harness.expectWorkspace(survived.access_token, { expected: team });
        yield* joinTeam(harness.ws("inv_3"));
        yield* harness.expectWorkspace(survived.access_token, { expected: null });
        yield* harness.expectRefreshRefused(clientId, survived.refresh_token);
      }),
    ),
    20_000,
  );

  it.live(
    "deletes an earlier grant when a join that could not delete it is sent again",
    run((harness) =>
      Effect.gen(function* () {
        const owner = yield* harness.signUp("owner");
        const alice = yield* harness.signUp("alice");
        yield* Effect.promise(async () => {
          const { internalAdapter } = await harness.betterAuth.auth.$context;
          await internalAdapter.updateUser(alice.id, { emailVerified: true });
        });
        const team = yield* harness.createTeam(owner);
        const clientId = yield* harness.registerClient("Synthetic Agent");
        // A membership record, and a grant, that an earlier removal has not reached yet.
        yield* harness.join(alice, team, "owner");
        const survived = yield* harness.storeGrant(alice.id, { clientId, workspaceId: team });
        yield* harness.expectWorkspace(survived.access_token, { expected: team });

        const invitationId = harness.ws("inv");
        const invitation = { email: alice.email, invitationId, workspaceId: team };
        yield* harness.command(owner, "InviteMember", { ...invitation, role: "owner" });
        const accept = harness.send("/v1/AcceptInvitation", {
          body: { commandId: harness.ws("accept"), input: { ...invitation, userId: alice.id } },
          cookie: alice.cookie,
        });
        const { deleteMemberOAuthGrants } = harness.betterAuth;
        const failing = {
          deleteMemberOAuthGrants: () =>
            Effect.fail(new EnterpriseAuthError({ reason: "synthetic outage" })),
        };
        Object.assign(harness.betterAuth, failing);
        const failed = yield* accept.pipe(
          Effect.ensuring(
            Effect.sync(() => Object.assign(harness.betterAuth, { deleteMemberOAuthGrants })),
          ),
        );
        expect(failed.status).toBe(500);

        const finished = yield* accept;
        expect(finished.status).toBe(200);
        yield* harness.expectWorkspace(survived.access_token, { expected: null });
        yield* harness.expectRefreshRefused(clientId, survived.refresh_token);
        expect((yield* harness.store.getMembership(team, alice.id))?.role).toBe("owner");

        // Sending it once more leaves a connection made since then alone.
        const current = yield* harness.connect(alice, { clientId, workspaceId: team });
        expect((yield* accept).status).toBe(200);
        yield* harness.expectWorkspace(current.access_token, { expected: team });
      }),
    ),
    20_000,
  );

  it.live(
    "deletes a member's grants when the company directory deactivates them",
    run((harness) =>
      Effect.gen(function* () {
        const owner = yield* harness.signUp("owner");
        const team = yield* harness.createTeam(owner);
        const domain = `${harness.ws("directory").replaceAll("_", "-")}.example`;
        yield* harness.store.upsertSamlConfig({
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
        const clientId = yield* harness.registerClient("Synthetic Agent");
        const rotated = yield* harness.send(`/api/enterprise/${team}/scim/rotate-token`, {
          cookie: owner.cookie,
          method: "POST",
        });
        expect(rotated.status).toBe(200);
        const scim = {
          authorization: `Bearer ${(yield* harness.json(rotated, ScimTokenSchema)).token}`,
        };
        const email = `provisioned@${domain}`;
        const created = yield* harness.send("/api/auth/scim/v2/Users", {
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
        const scimUser = yield* harness.json(created, ScimUserSchema);
        const setEntry = Effect.fn(function* (path: string, value: boolean | string) {
          const response = yield* harness.send(`/api/auth/scim/v2/Users/${scimUser.id}`, {
            body: {
              Operations: [{ op: "replace", path, value }],
              schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
            },
            headers: scim,
            method: "PATCH",
          });
          expect(response.status).toBe(200);
        });
        const member = (yield* harness.store.listWorkspaceMembers(team)).find(
          (entry) => entry.email === email,
        );
        const memberId = member?.userId ?? "";
        const tokens = yield* harness.storeGrant(memberId, { clientId, workspaceId: team });
        yield* harness.expectWorkspace(tokens.access_token, { expected: team });
        // A sync that changes nothing keeps the grant.
        yield* setEntry("active", true);
        yield* harness.expectWorkspace(tokens.access_token, { expected: team });

        yield* setEntry("active", false);
        const remaining = yield* harness.grantsAt(owner, `/api/enterprise/${team}/oauth-grants`);
        expect(remaining).toEqual([]);
        const leftBehind = yield* harness.storeGrant(memberId, { clientId, workspaceId: team });

        yield* setEntry("active", true);
        expect((yield* harness.store.getMembership(team, memberId))?.role).toBe("editor");
        for (const old of [tokens, leftBehind]) {
          yield* harness.expectWorkspace(old.access_token, { expected: null });
          yield* harness.expectRefreshRefused(clientId, old.refresh_token);
        }

        // A removal whose operational record was still there when the directory added them back.
        yield* harness.command(owner, "RemoveMember", { userId: memberId, workspaceId: team });
        yield* harness.join({ cookie: "", email, id: memberId }, team, "editor");
        const survived = yield* harness.storeGrant(memberId, { clientId, workspaceId: team });
        yield* harness.expectWorkspace(survived.access_token, { expected: team });
        yield* setEntry("displayName", "Added Back");
        expect((yield* harness.store.getMembership(team, memberId))?.role).toBe("editor");
        yield* harness.expectWorkspace(survived.access_token, { expected: null });
        yield* harness.expectRefreshRefused(clientId, survived.refresh_token);
      }),
    ),
    20_000,
  );

  it.live(
    "keeps a refresh token dead after its consent was removed, also once approved again",
    run((harness) =>
      Effect.gen(function* () {
        const alice = yield* harness.signUp("alice");
        const workspaceId = harness.ws("mine");
        yield* harness.join(alice, workspaceId, "owner");
        const clientId = yield* harness.registerClient("Synthetic Agent");
        const before = yield* harness.connect(alice, { clientId, workspaceId });
        const [grant] = yield* harness.grantsAt(alice, "/api/oauth-grants");

        // Removes the consent alone, so the refresh token's row survives.
        const removed = yield* harness.send("/api/auth/oauth2/delete-consent", {
          body: { id: grant?.id ?? "" },
          cookie: alice.cookie,
        });
        expect(removed.status).toBe(200);
        yield* harness.expectRefreshRefused(clientId, before.refresh_token);

        yield* Effect.sleep("1100 millis");
        const after = yield* harness.connect(alice, { clientId, workspaceId });
        yield* harness.expectRefreshRefused(clientId, before.refresh_token);
        // The check doesn't get in the way of a current token.
        expect(
          (yield* harness.refresh(clientId, {
            grantType: "refresh_token ",
            refreshToken: after.refresh_token,
          })).status,
        ).toBe(200);
      }),
    ),
    20_000,
  );

  it.live(
    "refuses grants stored without a workspace and asks for consent again",
    run((harness) =>
      Effect.gen(function* () {
        const alice = yield* harness.signUp("alice");
        const workspaceId = harness.ws("only");
        yield* harness.join(alice, workspaceId, "owner");
        const clientId = yield* harness.registerClient("Synthetic Agent");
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
          const { adapter } = await harness.betterAuth.auth.$context;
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

        yield* harness.expectWorkspace(opaque, { expected: null });
        yield* harness.expectWorkspace(opaque, {
          expected: null,
          requestedWorkspaceId: workspaceId,
        });
        expect((yield* harness.refresh(clientId, { refreshToken })).status).toBe(400);
        const { location } = yield* harness.authorize(alice, clientId);
        expect(location.split("?")[0]).toBe(`${APP}/oauth/consent`);
      }),
    ),
  );

  it.live(
    "keeps a workspace's own OAuth app inside that workspace",
    run((harness) =>
      Effect.gen(function* () {
        const alice = yield* harness.signUp("alice");
        const home = harness.ws("home");
        const other = harness.ws("other");
        yield* harness.join(alice, home, "owner");
        yield* harness.join(alice, other, "owner");
        const clientId = yield* harness.registerClient("Workspace App");
        yield* harness.store.createOAuthApp({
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
        const { oauthQuery } = yield* harness.authorize(alice, clientId);

        expect((yield* harness.consent(alice, oauthQuery, other)).status).toBe(403);
        const details = yield* harness.send("/api/auth/oauth2/consent-details", {
          body: { oauth_query: oauthQuery },
          cookie: alice.cookie,
        });
        expect(details.status).toBe(200);
        const shown = yield* harness.json(details, ConsentDetailsSchema);
        expect(shown.selfRegistered).toBe(false);
        expect(shown.workspaceIds).toEqual([home]);
        const tokens = yield* harness.connect(alice, { clientId, workspaceId: home });
        yield* harness.expectWorkspace(tokens.access_token, { expected: home });
      }),
    ),
  );

  it.live(
    "describes the client on the consent page from the signed request",
    run((harness) =>
      Effect.gen(function* () {
        const alice = yield* harness.signUp("alice");
        const workspaceId = harness.ws("mine");
        yield* harness.join(alice, workspaceId, "owner");
        const clientId = yield* harness.registerClient("  Peal\u202E Official\n Agent  ");
        const { oauthQuery } = yield* harness.authorize(alice, clientId);
        const detailsOf = (query: string, cookie?: string) =>
          harness.send("/api/auth/oauth2/consent-details", {
            body: { oauth_query: query },
            ...(cookie !== undefined ? { cookie } : {}),
          });

        const response = yield* detailsOf(oauthQuery, alice.cookie);
        expect(response.status).toBe(200);
        const shown = yield* harness.json(response, ConsentDetailsSchema);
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
        const nativeClient = yield* harness.registerClient("Desktop Agent", {
          applicationType: "native",
          redirectUri: nativeUri,
        });
        const native = yield* harness.authorize(alice, nativeClient, { redirectUri: nativeUri });
        const nativeRes = yield* detailsOf(native.oauthQuery, alice.cookie);
        expect((yield* harness.json(nativeRes, ConsentDetailsSchema)).redirectHost).toBe(
          "127.0.0.1:33418",
        );
      }),
    ),
  );

  it.live(
    "gives a client only the personal details its visible scopes name",
    run((harness) =>
      Effect.gen(function* () {
        const alice = yield* harness.signUp("alice");
        const workspaceId = harness.ws("mine");
        yield* harness.join(alice, workspaceId, "owner");
        const clientId = yield* harness.registerClient("Synthetic Agent");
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
          const started = yield* harness.authorize(alice, clientId, {
            claims,
            resource: null,
            scope,
          });
          const approved = yield* harness.consent(alice, started.oauthQuery, workspaceId);
          expect(approved.status).toBe(200);
          const { url } = yield* harness.json(approved, RedirectSchema);
          const exchanged = yield* harness.send("/api/auth/oauth2/token", {
            form: {
              client_id: clientId,
              code: new URL(url).searchParams.get("code") ?? "",
              code_verifier: started.verifier,
              grant_type: "authorization_code",
              redirect_uri: REDIRECT,
            },
          });
          expect(exchanged.status).toBe(200);
          const { access_token: token } = yield* harness.json(exchanged, OpaqueTokenSchema);
          const response = yield* harness.send("/api/auth/oauth2/userinfo", {
            headers: { authorization: `Bearer ${token}` },
          });
          expect(response.status).toBe(200);

          return yield* harness.json(response, Schema.Record(Schema.String, Schema.Json));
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
    run((harness) =>
      Effect.gen(function* () {
        const alice = yield* harness.signUp("alice");
        const bob = yield* harness.signUp("bob");
        const first = harness.ws("a_first");
        const second = harness.ws("b_second");
        yield* harness.join(alice, first, "owner");
        yield* harness.join(alice, second, "owner");
        yield* harness.join(bob, first, "owner");
        const clientId = yield* harness.registerClient("Synthetic Agent");
        const inFirst = yield* harness.connect(alice, { clientId, workspaceId: first });
        const inSecond = yield* harness.connect(alice, { clientId, workspaceId: second });
        const bobs = yield* harness.connect(bob, { clientId, workspaceId: first });

        const mine = yield* harness.grantsAt(alice, "/api/oauth-grants");
        expect(mine.map((grant) => grant.workspaceId).toSorted()).toEqual([first, second]);
        expect(mine.every((grant) => grant.selfRegistered && grant.clientId === clientId)).toBe(
          true,
        );
        expect(mine.every((grant) => grant.memberEmail === alice.email)).toBe(true);
        const target = mine.find((grant) => grant.workspaceId === first);

        // Another member can neither see nor revoke it.
        const revokePath = `/api/oauth-grants/${target?.id ?? ""}`;
        expect(
          (yield* harness.send(revokePath, { cookie: bob.cookie, method: "DELETE" })).status,
        ).toBe(404);
        expect((yield* harness.send(revokePath, { method: "DELETE" })).status).toBe(401);
        // An agent can't manage grants with its own token.
        expect(
          (yield* harness.send("/api/oauth-grants", {
            headers: { authorization: `Bearer ${inFirst.access_token}` },
          })).status,
        ).toBe(403);

        expect(
          (yield* harness.send(revokePath, { cookie: alice.cookie, method: "DELETE" })).status,
        ).toBe(200);

        yield* harness.expectWorkspace(inFirst.access_token, { expected: null });
        expect(
          (yield* harness.refresh(clientId, { refreshToken: inFirst.refresh_token })).status,
        ).toBe(400);
        const userInfo = yield* harness.send("/api/auth/oauth2/userinfo", {
          headers: { authorization: `Bearer ${inFirst.access_token}` },
        });
        expect(userInfo.status).toBe(401);
        // The same client keeps its other grants.
        yield* harness.expectWorkspace(inSecond.access_token, { expected: second });
        expect(
          (yield* harness.refresh(clientId, { refreshToken: inSecond.refresh_token })).status,
        ).toBe(200);
        yield* harness.expectWorkspace(bobs.access_token, { expected: first });
        expect(
          (yield* harness.grantsAt(alice, "/api/oauth-grants")).map((grant) => grant.workspaceId),
        ).toEqual([second]);

        // Tokens issued before the revocation stay dead when the user approves again.
        yield* Effect.sleep("1100 millis");
        const again = yield* harness.connect(alice, { clientId, workspaceId: first });
        yield* harness.expectWorkspace(again.access_token, { expected: first });
        yield* harness.expectWorkspace(inFirst.access_token, { expected: null });
      }),
    ),
    20_000,
  );

  it.live(
    "lets owners list and revoke every agent in their workspace, and members only their own",
    run((harness) =>
      Effect.gen(function* () {
        const owner = yield* harness.signUp("owner");
        const editor = yield* harness.signUp("editor");
        const outsider = yield* harness.signUp("outsider");
        const workspaceId = harness.ws("team");
        const elsewhere = harness.ws("elsewhere");
        yield* harness.join(owner, workspaceId, "owner");
        yield* harness.join(editor, workspaceId, "editor");
        yield* harness.join(editor, elsewhere, "owner");
        yield* harness.join(outsider, elsewhere, "owner");
        const clientId = yield* harness.registerClient("Synthetic Agent");
        const ownerTokens = yield* harness.connect(owner, { clientId, workspaceId });
        // Simulate a pre-existing grant (e.g., before role demotion) for the editor in `workspaceId`.
        const editorTokens = yield* harness.storeGrant(editor.id, { clientId, workspaceId });
        const editorElsewhere = yield* harness.connect(editor, {
          clientId,
          workspaceId: elsewhere,
        });
        const path = `/api/enterprise/${workspaceId}/oauth-grants`;

        const seenByOwner = yield* harness.grantsAt(owner, path);
        expect(seenByOwner.map((grant) => grant.memberEmail).toSorted()).toEqual(
          [editor.email, owner.email].toSorted(),
        );
        const seenByEditor = yield* harness.grantsAt(editor, path);
        expect(seenByEditor.map((grant) => grant.memberEmail)).toEqual([editor.email]);
        expect((yield* harness.send(path, { cookie: outsider.cookie })).status).toBe(403);

        const idOf = (email: string) =>
          seenByOwner.find((grant) => grant.memberEmail === email)?.id ?? "";
        const revoke = (user: User, grantId: string) =>
          harness.send(`${path}/${grantId}`, { cookie: user.cookie, method: "DELETE" });
        expect((yield* revoke(editor, idOf(owner.email))).status).toBe(404);
        // An owner can't reach a grant that acts in another workspace.
        const elsewhereGrant = (yield* harness.grantsAt(editor, "/api/oauth-grants")).find(
          (grant) => grant.workspaceId === elsewhere,
        );
        expect((yield* revoke(owner, elsewhereGrant?.id ?? "")).status).toBe(404);
        expect((yield* revoke(owner, idOf(editor.email))).status).toBe(200);

        yield* harness.expectWorkspace(editorTokens.access_token, { expected: null });
        yield* harness.expectWorkspace(ownerTokens.access_token, { expected: workspaceId });
        yield* harness.expectWorkspace(editorElsewhere.access_token, { expected: elsewhere });
        const audit = yield* harness.store.listAuditEvents(workspaceId, 10);
        expect(audit.some((event) => event.action === "oauth_grant.revoked")).toBe(true);
      }),
    ),
    20_000,
  );

  it.live(
    "never gives a token more scopes than the grant holds now",
    run((harness) =>
      Effect.gen(function* () {
        const alice = yield* harness.signUp("alice");
        const workspaceId = harness.ws("mine");
        yield* harness.join(alice, workspaceId, "owner");
        const clientId = yield* harness.registerClient("Synthetic Agent");
        const broad = yield* harness.connect(alice, { clientId, workspaceId });
        yield* harness.connect(alice, {
          clientId,
          scope: "openid offline_access workspace:read",
          workspaceId,
        });

        const actor = yield* harness.auth.resolveHeaders(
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
    run((harness) =>
      Effect.gen(function* () {
        const alice = yield* harness.signUp("alice");
        const erased = harness.ws("erased");
        const kept = harness.ws("kept");
        yield* harness.join(alice, erased, "owner");
        yield* harness.join(alice, kept, "owner");
        const clientId = yield* harness.registerClient("Synthetic Agent");
        const gone: Tokens = yield* harness.connect(alice, { clientId, workspaceId: erased });
        const stays = yield* harness.connect(alice, { clientId, workspaceId: kept });

        yield* harness.betterAuth.deleteWorkspaceAuthDataStrict(erased);

        yield* harness.expectWorkspace(gone.access_token, { expected: null });
        expect(
          (yield* harness.refresh(clientId, { refreshToken: gone.refresh_token })).status,
        ).toBe(400);
        yield* harness.expectWorkspace(stays.access_token, { expected: kept });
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
