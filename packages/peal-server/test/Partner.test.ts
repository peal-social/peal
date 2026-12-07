import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { StaffApi as AccessStaffApi } from "peal-domain-access/StaffApi.api";
import { staff } from "peal-domain-shared/Actor";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { MemoryAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { browser, join, openWorkspace } from "./accounts.ts";
import { unique } from "./stores/support.ts";
import { actingAs, ports } from "./support.ts";

// A partner account through the server: staff open it (this server leaves
// it to them), its owner issues a key on the route that shows it once, and
// the key makes, lists and offboards its customers' workspaces, and acts
// inside them on the models' Apis, never in the home workspace.

const options = { secret: inMemorySecret, requireEmailVerification: false, rateLimit: false };

const served = () => {
  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(MemoryAuthDatabase, options),
    outsideInMemory(),
  );
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, host.access, ports([]))),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers: Record<string, string> = {}) =>
  HttpClient.execute(HttpClientRequest.setHeaders(request, headers)).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
    ),
  );

const asStaff = AccessStaffApi.pipe(
  Domain.protocolInProcess,
  Layer.build,
  Effect.flatMap((protocol) => Effect.provide(AccessStaffApi.client, protocol)),
  Effect.provide(actingAs(staff("staff-partner"))),
);

const issue = (headers: Record<string, string>, scopes: ReadonlyArray<string>) =>
  call(
    HttpClientRequest.post("/api/partner/keys").pipe(
      HttpClientRequest.bodyJsonUnsafe({ name: "Backend", scopes, permissions: ["post:read"] }),
    ),
    headers,
  );

const bearer = (key: string, workspaceId?: string): Record<string, string> => ({
  authorization: `Bearer ${key}`,
  ...(workspaceId === undefined ? {} : { "peal-workspace": workspaceId }),
});

