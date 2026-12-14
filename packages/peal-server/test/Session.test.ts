import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { InvitationId } from "peal-domain-access/Invitation/Invitation.id";
import { Invitee, inviteeSubject } from "peal-domain-access/Invitation/Invitee";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { StaffApi as LegalStaffApi } from "peal-domain-legal/StaffApi.api";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Auth, AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { MemoryAuthDatabase, PostgresAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { Authenticator, AuthenticatorLive } from "../src/Auth/Authenticator.ts";
import type { Memberships } from "../src/Auth/Memberships.ts";
import { servePeal } from "../src/Http.ts";
import { hostLegal } from "../src/Legal/LegalLive.ts";
import { LegalMemoryStores } from "../src/Legal/Stores.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import {
  browser,
  join,
  keyOf,
  openWorkspace,
  origin,
  type Person,
  signUp,
  slugOf,
} from "./accounts.ts";
import { databaseMissing, databaseUrl, unique } from "./stores/support.ts";
import { actingAs, ports } from "./support.ts";

// The session's rules, on a real HTTP server, with Better Auth's records in
// memory and on Postgres: the same suite against both, so they cannot part.
// Addresses are not confirmed here, as in the in-memory entry: SignIn.test.ts confirms them.
const options = { secret: inMemorySecret, requireEmailVerification: false, rateLimit: false };
const auths: ReadonlyArray<
  readonly [string, () => Layer.Layer<Auth, never, Memberships>, boolean]
> = [
  ["memory", () => AuthLive(MemoryAuthDatabase, options), true],
  [
    "postgres",
    () => AuthLive(Redacted.make(databaseUrl).pipe(Effect.succeed, PostgresAuthDatabase), options),
    databaseUrl !== "",
  ],
];

const served = (auth: Layer.Layer<Auth, never, Memberships>) => {
  const host = hostPeal(Domain.InMemory, MemoryStores, auth, outsideInMemory());
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([]))),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers: Record<string, string> = {}) =>
  HttpClient.execute(HttpClientRequest.setHeaders(request, headers)).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
    ),
  );

const status = (headers: Record<string, string>) =>
  call(HttpClientRequest.get("/api/v1/links/status"), headers);
const choose = (headers: Record<string, string>, byDefault = true) =>
  call(
    HttpClientRequest.put("/api/v1/links/settings").pipe(
      HttpClientRequest.bodyJsonUnsafe({ byDefault }),
    ),
    headers,
  );

/** Changes an account's row as staff or Better Auth would (a ban, two-step turned on), straight in its store. */
const updateUser = (
  userId: string,
  data: {
    readonly role?: string;
    readonly banned?: boolean;
    readonly twoFactorEnabled?: boolean;
  },
) =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const instance = yield* auth.auth;
    const context = yield* Effect.promise(() => instance.$context);
    yield* Effect.promise(() => context.internalAdapter.updateUser(userId, data));
  }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

/** Staff acting as someone, as the admin plugin starts it: the session cookie it sets. */
const impersonate = (desk: Person, userId: string) =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const instance = yield* auth.auth;
    const response = yield* Effect.promise(() =>
      instance.api.impersonateUser({
        body: { userId },
        // Without the five-minute copy of the session, which predates their staff role.
        headers: new globalThis.Headers({
          cookie: desk.cookie
            .split("; ")
            .filter((pair) => !pair.startsWith("peal.session_data"))
            .join("; "),
          origin,
        }),
        asResponse: true,
      }),
    );
    if (!response.ok)
      return yield* Effect.die(
        new Error(
          `impersonating answered ${response.status}: ${yield* Effect.promise(() => response.text())}`,
        ),
      );

    // The last value each cookie is set to; one cleared is left out.
    const jar = new Map<string, string>();
    for (const line of response.headers.getSetCookie()) {
      const [pair = ""] = line.split(";");
      const [name = "", value = ""] = pair.split("=", 2);
      if (value === "") jar.delete(name);
      else jar.set(name, pair);
    }
    return [...jar.values()].join("; ");
  }).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

