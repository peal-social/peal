import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import { Access, AccessHandlers } from "peal-domain-access/Access.model";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { MemoryPostIndex } from "peal-domain-publishing/Post/PostIndex";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AccessVault } from "../src/Access/AccessVault.ts";
import { AddressingLive } from "../src/Access/AddressingLive.ts";
import { NoErasure } from "../src/Access/ErasureLive.ts";
import { InviteeAddressesLive } from "../src/Access/InviteeAddresses.ts";
import { partneringWith } from "../src/Access/PartneringLive.ts";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { MemoryAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { AuthenticatorLive } from "../src/Auth/Authenticator.ts";
import { AuthHandleLive } from "../src/Auth/AuthHandle.ts";
import { InvitationMailLive } from "../src/Auth/InvitationMailLive.ts";
import { ApiKeySecretsLive, MemoryApiKeySecretRows } from "../src/Auth/KeySecrets.ts";
import { MemberDirectoryRoutes, memberDirectoryPath } from "../src/Auth/MemberDirectory.ts";
import { MembershipsLive } from "../src/Auth/Memberships.ts";
import { BillingForRoomSlot, RoomLive } from "../src/Auth/RoomLive.ts";
import { AuthRoutes } from "../src/Auth/Routes.ts";
import { SessionLive } from "../src/Auth/SessionLive.ts";
import { inWorkspaceOfPath, inWorkspacePath } from "../src/Auth/WorkspacePath.ts";
import { DigestSources, DigestSourcesLive } from "../src/Notifications/DigestSources.ts";
import { TokenCipherLive } from "../src/SocialAccounts/TokenCipher.ts";
import { browser, join, keyOf, openWorkspace, origin, type Person, slugOf } from "./accounts.ts";
import { byText } from "./order.ts";
import { unique } from "./stores/support.ts";

// What the access model now serves a person and the web app: their
// workspaces, a workspace by its slug, the members' names and addresses,
// and live reads of a workspace's views. On a real HTTP server with Better
// Auth in memory, through the routes these pieces add (the wiring serves
// them in `Http.ts`; this suite mounts them itself).
const rpcPath = "/rpc/access";

/**
 * The access model alone, hosted as the server hosts it (`hostPeal`): its
 * session over Better Auth in memory and the model's own internal client,
 * its invitations' mail through sign-in's, and an audit that records
 * nothing (the audit logs are not what this suite reads).
 */
const served = () => {
  const inviteeAddresses = InviteeAddressesLive(inMemorySecret);
  const accessVault = AccessVault.pipe(Layer.provide(Domain.InMemory));
  const accessHost = Access.layer(AccessHandlers).pipe(
    Layer.provide(accessVault),
    Layer.provide(
      Layer.mergeAll(
        Domain.InMemory,
        InvitationMailLive.pipe(Layer.provide(AuthHandleLive)),
        NoErasure,
      ),
    ),
    Layer.provideMerge(RoomLive.pipe(Layer.provide(BillingForRoomSlot))),
    Layer.provideMerge(
      AddressingLive.pipe(Layer.provide(Layer.mergeAll(inviteeAddresses, accessVault))),
    ),
    Layer.provideMerge(partneringWith(false)),
  );
  const accessReads = AccessInternalApi.layerClientInProcess.pipe(Layer.provide(accessHost));
  const signIn = AuthLive(MemoryAuthDatabase, {
    secret: inMemorySecret,
    requireEmailVerification: false,
    rateLimit: false,
  }).pipe(
    Layer.provide(
      MembershipsLive.pipe(Layer.provide(Layer.mergeAll(accessReads, inviteeAddresses))),
    ),
    Layer.provide(AuthHandleLive),
  );
  const authenticator = AuthenticatorLive.pipe(
    Layer.provide(accessReads),
    Layer.provideMerge(signIn),
  );
  const session = SessionLive([AccessApi]).pipe(Layer.provideMerge(authenticator));
  const quietAudit = Layer.succeed(Audited, (effect) => effect);
  const access = Layer.mergeAll(session, quietAudit).pipe(Layer.provideMerge(accessHost));
  const clients = Layer.mergeAll(
    Layer.mergeAll(AccessInternalApi.layerClientInProcess, AccessApi.layerClientInProcess).pipe(
      Layer.provide(access),
    ),
    session,
    inviteeAddresses,
    ApiKeySecretsLive.pipe(Layer.provide(Layer.mergeAll(MemoryApiKeySecretRows, TokenCipherLive))),
  );
  const rpc = Layer.mergeAll(
    Layer.unwrap(Effect.map(AccessApi, (api) => HttpRouter.add("*", rpcPath, api.fetch))),
    Layer.unwrap(
      Effect.map(AccessApi, (api) =>
        HttpRouter.add("*", inWorkspacePath(rpcPath), inWorkspaceOfPath(api.fetch)),
      ),
    ),
  ).pipe(Layer.provide(access));
  const routes = Layer.mergeAll(AuthRoutes, MemberDirectoryRoutes, rpc).pipe(
    Layer.provide(clients),
  );
  return HttpRouter.serve(routes).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(clients, MemoryPostIndex)),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers: Record<string, string> = {}) =>
  HttpClient.execute(HttpClientRequest.setHeaders(request, headers)).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
    ),
  );