describe("partner accounts, served", () => {
  it.live(
    "staff open it; its key makes, lists and offboards customers, and acts only inside them",
    () =>
      Effect.gen(function* () {
        const home = `ws-${unique()}`;
        const owner = yield* openWorkspace(home, `owner-${unique()}`);
        const access = yield* AccessApi.Client;
        const headers = Headers.fromInput(browser(owner, home));

        // This server leaves opening one to its staff.
        const refused = yield* access
          .OpenPartner({ workspaceId: WorkspaceId.make(home), name: "Embedding Co" }, { headers })
          .pipe(Effect.flip);
        assert.strictEqual(refused._tag, "PartnerAccountsClosed");
        assert.deepStrictEqual(yield* access.SelfService({}, { headers }), { canOpen: false });
        const desk = yield* asStaff;
        yield* desk.GrantPartner(
          { workspaceId: WorkspaceId.make(home), name: "Embedding Co" },
          { consistency: "strong" },
        );
        const partnership = yield* access.Partnership.get(WorkspaceId.make(home), { headers });
        assert.strictEqual(partnership?._tag, "Open");

        // A key, shown once; one that only reads beside it.
        const issued = yield* issue(browser(owner, home), [
          "workspaces:read",
          "workspaces:write",
          "workspaces:delete",
        ]);
        assert.strictEqual(issued.status, 201);
        const key: string = issued.body.key;
        assert.isTrue(key.startsWith("peal_partner_"));
        const reader: string = (yield* issue(browser(owner, home), ["workspaces:read"])).body.key;

        // Customers: made, listed, never by a key without the scope.
        const made = yield* call(
          HttpClientRequest.post("/api/partner/workspaces").pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "Client One", externalId: "c-1" }),
          ),
          bearer(key),
        );
        assert.strictEqual(made.status, 201);
        const customer: string = made.body.id;
        const again = yield* call(
          HttpClientRequest.post("/api/partner/workspaces").pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "Client One", externalId: "c-1" }),
          ),
          bearer(key),
        );
        assert.strictEqual(again.status, 409);
        assert.deepStrictEqual(again.body, {
          _tag: "ExternalIdTaken",
          code: "external_id_in_use",
          message:
            "A customer workspace with this externalId already exists. Call GET /api/partner/workspaces to look up its id.",
          workspaceId: customer,
        });
        const listed = yield* call(
          HttpClientRequest.get("/api/partner/workspaces"),
          bearer(reader),
        );
        assert.deepStrictEqual(listed.body.workspaces, [
          { id: customer, externalId: "c-1", name: "Client One" },
        ]);
        const notAllowed = yield* call(
          HttpClientRequest.post("/api/partner/workspaces").pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "Client Two" }),
          ),
          bearer(reader),
        );
        assert.strictEqual(notAllowed.status, 403);

        // Inside a customer's workspace it acts; in its home, or naming none, it finds nothing.
        const status = (h: Record<string, string>) =>
          call(HttpClientRequest.get("/api/v1/links/status"), h);
        assert.strictEqual((yield* status(bearer(key, customer))).status, 200);
        assert.strictEqual((yield* status(bearer(key, home))).status, 404);
        assert.strictEqual((yield* status(bearer(key))).status, 404);
        // A person's own routes never take it.
        assert.strictEqual(
          (yield* call(HttpClientRequest.get("/api/partner/workspaces"), browser(owner, home)))
            .status,
          401,
        );

        // Closing waits for the customers to go; then its keys stop.
        const owns = yield* access
          .ClosePartner({ workspaceId: WorkspaceId.make(home) }, { headers })
          .pipe(Effect.flip);
        assert.strictEqual(owns._tag, "PartnerOwnsWorkspaces");
        const gone = yield* call(
          HttpClientRequest.delete(`/api/partner/workspaces/${customer}`),
          bearer(key),
        );
        assert.strictEqual(gone.status, 202);
        assert.strictEqual((yield* status(bearer(key, customer))).status, 404);
        yield* access.ClosePartner(
          { workspaceId: WorkspaceId.make(home) },
          { headers, consistency: "strong" },
        );
        assert.strictEqual(
          (yield* call(HttpClientRequest.get("/api/partner/workspaces"), bearer(reader))).status,
          401,
        );
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "demoting a partner key's maker to viewer strips its partner workspace scopes immediately",
    () =>
      Effect.gen(function* () {
        const home = `ws-${unique()}`;
        const owner = yield* openWorkspace(home, `owner-${unique()}`);
        const admin = yield* join(home, "admin", `admin-${unique()}`);
        const access = yield* AccessApi.Client;
        const ownerHeaders = Headers.fromInput(browser(owner, home));

        const desk = yield* asStaff;
        yield* desk.GrantPartner(
          { workspaceId: WorkspaceId.make(home), name: "Demoted Co" },
          { consistency: "strong" },
        );

        const issued = yield* issue(browser(admin, home), [
          "workspaces:read",
          "workspaces:write",
          "workspaces:delete",
        ]);
        assert.strictEqual(issued.status, 201);
        const key: string = issued.body.key;

        const created = yield* call(
          HttpClientRequest.post("/api/partner/workspaces").pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "Customer Before Demotion" }),
          ),
          bearer(key),
        );
        assert.strictEqual(created.status, 201);
        const customerId: string = created.body.id;

        // Owner demotes the key's maker from admin to viewer: partner scopes must vanish.
        yield* access.ChangeRole(
          { workspaceId: WorkspaceId.make(home), userId: admin.userId, role: "viewer" },
          { headers: ownerHeaders, consistency: "strong" },
        );

        const listRefused = yield* call(
          HttpClientRequest.get("/api/partner/workspaces"),
          bearer(key),
        );
        assert.strictEqual(listRefused.status, 403);
        assert.deepStrictEqual(listRefused.body, {
          _tag: "MissingScope",
          scope: "workspaces:read",
        });

        const createRefused = yield* call(
          HttpClientRequest.post("/api/partner/workspaces").pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "Customer After Demotion" }),
          ),
          bearer(key),
        );
        assert.strictEqual(createRefused.status, 403);
        assert.deepStrictEqual(createRefused.body, {
          _tag: "MissingScope",
          scope: "workspaces:write",
        });

        const deleteRefused = yield* call(
          HttpClientRequest.delete(`/api/partner/workspaces/${customerId}`),
          bearer(key),
        );
        assert.strictEqual(deleteRefused.status, 403);
        assert.deepStrictEqual(deleteRefused.body, {
          _tag: "MissingScope",
          scope: "workspaces:delete",
        });
      }).pipe(Effect.provide(served())),
  );
});
