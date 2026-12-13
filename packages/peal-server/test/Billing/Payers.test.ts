import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { ExternalId } from "peal-domain-access/Partner/Details";
import { StaffApi as AccessStaffApi } from "peal-domain-access/StaffApi.api";
import { Slug, WorkspaceName } from "peal-domain-access/Workspace/Slug.id";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { staff } from "peal-domain-shared/Actor";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../../src/Auth/Auth.ts";
import { MemoryAuthDatabase } from "../../src/Auth/AuthDatabase.ts";
import { enrol, payerOf } from "../../src/Billing/Payers.ts";
import { servePeal } from "../../src/Http.ts";
import { outsideInMemory } from "../../src/Outside.ts";
import { hostPeal, MemoryStores } from "../../src/PealLive.ts";
import { browser, openWorkspace } from "../accounts.ts";
import { unique } from "../stores/support.ts";
import { actingAs, ports } from "../support.ts";

// Who pays for a partner's customer's workspace, through the whole server:
// the partner's route makes it and bills it with the partner, and
// anything that counts for it (`payerOf`) bills it the same way, in
// whichever order they come, a request that stopped between making it and
// billing it included. A workspace billed already keeps its customer.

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
  Effect.provide(actingAs(staff("staff-payers"))),
);

/** A partner account opened by staff, and a key of its that makes workspaces. */
const partner = Effect.gen(function* () {
  const home = `ws-${unique()}`;
  const owner = yield* openWorkspace(home, `owner-${unique()}`);
  const desk = yield* asStaff;
  yield* desk.GrantPartner(
    { workspaceId: WorkspaceId.make(home), name: "Embedding Co" },
    { consistency: "strong" },
  );
  const issued = yield* call(
    HttpClientRequest.post("/api/partner/keys").pipe(
      HttpClientRequest.bodyJsonUnsafe({
        name: "Backend",
        scopes: ["workspaces:write"],
        permissions: ["post:read"],
      }),
    ),
    browser(owner, home),
  );

  return { home: WorkspaceId.make(home), key: String(issued.body.key) };
});

const make = (key: string, externalId: string) =>
  call(
    HttpClientRequest.post("/api/partner/workspaces").pipe(
      HttpClientRequest.bodyJsonUnsafe({ name: "Client", externalId }),
    ),
    { authorization: `Bearer ${key}` },
  );

/** What the route does before it bills: the workspace made for the partner, and nothing else. */
const madeOnly = (
  home: WorkspaceId,
  externalId: string,
  consistency: "strong" | "eventual" = "strong",
) =>
  Effect.gen(function* () {
    const access = yield* AccessInternalApi.Client;
    const workspaceId = WorkspaceId.make(crypto.randomUUID());
    yield* access.AddCustomer(
      {
        partnerId: home,
        workspaceId,
        name: WorkspaceName.make("Client"),
        slug: Slug.make(`client-${unique()}`),
        externalId: ExternalId.make(externalId),
      },
      { consistency },
    );

    return workspaceId;
  });

const billedTo = (workspaceId: WorkspaceId) =>
  Effect.flatMap(BillingInternalApi.Client, (billing) => billing.Payer.get(workspaceId)).pipe(
    Effect.map((payer) => payer?.customerId ?? null),
  );

describe("who pays for a partner's customer's workspace", () => {
  it.live(
    "made by the partner's route: billed with the partner, and counting for it finds the partner paying",
    () =>
      Effect.gen(function* () {
        const { home, key } = yield* partner;
        const made = yield* make(key, `c-${unique()}`);
        assert.strictEqual(made.status, 201);
        const workspaceId = WorkspaceId.make(made.body.id);
        const billed = yield* billedTo(workspaceId);
        assert.strictEqual(billed, home);
        const payer = yield* payerOf(workspaceId);
        assert.strictEqual(payer, home);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "a request that stopped before billing: sent again it answers 409 with the workspace, and its first use bills it to the partner",
    () =>
      Effect.gen(function* () {
        const { home, key } = yield* partner;
        const externalId = `c-${unique()}`;
        const workspaceId = yield* madeOnly(home, externalId);
        const again = yield* make(key, externalId);
        assert.deepStrictEqual([again.status, again.body.workspaceId], [409, workspaceId]);
        const before = yield* billedTo(workspaceId);
        assert.strictEqual(before, null);
        const payer = yield* payerOf(workspaceId);
        assert.strictEqual(payer, home);
        const after = yield* billedTo(workspaceId);
        assert.strictEqual(after, home);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "counted for before the route billed it: the partner pays, and the route's enrolment agrees",
    () =>
      Effect.gen(function* () {
        const { home } = yield* partner;
        const workspaceId = yield* madeOnly(home, `c-${unique()}`);
        const payer = yield* payerOf(workspaceId);
        assert.strictEqual(payer, home);
        // The route's own step, after: the same pair, decided once.
        const enrolled = yield* enrol(workspaceId, home);
        assert.strictEqual(enrolled, home);
        const billed = yield* billedTo(workspaceId);
        assert.strictEqual(billed, home);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "used the moment it is made, before any view applied it: the partner pays, read from the workspace itself",
    () =>
      Effect.gen(function* () {
        const { home } = yield* partner;
        const workspaceId = yield* madeOnly(home, `c-${unique()}`, "eventual");
        const payer = yield* payerOf(workspaceId);
        assert.strictEqual(payer, home);
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "a workspace billed already keeps its customer: enrolled elsewhere, it answers who pays",
    () =>
      Effect.gen(function* () {
        const own = WorkspaceId.make(`ws-${unique()}`);
        const other = WorkspaceId.make(`ws-${unique()}`);
        const initial = yield* payerOf(own);
        assert.strictEqual(initial, own);
        const enrolled = yield* enrol(own, other);
        assert.strictEqual(enrolled, own);
        const after = yield* payerOf(own);
        assert.strictEqual(after, own);
      }).pipe(Effect.provide(served())),
  );
});