const directory = (headers: Record<string, string>) =>
  call(HttpClientRequest.get(memberDirectoryPath), headers);

/** `path` on the served server, as an absolute URL. */
const urlOf = (path: string) =>
  Effect.gen(function* () {
    const { address } = yield* HttpServer.HttpServer;
    if (!("port" in address))
      return yield* Effect.die(new Error("the test server listens on no port"));

    return `http://127.0.0.1:${address.port}${path}`;
  });

/** The access Api over the WebSocket protocol, at `path` on the served server, as `person`'s browser. */
const overWebSocket = (person: Person, path: string) =>
  Effect.gen(function* () {
    const url = yield* urlOf(path);
    const sockets = Layer.succeed(
      Socket.WebSocketConstructor,
      // Node's WebSocket takes `{ headers }` as its second argument; browsers send cookies automatically.
      (socketUrl: string) =>
        new globalThis.WebSocket(socketUrl, {
          headers: { cookie: person.cookie, origin },
        } as never),
    );
    return yield* AccessApi.clientWebSocket(url).pipe(
      Effect.provide([FetchHttpClient.layer, sockets]),
    );
  });

/** The access Api over the Domain protocol on HTTP, at `path`, as `person`'s browser. */
const overHttp = (person: Person, path: string) =>
  Effect.gen(function* () {
    const url = yield* urlOf(path);
    const withBrowser = Layer.effect(
      HttpClient.HttpClient,
      Effect.map(
        HttpClient.HttpClient,
        HttpClient.mapRequest(HttpClientRequest.setHeaders(browser(person))),
      ),
    ).pipe(Layer.provide(FetchHttpClient.layer));
    return yield* AccessApi.clientHttp(url).pipe(Effect.provide(withBrowser));
  });

const tagOf = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error._tag),
  );

describe("a person's workspaces", () => {
  it.live("a person lists theirs, finds one by its slug, and nobody else's", () =>
    Effect.gen(function* () {
      const first = `ws-${unique()}`;
      const second = `ws-${unique()}`;
      const owner = yield* openWorkspace(first);
      const editor = yield* join(first, "admin", `admin-${unique()}`);
      const access = yield* AccessApi.Client;
      yield* access.CreateWorkspace(
        {
          workspaceId: WorkspaceId.make(second),
          name: `Workspace ${second}`,
          slug: slugOf(second),
        },
        { headers: browser(editor), consistency: "strong" },
      );

      const mine = yield* access.Workspaces({}, { headers: browser(editor) });
      assert.deepStrictEqual(
        mine.workspaces.map((w) => [w.workspaceId, w.role]).toSorted(byText),
        [
          [first, "admin"],
          [second, "owner"],
        ].toSorted(byText),
      );
      const owners = yield* access.Workspaces({}, { headers: browser(owner) });
      assert.deepStrictEqual(
        owners.workspaces.map((w) => w.workspaceId),
        [first],
      );

      const found = yield* access.BySlug({ slug: slugOf(second) }, { headers: browser(editor) });
      assert.strictEqual(found.workspaceId, second);
      const bySlugError = yield* tagOf(
        access.BySlug({ slug: slugOf(second) }, { headers: browser(owner) }),
      );
      assert.strictEqual(bySlugError, "WorkspaceNotFound");
      const anonError = yield* tagOf(access.Workspaces({}, { headers: {} }));
      assert.strictEqual(anonError, "Unauthorized");

      // A key acts in its own workspace: it lists that one only.
      const key = yield* keyOf(editor, first, ["member:read"]);
      const keys = yield* access.Workspaces({}, { headers: key });
      assert.deepStrictEqual(
        keys.workspaces.map((w) => w.workspaceId),
        [first],
      );
    }).pipe(Effect.provide(served())),
  );

  it.live("the weekly digest reads every workspace of a person", () =>
    Effect.gen(function* () {
      const first = `ws-${unique()}`;
      const owner = yield* openWorkspace(first);
      const sources = yield* DigestSources;
      const workspaces = yield* sources.workspacesOf(owner.userId);
      assert.deepStrictEqual(workspaces, [WorkspaceId.make(first)]);
    }).pipe(Effect.provide(DigestSourcesLive.pipe(Layer.provideMerge(served())))),
  );
});