const access = (person: Person, workspaceId?: string) =>
  Effect.gen(function* () {
    const client = yield* AccessApi.Client;

    return { client, headers: Headers.fromInput(browser(person, workspaceId)) };
  });

for (const [name, auth, available] of auths) {
  describe.skipIf(!available)(
    `the session, with Better Auth on ${name}${available ? "" : ` (${databaseMissing})`}`,
    () => {
      // Fresh names per test: the Postgres database outlives one test.
      const ws = () => `ws-${unique()}`;

      it.live(
        "no credential is a 401; a key that does not work is a 401 even beside a working cookie",
        () =>
          Effect.gen(function* () {
            const workspace = ws();
            const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
            assert.strictEqual((yield* status({})).status, 401);
            assert.strictEqual((yield* status(browser(owner, workspace))).status, 200);
            const forged = {
              ...browser(owner, workspace),
              authorization: "Bearer peal_synthetic-not-a-key",
            };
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
          assert.strictEqual(
            (yield* choose({ ...noOrigin, origin: "https://elsewhere.example" })).status,
            401,
          );
          assert.strictEqual((yield* choose(browser(owner, workspace))).status, 200);
        }).pipe(Effect.provide(served(auth()))),
      );

      it.live(
        "a cookie reads only from a trusted origin when the request names one: a page elsewhere reads nothing",
        () =>
          Effect.gen(function* () {
            const workspace = ws();
            const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
            const { origin: _, ...noOrigin } = browser(owner, workspace);
            assert.strictEqual(
              (yield* status({ ...noOrigin, origin: "https://elsewhere.example" })).status,
              401,
            );
            assert.strictEqual((yield* status({ ...noOrigin, origin: "null" })).status, 401);
            assert.strictEqual((yield* status(browser(owner, workspace))).status, 200);
          }).pipe(Effect.provide(served(auth()))),
      );

      it.live(
        "a session is read fresh on every read and write: signed out a moment ago, it reads and changes nothing",
        () =>
          Effect.gen(function* () {
            const workspace = ws();
            const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
            const signedOut = yield* call(
              HttpClientRequest.post("/api/auth/sign-out"),
              browser(owner),
            );
            assert.strictEqual(signedOut.status, 200);
            assert.strictEqual((yield* status(browser(owner, workspace))).status, 401);
            assert.strictEqual((yield* choose(browser(owner, workspace))).status, 401);
            const rpc = yield* AccessApi.Client;
            const rpcRead = yield* rpc.Members.get(WorkspaceId.make(workspace), {
              headers: Headers.fromInput(browser(owner, workspace)),
            }).pipe(Effect.flip);
            assert.strictEqual(rpcRead._tag, "Unauthorized");
          }).pipe(Effect.provide(served(auth()))),
      );

      it.live(
        "the workspace is the header's: one the person is not in answers as one that does not exist",
        () =>
          Effect.gen(function* () {
            const workspace = ws();
            const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
            const stranger = yield* signUp(`stranger-${unique()}`);
            const notMember = yield* choose(browser(stranger, workspace));
            const missing = yield* choose(browser(stranger, ws()));
            assert.strictEqual(notMember.status, 404);
            // The same answer but for the request's own id.
            assert.deepStrictEqual(
              { ...notMember.body, requestId: null },
              { ...missing.body, requestId: null },
            );
            assert.strictEqual(missing.status, 404);
            // On the Domain protocol, both are WorkspaceNotFound (404).
            const rpc = yield* AccessApi.Client;
            const asked = (id: string) =>
              rpc.Members.get(WorkspaceId.make(id), {
                headers: Headers.fromInput(browser(stranger, id)),
              }).pipe(Effect.flip);
            assert.strictEqual((yield* asked(workspace))._tag, "WorkspaceNotFound");
            assert.strictEqual((yield* asked(ws()))._tag, "WorkspaceNotFound");
            // Without the header an unbound browser session gets an actionable 400.
            const missingHeader = yield* choose(browser(owner));
            assert.strictEqual(missingHeader.status, 400);
            assert.deepInclude(missingHeader.body, {
              _tag: "WorkspaceHeaderRequired",
              code: "workspace_header_required",
            });
          }).pipe(Effect.provide(served(auth()))),
      );

      it.live(
        "staff acting as someone lose the withheld permissions: reads stay, mutations that outlive impersonation are refused",
        () =>
          Effect.gen(function* () {
            const workspace = ws();
            const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
            const member = yield* join(workspace, "editor", `editor-${unique()}`);
            const desk = yield* signUp(`staff-${unique()}`);
            yield* updateUser(desk.userId, { role: "admin" });
            const actingAsOwner = yield* impersonate(desk, owner.userId);
            const headers = { cookie: actingAsOwner, origin, "peal-workspace": workspace };
            // Reads stay theirs; organization:update, apiKey:create, invitation:*, and member:* are withheld.
            assert.strictEqual((yield* status(headers)).status, 200);
            assert.strictEqual((yield* choose(headers)).status, 403);
            const keys = yield* call(
              HttpClientRequest.post("/api/keys").pipe(
                HttpClientRequest.bodyJsonUnsafe({ name: "Script", permissions: ["post:read"] }),
              ),
              headers,
            );
            assert.strictEqual(keys.status, 403);
            assert.deepInclude(keys.body, {
              _tag: "MissingPermission",
              permission: "apiKey:create",
            });
            const rpc = yield* AccessApi.Client;
            const rpcHeaders = Headers.fromInput(headers);
            const invitationId = InvitationId.make(`inv_${unique()}${unique()}`);
            const inviteRefused = yield* rpc
              .Invite(
                {
                  workspaceId: WorkspaceId.make(workspace),
                  invitationId,
                  invitee: Invitee.plain(inviteeSubject(invitationId), "blocked@example.test"),
                  role: "viewer",
                },
                { headers: rpcHeaders },
              )
              .pipe(Effect.flip);
            assert.strictEqual(inviteRefused._tag, "MissingPermission");
            const cancelRefused = yield* rpc
              .CancelInvitation(
                { workspaceId: WorkspaceId.make(workspace), invitationId },
                { headers: rpcHeaders },
              )
              .pipe(Effect.flip);
            assert.strictEqual(cancelRefused._tag, "MissingPermission");
            const roleRefused = yield* rpc
              .ChangeRole(
                {
                  workspaceId: WorkspaceId.make(workspace),
                  userId: member.userId,
                  role: "viewer",
                },
                { headers: rpcHeaders },
              )
              .pipe(Effect.flip);
            assert.strictEqual(roleRefused._tag, "MissingPermission");
            const removeRefused = yield* rpc
              .RemoveMember(
                { workspaceId: WorkspaceId.make(workspace), userId: member.userId },
                { headers: rpcHeaders },
              )
              .pipe(Effect.flip);
            assert.strictEqual(removeRefused._tag, "MissingPermission");
          }).pipe(Effect.provide(served(auth()))),
      );

      it.live(
        "an impersonation session stops at once when the impersonating staff member is banned or stripped of staff role",
        () =>
          Effect.gen(function* () {
            const workspace = ws();
            const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
            const bannedDesk = yield* signUp(`staff-ban-${unique()}`);
            yield* updateUser(bannedDesk.userId, { role: "admin" });
            const actingBanned = yield* impersonate(bannedDesk, owner.userId);
            const bannedHeaders = { cookie: actingBanned, origin, "peal-workspace": workspace };
            assert.strictEqual((yield* status(bannedHeaders)).status, 200);
            yield* updateUser(bannedDesk.userId, { banned: true });
            assert.strictEqual((yield* status(bannedHeaders)).status, 401);
            assert.strictEqual(
              (yield* call(HttpClientRequest.get("/api/invitations"), { cookie: actingBanned }))
                .status,
              401,
            );

            const demotedDesk = yield* signUp(`staff-demote-${unique()}`);
            yield* updateUser(demotedDesk.userId, { role: "admin" });
            const actingDemoted = yield* impersonate(demotedDesk, owner.userId);
            const demotedHeaders = { cookie: actingDemoted, origin, "peal-workspace": workspace };
            assert.strictEqual((yield* status(demotedHeaders)).status, 200);
            yield* updateUser(demotedDesk.userId, { role: "user" });
            assert.strictEqual((yield* status(demotedHeaders)).status, 401);
            assert.strictEqual(
              (yield* call(HttpClientRequest.get("/api/invitations"), { cookie: actingDemoted }))
                .status,
              401,
            );
          }).pipe(Effect.provide(served(auth()))),
      );

      it.live(
        "staff acting as someone let no application act for them, approve no device, change no account and join nothing",
        () =>
          Effect.gen(function* () {
            const workspace = ws();
            const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
            const desk = yield* signUp(`staff-${unique()}`);
            yield* updateUser(desk.userId, { role: "admin" });
            const actingAsOwner = yield* impersonate(desk, owner.userId);
            const headers = { cookie: actingAsOwner, origin };
            const post = <T>(path: string, body: T) =>
              call(
                HttpClientRequest.post(path).pipe(HttpClientRequest.bodyJsonUnsafe(body)),
                headers,
              );
            for (const [path, body] of [
              ["/api/auth/device/approve", { userCode: "SYNTHETIC" }],
              ["/api/auth/oauth2/consent", { accept: true }],
              ["/api/auth/oauth2/continue", { selected: true }],
              [
                "/api/auth/oauth2/update-consent",
                { id: "consent-synthetic", update: { scopes: ["openid"] } },
              ],
              ["/api/auth/update-user", { name: "Renamed by staff" }],
              [
                "/api/auth/change-password",
                { currentPassword: "synthetic-password-1", newPassword: "synthetic-password-2" },
              ],
              ["/api/auth/two-factor/enable", { password: "synthetic-password-1" }],
              ["/api/auth/revoke-sessions", {}],
              ["/api/oauth/workspace", { workspaceId: workspace }],
              ["/api/invitations/invitation-synthetic/accept", {}],
            ] as const) {
              const answer = yield* post(path, body);
              assert.strictEqual(answer.status, 403, `${path} answered ${answer.status}`);
            }
            const authorize = yield* call(
              HttpClientRequest.get(
                "/api/auth/oauth2/authorize?client_id=synthetic&response_type=code",
              ),
              headers,
            );
            assert.strictEqual(authorize.status, 403);
            // The member's own session is untouched: it still picks its workspace.
            const picked = yield* call(
              HttpClientRequest.post("/api/oauth/workspace").pipe(
                HttpClientRequest.bodyJsonUnsafe({ workspaceId: workspace }),
              ),
              browser(owner),
            );
            assert.strictEqual(picked.status, 200);
          }).pipe(Effect.provide(served(auth()))),
      );

      it.live(
        "membership is read on every request: a member removed a moment ago holds nothing",
        () =>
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
            assert.strictEqual((yield* choose(browser(admin, workspace))).status, 404);
          }).pipe(Effect.provide(served(auth()))),
      );

      it.live(
        "a key acts in its own workspace, within what its maker holds now; revoked, it stops at once",
        () =>
          Effect.gen(function* () {
            const workspace = ws();
            const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
            const admin = yield* join(workspace, "admin", `admin-${unique()}`);
            const key = yield* keyOf(admin, workspace, ["post:read", "organization:update"]);
            assert.strictEqual((yield* choose(key)).status, 200);
            // Another workspace named beside it: not found, never another's.
            assert.strictEqual((yield* status({ ...key, "peal-workspace": ws() })).status, 404);
            // Its maker becomes a viewer: the key no longer holds organization:update.
            const { client, headers } = yield* access(owner, workspace);
            yield* client.ChangeRole(
              { workspaceId: WorkspaceId.make(workspace), userId: admin.userId, role: "viewer" },
              { headers, consistency: "strong" },
            );
            assert.strictEqual((yield* status(key)).status, 200);
            assert.strictEqual((yield* choose(key)).status, 403);
            // Its maker leaves: the key acts for no one, and is revoked.
            yield* client.RemoveMember(
              { workspaceId: WorkspaceId.make(workspace), userId: admin.userId },
              { headers, consistency: "strong" },
            );
            assert.strictEqual((yield* status(key)).status, 401);
            const afterLeaving = yield* client.Keys.get(WorkspaceId.make(workspace), { headers });
            const adminsKey = Object.values(afterLeaving?.keys ?? {}).find(
              (k) => k.makerId === admin.userId,
            );
            assert.isNotNull(adminsKey?.revokedAt ?? null);

            const ownersKey = yield* keyOf(owner, workspace, ["post:read"]);
            const listed = yield* client.Keys.get(WorkspaceId.make(workspace), { headers });
            const keyId = Object.entries(listed?.keys ?? {}).find(
              ([, k]) => k.makerId === owner.userId,
            )?.[0];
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

      it.live(
        "a workspace that requires two-step verification refuses a member without it, never a key",
        () =>
          Effect.gen(function* () {
            const workspace = ws();
            const owner = yield* openWorkspace(workspace, `owner-${unique()}`);
            const viewer = yield* join(workspace, "viewer", `viewer-${unique()}`);
            const key = yield* keyOf(owner, workspace, ["post:read"]);
            const { client, headers } = yield* access(owner, workspace);
            // Refused while the owner's own account lacks it.
            const early = yield* client
              .RequireTwoStep(
                { workspaceId: WorkspaceId.make(workspace), required: true },
                { headers },
              )
              .pipe(Effect.flip);
            assert.strictEqual(early._tag, "SecondFactorRequired");
            yield* updateUser(owner.userId, { twoFactorEnabled: true });
            yield* client.RequireTwoStep(
              { workspaceId: WorkspaceId.make(workspace), required: true },
              { headers, consistency: "strong" },
            );
            const refused = yield* status(browser(viewer, workspace));
            assert.strictEqual(refused.status, 403);
            assert.deepInclude(refused.body, { code: "forbidden", reason: "secondStepRequired" });
            assert.strictEqual((yield* status(browser(owner, workspace))).status, 200);
            assert.strictEqual((yield* status(key)).status, 200);
          }).pipe(Effect.provide(served(auth()))),
      );

      it.live("staff in their own session are staff when they name no workspace", () =>
        Effect.gen(function* () {
          const desk = yield* signUp(`staff-${unique()}`);
          yield* updateUser(desk.userId, { role: "admin" });
          const disabled = yield* call(
            HttpClientRequest.post("/staff/short-links/DisableLink").pipe(
              HttpClientRequest.bodyJsonUnsafe({
                input: { code: "Abc1234", reason: "Reported as phishing" },
              }),
            ),
            browser(desk),
          );
          // Staff reach the command, which finds no such link.
          assert.notStrictEqual(disabled.status, 401);
          assert.notStrictEqual(disabled.status, 403);
          const someone = yield* signUp(`someone-${unique()}`);
          const refused = yield* call(
            HttpClientRequest.post("/staff/short-links/DisableLink").pipe(
              HttpClientRequest.bodyJsonUnsafe({
                input: { code: "Abc1234", reason: "Reported as phishing" },
              }),
            ),
            browser(someone),
          );
          assert.strictEqual(refused.status, 403);
          assert.strictEqual(UserId.make(desk.userId), desk.userId);
        }).pipe(Effect.provide(served(auth()))),
      );

      it.live(
        "staff in their own session act as a person on member APIs: they can create and list workspaces",
        () =>
          Effect.gen(function* () {
            const desk = yield* signUp(`staff-ws-${unique()}`);
            yield* updateUser(desk.userId, { role: "admin" });
            const workspace = ws();
            const { client, headers } = yield* access(desk);
            yield* client.CreateWorkspace(
              {
                workspaceId: WorkspaceId.make(workspace),
                name: "Staff Workspace",
                slug: slugOf(workspace),
              },
              { headers, consistency: "strong" },
            );
            const listed = yield* client.Workspaces({}, { headers });
            assert.deepStrictEqual(
              listed.workspaces.map((w) => ({ workspaceId: w.workspaceId, role: w.role })),
              [{ workspaceId: WorkspaceId.make(workspace), role: "owner" }],
            );
            // Staff routes still authenticate the same session as Staff.
            const health = yield* call(HttpClientRequest.get("/staff/health"), browser(desk));
            assert.strictEqual(health.status, 200);
          }).pipe(Effect.provide(served(auth()))),
      );

      it.live(
        "staff holding several roles are staff, and the legal role among them makes them an officer",
        () =>
          Effect.gen(function* () {
            const officer = yield* signUp(`officer-${unique()}`);
            // Better Auth's admin plugin keeps several roles comma-separated.
            yield* updateUser(officer.userId, { role: "admin,legal" });
            const disabled = yield* call(
              HttpClientRequest.post("/staff/short-links/DisableLink").pipe(
                HttpClientRequest.bodyJsonUnsafe({
                  input: { code: "Abc1234", reason: "Reported as phishing" },
                }),
              ),
              browser(officer),
            );
            assert.notStrictEqual(disabled.status, 401);
            assert.notStrictEqual(disabled.status, 403);
            const [staffActor, personActor] = yield* Effect.gen(function* () {
              const authenticator = yield* Authenticator;

              const headers = Headers.fromInput(browser(officer));
              return [
                yield* authenticator.authenticate(headers, { write: false, staff: true }),
                yield* authenticator.authenticate(headers, { write: false }),
              ] as const;
            }).pipe(Effect.provide(AuthenticatorLive));
            assert.deepStrictEqual(staffActor, {
              _tag: "Staff",
              staffId: UserId.make(officer.userId),
            });
            assert.deepStrictEqual(personActor, {
              _tag: "Person",
              userId: UserId.make(officer.userId),
              via: { _tag: "Session", secondFactor: false },
            });
            // The legal model's Officer, over the same Better Auth, answers them.
            const auth = yield* Auth;
            const legal = hostLegal(
              Layer.succeed(Auth, auth),
              Layer.mergeAll(Domain.InMemory, LegalMemoryStores),
            );
            const standing = yield* Effect.gen(function* () {
              const client = yield* LegalStaffApi.pipe(
                Domain.protocolInProcess,
                Layer.build,
                Effect.flatMap((protocol) => Effect.provide(LegalStaffApi.client, protocol)),
                Effect.provide(actingAs(staffActor)),
              );
              return yield* client.Standing({});
            }).pipe(Effect.scoped, Effect.provide(legal));
            assert.deepStrictEqual(standing, { staffId: officer.userId });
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
          assert.strictEqual(
            (yield* status({ authorization: `Bearer ${issued.body.key}` })).status,
            200,
          );
          const refused = yield* ask(browser(viewer, workspace));
          assert.strictEqual(refused.status, 403);
          assert.deepInclude(refused.body, {
            _tag: "MissingPermission",
            permission: "apiKey:create",
          });
          assert.strictEqual((yield* ask({ "peal-workspace": workspace })).status, 401);

          // GET /api/keys/:keyId/secret reveals the active sealed secret to a member with apiKey:read
          // (never to a viewer, unauthenticated caller, bearer API key, or after revocation).
          const reveal = (headers: Record<string, string>) =>
            call(HttpClientRequest.get(`/api/keys/${issued.body.keyId}/secret`), headers);
          const revealed = yield* reveal(browser(owner, workspace));
          assert.strictEqual(revealed.status, 200);
          assert.strictEqual(revealed.body.key, issued.body.key);
          assert.strictEqual((yield* reveal(browser(viewer, workspace))).status, 403);
          assert.strictEqual((yield* reveal({ "peal-workspace": workspace })).status, 401);
          assert.strictEqual(
            (yield* reveal({
              authorization: `Bearer ${issued.body.key}`,
              "peal-workspace": workspace,
            })).status,
            401,
          );

          // Revoking the key immediately blocks revealing its secret (404) and shreds the sealed row.
          const client = yield* AccessApi.Client;
          yield* client.RevokeKey(
            { keyId: issued.body.keyId as never },
            { headers: browser(owner, workspace), consistency: "strong" },
          );
          assert.strictEqual((yield* reveal(browser(owner, workspace))).status, 404);
        }).pipe(Effect.provide(served(auth()))),
      );
    },
  );
}
