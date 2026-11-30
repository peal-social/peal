import * as Domain from "@alchemy.run/domain";
import { Memory } from "@alchemy.run/better-auth/Memory";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { UserId } from "peal-domain-shared/User.id";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { Auth, AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { PostgresAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { servePeal } from "../src/Http.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, join, keyOf, openWorkspace, type Person, signUp } from "./accounts.ts";
import { databaseMissing, databaseUrl, unique } from "./stores/support.ts";
import { ports } from "./support.ts";

// The session's rules, on a real HTTP server, with Better Auth's records in
// memory and on Postgres: the same suite against both, so they cannot part.
const auths: ReadonlyArray<readonly [string, () => Layer.Layer<Auth, unknown>, boolean]> = [
  ["memory", () => AuthLive(Memory(), { secret: inMemorySecret }), true],
  [
    "postgres",
    () => AuthLive(PostgresAuthDatabase(Effect.succeed(Redacted.make(databaseUrl))), { secret: inMemorySecret }),
    databaseUrl !== "",
  ],
];

const served = (auth: Layer.Layer<Auth, unknown>) => {
  const host = hostPeal(Domain.InMemory, MemoryStores, auth);
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers: Record<string, string> = {}) =>
  HttpClient.execute(HttpClientRequest.setHeaders(request, headers)).pipe(
    Effect.flatMap((response) => Effect.map(response.json, (body) => ({ status: response.status, body: body as any }))),
  );

const status = (headers: Record<string, string>) => call(HttpClientRequest.get("/api/v1/links/status"), headers);
const choose = (headers: Record<string, string>, byDefault = true) =>
  call(HttpClientRequest.put("/api/v1/links/settings").pipe(HttpClientRequest.bodyJsonUnsafe({ byDefault })), headers);

/** Changes an account's row as staff or Better Auth would (a ban, two-step turned on), straight in its store. */
const updateUser = (userId: string, data: Record<string, unknown>) =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const instance = yield* auth.auth;
    const context = yield* Effect.promise(() => instance.$context);
    yield* Effect.promise(() => context.internalAdapter.updateUser(userId, data));
  }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

const access = (person: Person, workspaceId?: string) =>
  Effect.gen(function* () {
    const client = yield* AccessApi.Client;
    return { client, headers: Headers.fromInput(browser(person, workspaceId)) };
  });

for (const [name, auth, available] of auths) {
  describe.skipIf(!available)(`the session, with Better Auth on ${name}${available ? "" : ` (${databaseMissing})`}`, () => {
    // Fresh names per test: the Postgres database outlives one test.
    const ws = () => `ws-${unique()}`;

    it.live("no credential is a 401; a key that does not work is a 401 even beside a working cookie", () =>
      Effect.gen(function* () {
        const workspace = ws();
        const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
        assert.strictEqual((yield* status({})).status, 401);
        assert.strictEqual((yield* status(browser(owner, workspace))).status, 200);
        const forged = { ...browser(owner, workspace), authorization: "Bearer peal_synthetic-not-a-key" };
        assert.strictEqual((yield* status(forged)).status, 401);
        const malformed = { ...browser(owner, workspace), authorization: "Basic c3ludGhldGlj" };
        assert.strictEqual((yield* status(malformed)).status, 401);
      }).pipe(Effect.provide(served(auth()))),
    );

    it.live("a cookie changes something only from a trusted origin; reads need none", () =>
      Effect.gen(function* () {
        const workspace = ws();
        const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
        const { origin: _, ...noOrigin } = browser(owner, workspace);
        assert.strictEqual((yield* status(noOrigin)).status, 200);
        assert.strictEqual((yield* choose(noOrigin)).status, 401);
        assert.strictEqual((yield* choose({ ...noOrigin, origin: "https://elsewhere.example" })).status, 401);
        assert.strictEqual((yield* choose(browser(owner, workspace))).status, 200);
      }).pipe(Effect.provide(served(auth()))),
    );

    it.live("a command reads its session fresh: signed out a moment ago, it changes nothing", () =>
      Effect.gen(function* () {
        const workspace = ws();
        const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
        const signedOut = yield* call(HttpClientRequest.post("/api/auth/sign-out"), browser(owner));
        assert.strictEqual(signedOut.status, 200);
        assert.strictEqual((yield* choose(browser(owner, workspace))).status, 401);
      }).pipe(Effect.provide(served(auth()))),
    );

    it.live("the workspace is the header's: a person who names none, or one they are not in, holds nothing", () =>
      Effect.gen(function* () {
        const workspace = ws();
        const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
        const stranger = yield* signUp(`stranger-${unique()}`);
        assert.strictEqual((yield* choose(browser(stranger, workspace))).status, 403);
        // Without the header a browser names no workspace at all.
        assert.strictEqual((yield* choose(browser(owner))).status, 403);
      }).pipe(Effect.provide(served(auth()))),
    );

    it.live("membership is read on every request: a member removed a moment ago holds nothing", () =>
      Effect.gen(function* () {
        const workspace = ws();
        const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
        const admin = yield* join(workspace, "admin", `admin-${unique()}`);
        assert.strictEqual((yield* choose(browser(admin, workspace))).status, 200);
        const { client, headers } = yield* access(owner, workspace);
        yield* client.RemoveMember(
          { workspaceId: WorkspaceId.make(workspace), userId: admin.userId },
          { headers, consistency: "strong" },
        );
        assert.strictEqual((yield* choose(browser(admin, workspace))).status, 403);
      }).pipe(Effect.provide(served(auth()))),
    );

    it.live("a key acts in its own workspace, within what its maker holds now; revoked, it stops at once", () =>
      Effect.gen(function* () {
        const workspace = ws();
        const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
        const admin = yield* join(workspace, "admin", `admin-${unique()}`);
        const key = yield* keyOf(admin, workspace, ["post:read", "organization:update"]);
        assert.strictEqual((yield* choose(key)).status, 200);
        // Another workspace named beside it: refused, never another's.
        assert.strictEqual((yield* status({ ...key, "peal-workspace": ws() })).status, 401);
        // Its maker becomes a viewer: the key no longer holds organization:update.
        const { client, headers } = yield* access(owner, workspace);
        yield* client.ChangeRole(
          { workspaceId: WorkspaceId.make(workspace), userId: admin.userId, role: "viewer" },
          { headers, consistency: "strong" },
        );
        assert.strictEqual((yield* status(key)).status, 200);
        assert.strictEqual((yield* choose(key)).status, 403);
        // Its maker leaves: the key acts for no one.
        yield* client.RemoveMember(
          { workspaceId: WorkspaceId.make(workspace), userId: admin.userId },
          { headers, consistency: "strong" },
        );
        assert.strictEqual((yield* status(key)).status, 401);

        const ownersKey = yield* keyOf(owner, workspace, ["post:read"]);
        const listed = yield* client.Keys.get(WorkspaceId.make(workspace), { headers });
        const keyId = Object.entries(listed?.keys ?? {}).find(([, k]) => k.makerId === owner.userId)?.[0];
        assert.isDefined(keyId);
        yield* client.RevokeKey({ keyId: keyId as never }, { headers, consistency: "strong" });
        assert.strictEqual((yield* status(ownersKey)).status, 401);
      }).pipe(Effect.provide(served(auth()))),
    );

    it.live("a ban holds on the next request, for the person and their keys", () =>
      Effect.gen(function* () {
        const workspace = ws();
        const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
        const key = yield* keyOf(owner, workspace, ["post:read"]);
        yield* updateUser(owner.userId, { banned: true });
        assert.strictEqual((yield* status(browser(owner, workspace))).status, 401);
        assert.strictEqual((yield* status(key)).status, 401);
      }).pipe(Effect.provide(served(auth()))),
    );

    it.live("a workspace that requires two-step verification refuses a member without it, never a key", () =>
      Effect.gen(function* () {
        const workspace = ws();
        const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
        const viewer = yield* join(workspace, "viewer", `viewer-${unique()}`);
        const key = yield* keyOf(owner, workspace, ["post:read"]);
        const { client, headers } = yield* access(owner, workspace);
        // Refused while the owner's own account lacks it.
        const early = yield* client
          .RequireTwoStep({ workspaceId: WorkspaceId.make(workspace), required: true }, { headers })
          .pipe(Effect.flip);
        assert.strictEqual(early._tag, "SecondFactorRequired");
        yield* updateUser(owner.userId, { twoFactorEnabled: true });
        yield* client.RequireTwoStep(
          { workspaceId: WorkspaceId.make(workspace), required: true },
          { headers, consistency: "strong" },
        );
        assert.strictEqual((yield* status(browser(viewer, workspace))).status, 403);
        assert.strictEqual((yield* status(browser(owner, workspace))).status, 200);
        assert.strictEqual((yield* status(key)).status, 200);
      }).pipe(Effect.provide(served(auth()))),
    );

    it.live("staff in their own session are staff when they name no workspace", () =>
      Effect.gen(function* () {
        const desk = yield* signUp(`staff-${unique()}`);
        yield* updateUser(desk.userId, { role: "admin" });
        const disabled = yield* call(
          HttpClientRequest.post("/staff/short-links/DisableLink").pipe(HttpClientRequest.bodyJsonUnsafe({ input: { code: "Abc1234" } })),
          browser(desk),
        );
        // Staff reach the command, which finds no such link.
        assert.notStrictEqual(disabled.status, 401);
        assert.notStrictEqual(disabled.status, 403);
        const someone = yield* signUp(`someone-${unique()}`);
        const refused = yield* call(
          HttpClientRequest.post("/staff/short-links/DisableLink").pipe(HttpClientRequest.bodyJsonUnsafe({ input: { code: "Abc1234" } })),
          browser(someone),
        );
        assert.strictEqual(refused.status, 403);
        assert.strictEqual(UserId.make(desk.userId), desk.userId);
      }).pipe(Effect.provide(served(auth()))),
    );

    it.live("POST /api/keys shows a new key's secret once, to someone who may make keys", () =>
      Effect.gen(function* () {
        const workspace = ws();
        const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
        const viewer = yield* join(workspace, "viewer", `viewer-${unique()}`);
        const ask = (headers: Record<string, string>) =>
          call(
            HttpClientRequest.post("/api/keys").pipe(
              HttpClientRequest.bodyJsonUnsafe({ name: "Script", permissions: ["post:read"] }),
            ),
            headers,
          );
        const issued = yield* ask(browser(owner, workspace));
        assert.strictEqual(issued.status, 201);
        assert.match(issued.body.key, /^peal_[A-Za-z0-9_-]{43}$/u);
        assert.strictEqual(issued.body.start, issued.body.key.slice(0, 9));
        assert.strictEqual((yield* status({ authorization: `Bearer ${issued.body.key}` })).status, 200);
        const refused = yield* ask(browser(viewer, workspace));
        assert.strictEqual(refused.status, 403);
        assert.deepInclude(refused.body, { _tag: "MissingPermission", permission: "apiKey:create" });
        assert.strictEqual((yield* ask({ "peal-workspace": workspace })).status, 401);
      }).pipe(Effect.provide(served(auth()))),
    );
  });
}