describe("the member directory", () => {
  it.live(
    "a member reads every member's name and address; others are answered as the view answers them",
    () =>
      Effect.gen(function* () {
        const ws = `ws-${unique()}`;
        const ownerName = `owner-${unique()}`;
        const owner = yield* openWorkspace(ws, ownerName);
        const viewerName = `viewer-${unique()}`;
        const viewer = yield* join(ws, "viewer", viewerName);
        const stranger = yield* openWorkspace(`ws-${unique()}`);

        const read = yield* directory(browser(viewer, ws));
        assert.strictEqual(read.status, 200);
        const byId = new Map<string, unknown>(
          read.body.items.map((item: { readonly userId: string }) => [item.userId, item]),
        );
        assert.deepStrictEqual(byId.get(owner.userId), {
          userId: owner.userId,
          role: "owner",
          name: ownerName,
          email: `${ownerName}@example.test`,
          twoFactor: false,
        });
        assert.deepStrictEqual(byId.get(viewer.userId), {
          userId: viewer.userId,
          role: "viewer",
          name: viewerName,
          email: `${viewerName}@example.test`,
          twoFactor: false,
        });

        assert.strictEqual((yield* directory(browser(stranger, ws))).status, 404);
        assert.strictEqual((yield* directory(browser(viewer))).status, 400);
        assert.strictEqual((yield* directory({ [workspaceHeader]: ws })).status, 401);
        // A key without member:read is refused by the view.
        const key = yield* keyOf(owner, ws, ["apiKey:read"]);
        assert.strictEqual((yield* directory({ ...key, [workspaceHeader]: ws })).status, 403);
      }).pipe(Effect.provide(served())),
  );
});

describe("a workspace named by the path", () => {
  it.live(
    "a call through the workspace's path acts in it; a header that names another is refused",
    () =>
      Effect.gen(function* () {
        const ws = `ws-${unique()}`;
        const owner = yield* openWorkspace(ws);
        const inPath = yield* overHttp(owner, `${rpcPath}/w/${ws}`);
        const roster = yield* inPath.Members.get(WorkspaceId.make(ws));
        assert.deepStrictEqual(roster?.members, { [owner.userId]: "owner" });
        // Without the path or the header, the session sees a person, whom the view refuses.
        const bare = yield* overHttp(owner, rpcPath);
        const bareError = yield* tagOf(bare.Members.get(WorkspaceId.make(ws)));
        assert.strictEqual(bareError, "MissingPermission");
        const mismatch = yield* call(HttpClientRequest.post(`${rpcPath}/w/${ws}`), {
          ...browser(owner, `ws-${unique()}`),
        });
        assert.strictEqual(mismatch.status, 400);
      }).pipe(Effect.provide(served())),
  );

  it.live("a live read over a WebSocket acts in the workspace its path names", () =>
    Effect.gen(function* () {
      const ws = `ws-${unique()}`;
      const owner = yield* openWorkspace(ws);
      const stranger = yield* openWorkspace(`ws-${unique()}`);

      const live = yield* overWebSocket(owner, `${rpcPath}/w/${ws}`);
      const first = yield* live.Members.watch(WorkspaceId.make(ws)).pipe(
        Stream.take(1),
        Stream.runCollect,
      );
      assert.deepStrictEqual(Array.from(first)[0]?.state?.members, { [owner.userId]: "owner" });

      // The same read without the path is a person's, which the view refuses.
      const bare = yield* overWebSocket(owner, rpcPath);
      const bareError = yield* tagOf(
        bare.Members.watch(WorkspaceId.make(ws)).pipe(Stream.take(1), Stream.runCollect),
      );
      assert.strictEqual(bareError, "MissingPermission");
      // Someone not in the workspace is refused by the session, as a call through the path is. (Over a
      // WebSocket, a refusal by the session drops the socket on this platform instead of delivering it:
      // see the report; the read is still never served.)
      const outsider = yield* overHttp(stranger, `${rpcPath}/w/${ws}`);
      const outsiderError = yield* tagOf(outsider.Members.get(WorkspaceId.make(ws)));
      assert.strictEqual(outsiderError, "WorkspaceNotFound");
    }).pipe(Effect.scoped, Effect.provide(served())),
  );
});
