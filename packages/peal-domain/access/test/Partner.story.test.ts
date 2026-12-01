import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { type Actor, member, staff } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Access, AccessHandlers } from "../src/Access.model.ts";
import { Erasure } from "../src/Erasure/Erasure.external.ts";
import { workspaceSteps } from "../src/Erasure/Step.ts";
import { InvitationMail } from "../src/Invitation/InvitationMail.external.ts";
import { DigestClaimed, InvalidExpiry, KeyTaken, PermissionNotGrantable } from "../src/Key/CreateKey.command.ts";
import { Digest } from "../src/Key/Digest.aggregate.ts";
import { AddCustomer, CustomerAdded, CustomerWorkspaceCreated, ExternalIdTaken } from "../src/Partner/AddCustomer.command.ts";
import { ClosePartner, PartnerClosed, PartnerOwnsWorkspaces } from "../src/Partner/ClosePartner.command.ts";
import { CreatePartnerKey, PartnerKeyCreated } from "../src/Partner/CreatePartnerKey.command.ts";
import { accentOf, allowsReturnTo, originsOf } from "../src/Partner/Details.ts";
import { GrantPartner } from "../src/Partner/GrantPartner.command.ts";
import { CustomerNotFound, CustomerOffboarded, OffboardCustomer } from "../src/Partner/OffboardCustomer.command.ts";
import { AlreadyPartner, OpenPartner, PartnerAccountsClosed, PartnerOpened } from "../src/Partner/OpenPartner.command.ts";
import { Partner } from "../src/Partner/Partner.aggregate.ts";
import { PartnerBearer } from "../src/Partner/PartnerBearer.view.ts";
import { PartnerDetailsInvalid } from "../src/Partner/PartnerDetailsInvalid.rejection.ts";
import { PartnerKey } from "../src/Partner/PartnerKey.aggregate.ts";
import { PartnerKeyNotFound } from "../src/Partner/PartnerKeyNotFound.rejection.ts";
import { PartnerKeys } from "../src/Partner/PartnerKeys.view.ts";
import { PartnerNotFound } from "../src/Partner/PartnerNotFound.rejection.ts";
import { Partnership } from "../src/Partner/Partnership.view.ts";
import { PartnerTerms } from "../src/Partner/PartnerTerms.context.ts";
import { PartnerKeyRevoked, RevokePartnerKey } from "../src/Partner/RevokePartnerKey.command.ts";
import { SelfService } from "../src/Partner/SelfService.query.ts";
import { Tenancy } from "../src/Partner/Tenancy.query.ts";
import { PartnerChanged, UpdatePartner } from "../src/Partner/UpdatePartner.command.ts";
import { IdClaimed, SlugClaimed, SlugTaken } from "../src/Workspace/CreateWorkspace.command.ts";
import { WorkspaceDeleted } from "../src/Workspace/DeleteWorkspace.command.ts";
import { Slug } from "../src/Workspace/Slug.id.ts";
import { IdClaim } from "../src/Workspace/IdClaim.aggregate.ts";
import { SlugClaim } from "../src/Workspace/SlugClaim.aggregate.ts";
import { Standing } from "../src/Workspace/Standing.view.ts";
import { Workspace } from "../src/Workspace/Workspace.aggregate.ts";
import { admin, as, at, created, digest, editor, inDays, keyId, otherKeyId, owner, viewer, ws } from "./fixtures.ts";

// A workspace's partner account: opening it (its people where the server
// lets them, else staff), what its customers see, the workspaces it owns
// for them, offboarding one, its keys, and closing it. Synthetic ids only.

const story = Story.make(Access, { layer: AccessHandlers, stub: [InvitationMail, Erasure] });
const acting = (actor: Actor) => Story.provide(CurrentActor, actor);
const terms = (selfService: boolean) => Story.provide(PartnerTerms, { selfService });
const partner = Partner.ref(ws);
const customerId = WorkspaceId.make("ws-customer-1");
const otherCustomerId = WorkspaceId.make("ws-customer-2");
const customerSlug = Slug.make("northwind-client-one");

const opened = new PartnerOpened({ name: "Embedding Co", generation: 1, by: "member" });

/** The home workspace with its account open, through commands, so every view holds it. */
const open = [
  Story.clock(at),
  Story.given(Workspace.ref(ws), created),
  acting(as("owner", owner)),
  terms(true),
  Story.when(new OpenPartner({ workspaceId: ws, name: "Embedding Co" })),
  Story.then(partner, opened),
] as const;

const addCustomer = (over: Partial<{ workspaceId: WorkspaceId; slug: Slug; externalId: string | null }> = {}) =>
  new AddCustomer({
    partnerId: ws,
    workspaceId: over.workspaceId ?? customerId,
    name: "Client One",
    slug: over.slug ?? customerSlug,
    externalId: over.externalId === undefined ? "client-1" : over.externalId,
  });

/** One customer's workspace, made as a partner key asked. */
const withCustomer = [
  ...open,
  Story.when(addCustomer()),
  Story.then(partner, new CustomerAdded({ workspaceId: customerId, externalId: "client-1", name: "Client One" })),
  Story.then(Workspace.ref(customerId), new CustomerWorkspaceCreated({ partnerId: ws, name: "Client One", slug: customerSlug })),
  Story.then(SlugClaim.ref(customerSlug), new SlugClaimed({ workspaceId: customerId })),
  Story.then(IdClaim.ref(customerId), new IdClaimed()),
] as const;

/** The owner of the home workspace who may also give posting: what a partner key draws on. */
const maker = member(ws, ["partner:read", "partner:manage", "post:read", "post:schedule"], owner, {
  _tag: "Session",
  secondFactor: false,
});

const createPartnerKey = (over: Partial<{ permissions: ReadonlyArray<string>; expiresAt: DateTime.Utc | null }> = {}) =>
  new CreatePartnerKey({
    keyId,
    workspaceId: ws,
    name: "Backend",
    start: "peal_partner_synt",
    digest,
    scopes: ["workspaces:write", "workspaces:read"],
    permissions: over.permissions ?? ["post:schedule", "post:read"],
    expiresAt: over.expiresAt === undefined ? null : over.expiresAt,
  });

const keyCreated = new PartnerKeyCreated({
  workspaceId: ws,
  generation: 1,
  name: "Backend",
  start: "peal_partner_synt",
  digest,
  scopes: ["workspaces:read", "workspaces:write"],
  permissions: ["post:read", "post:schedule"],
  makerId: owner,
  expiresAt: null,
});

describe("opening a partner account", () => {
  it.effect("an owner opens one where the server lets its people: its people read it", () =>
    story(
      ...open,
      Story.view(Partnership, partner, {
        _tag: "Open",
        name: "Embedding Co",
        logoUrl: null,
        accentColor: null,
        returnOrigins: [],
        customers: {},
      }),
      Story.query(SelfService, {}, { canOpen: true }),
      Story.query(Tenancy, { partnerId: ws }, ({ _tag }) => assert.strictEqual(_tag, "Open")),
    ),
  );

  it.effect("where the server's staff open them, a member is told to ask, and staff open it", () =>
    story(
      Story.given(Workspace.ref(ws), created),
      acting(as("owner", owner)),
      terms(false),
      Story.query(SelfService, {}, { canOpen: false }),
      Story.when(new OpenPartner({ workspaceId: ws, name: "Embedding Co" })),
      Story.rejected(new PartnerAccountsClosed()),
      acting(staff("staff-7")),
      Story.when(new GrantPartner({ workspaceId: ws, name: "Embedding Co" })),
      Story.then(partner, new PartnerOpened({ name: "Embedding Co", generation: 1, by: "staff" })),
    ),
  );

  it.effect("only staff grant one; only owners and admins open one; never twice", () =>
    story(
      ...open,
      Story.when(new GrantPartner({ workspaceId: ws, name: "Another" })),
      Story.rejected(new StaffOnly()),
      Story.when(new OpenPartner({ workspaceId: ws, name: "Again" })),
      Story.rejected(new AlreadyPartner()),
      acting(staff("staff-7")),
      Story.when(new GrantPartner({ workspaceId: ws, name: "Again" })),
      Story.rejected(new AlreadyPartner()),
      acting(as("editor", editor)),
      Story.when(new OpenPartner({ workspaceId: WorkspaceId.make("ws-2"), name: "Mine" })),
      Story.rejected(new MissingPermission({ permission: "partner:manage" })),
    ),
  );
});

describe("what its customers see", () => {
  it.effect("an admin sets its logo, accent and return origins, kept as the hosted pages use them", () =>
    story(
      ...open,
      acting(as("admin", admin)),
      Story.when(
        new UpdatePartner({
          workspaceId: ws,
          logoUrl: "https://cdn.example.com/logo.png",
          accentColor: "#1d4ed8",
          returnOrigins: ["https://app.example.com/", "http://localhost:3000", "https://app.example.com"],
        }),
      ),
      Story.then(
        partner,
        new PartnerChanged({
          name: "Embedding Co",
          logoUrl: "https://cdn.example.com/logo.png",
          accentColor: "#1D4ED8",
          returnOrigins: ["https://app.example.com", "http://localhost:3000"],
        }),
      ),
      // The same again changes nothing; null removes the logo.
      Story.when(new UpdatePartner({ workspaceId: ws, accentColor: "#1D4ED8" })),
      Story.then(partner),
      Story.when(new UpdatePartner({ workspaceId: ws, logoUrl: null, name: "Embedding Company" })),
      Story.then(
        partner,
        new PartnerChanged({
          name: "Embedding Company",
          logoUrl: null,
          accentColor: "#1D4ED8",
          returnOrigins: ["https://app.example.com", "http://localhost:3000"],
        }),
      ),
    ),
  );

  it.effect("a colour too light, a logo over plain HTTP or an address with a path is refused, nothing changed", () =>
    story(
      ...open,
      Story.when(new UpdatePartner({ workspaceId: ws, accentColor: "#fafafa" })),
      Story.rejected(new PartnerDetailsInvalid({ problem: { field: "accentColor", reason: "lowContrast" } })),
      Story.when(new UpdatePartner({ workspaceId: ws, accentColor: "blue" })),
      Story.rejected(new PartnerDetailsInvalid({ problem: { field: "accentColor", reason: "malformed" } })),
      Story.when(new UpdatePartner({ workspaceId: ws, logoUrl: "http://cdn.example.com/logo.png" })),
      Story.rejected(new PartnerDetailsInvalid({ problem: { field: "logoUrl", reason: "notHttps" } })),
      Story.when(new UpdatePartner({ workspaceId: ws, returnOrigins: ["https://app.example.com/back"] })),
      Story.rejected(new PartnerDetailsInvalid({ problem: { field: "returnOrigins", reason: "notAnOrigin" } })),
      Story.when(new UpdatePartner({ workspaceId: ws, returnOrigins: ["https://user:pw@app.example.com"] })),
      Story.rejected(new PartnerDetailsInvalid({ problem: { field: "returnOrigins", reason: "credentials" } })),
      Story.then(partner),
    ),
  );

  it.effect("a workspace with no account has nothing to change, and an editor changes nothing", () =>
    story(
      Story.given(Workspace.ref(ws), created),
      acting(as("owner", owner)),
      Story.when(new UpdatePartner({ workspaceId: ws, name: "Nobody" })),
      Story.rejected(new PartnerNotFound()),
      Story.when(new ClosePartner({ workspaceId: ws })),
      Story.rejected(new PartnerNotFound()),
      acting(as("editor", editor)),
      Story.when(new UpdatePartner({ workspaceId: ws, name: "Nobody" })),
      Story.rejected(new MissingPermission({ permission: "partner:manage" })),
    ),
  );

  it("the rules the hosted pages read: twenty origins at most, an exact origin to return to", () => {
    const many = Array.from({ length: 21 }, (_, index) => `https://app${index}.example.com`);
    expect(originsOf(many)._tag).toBe("Failure");
    expect(accentOf("#000000")._tag).toBe("Success");
    expect(allowsReturnTo(["https://app.example.com"], "https://app.example.com/done?x=1")).toBe(true);
    expect(allowsReturnTo(["https://app.example.com"], "https://evil.example.com/done")).toBe(false);
  });
});

describe("the workspaces it owns", () => {
  it.effect("a customer's workspace has no member; its people see it listed with the partner's own id", () =>
    story(
      ...withCustomer,
      Story.view(Standing, Workspace.ref(customerId), { members: {}, twoStepRequired: false }),
      Story.view(Partnership, partner, (v) => {
        assert.strictEqual(v._tag, "Open");
        if (v._tag === "Open") assert.strictEqual(v.customers[customerId]?.externalId, "client-1");
      }),
      Story.query(Tenancy, { partnerId: ws }, (tenant) => {
        assert.strictEqual(tenant._tag === "Open" ? tenant.customers[customerId] : undefined, "client-1");
      }),
    ),
  );

  it.effect("an external id names one workspace: asked again, the first is named; a slug held is refused", () =>
    story(
      ...withCustomer,
      Story.when(addCustomer({ workspaceId: otherCustomerId, slug: Slug.make("client-other") })),
      Story.rejected(new ExternalIdTaken({ workspaceId: customerId })),
      Story.when(addCustomer({ workspaceId: otherCustomerId, externalId: "client-2" })),
      Story.rejected(new SlugTaken()),
      Story.when(addCustomer({ workspaceId: otherCustomerId, slug: Slug.make("client-other"), externalId: null })),
      Story.then(partner, new CustomerAdded({ workspaceId: otherCustomerId, externalId: null, name: "Client One" })),
      Story.then(
        Workspace.ref(otherCustomerId),
        new CustomerWorkspaceCreated({ partnerId: ws, name: "Client One", slug: Slug.make("client-other") }),
      ),
      Story.then(SlugClaim.ref(Slug.make("client-other")), new SlugClaimed({ workspaceId: otherCustomerId })),
      Story.then(IdClaim.ref(otherCustomerId), new IdClaimed()),
    ),
  );

  it.effect("no account, no customer", () =>
    story(Story.when(addCustomer()), Story.rejected(new PartnerNotFound())),
  );

  it.effect("offboarding one deletes it through the workspace's own erasure", () =>
    story(
      ...withCustomer,
      Story.when(new OffboardCustomer({ partnerId: ws, workspaceId: customerId })),
      Story.then(partner, new CustomerOffboarded({ workspaceId: customerId })),
      Story.then(Workspace.ref(customerId), new WorkspaceDeleted({ deletedBy: null })),
      ...workspaceSteps.flatMap((step) => [
        Story.call(Erasure.erase, { step, workspaceId: customerId }),
        Story.succeed(Erasure.erase, "done" as const),
      ]),
      Story.when(new OffboardCustomer({ partnerId: ws, workspaceId: customerId })),
      Story.rejected(new CustomerNotFound({ workspaceId: customerId })),
    ),
  );

  it.effect("the account closes only once it owns none, and may be opened again", () =>
    story(
      ...withCustomer,
      Story.when(new ClosePartner({ workspaceId: ws })),
      Story.rejected(new PartnerOwnsWorkspaces({ workspaces: 1 })),
      Story.given(partner, new CustomerOffboarded({ workspaceId: customerId })),
      Story.when(new ClosePartner({ workspaceId: ws })),
      Story.then(partner, new PartnerClosed()),
      Story.view(Partnership, partner, { _tag: "Closed" }),
      Story.query(Tenancy, { partnerId: ws }, { _tag: "NotOpen" }),
      Story.when(new OpenPartner({ workspaceId: ws, name: "Embedding Co" })),
      Story.then(partner, new PartnerOpened({ name: "Embedding Co", generation: 2, by: "member" })),
    ),
  );
});

describe("its keys", () => {
  it.effect("an owner in person makes one: shown by its start, found by its digest, in this opening", () =>
    story(
      ...open,
      acting(maker),
      Story.when(createPartnerKey()),
      Story.then(PartnerKey.ref(keyId), keyCreated),
      Story.then(Digest.ref(digest), new DigestClaimed({ keyId })),
      Story.replied({ keyId, start: "peal_partner_synt" }),
      Story.view(PartnerBearer, digest, (v) => {
        assert.strictEqual(v._tag, "Active");
        if (v._tag === "Active") assert.strictEqual(v.generation, 1);
      }),
      Story.view(PartnerKeys, partner, (v) => {
        assert.strictEqual(v.keys[keyId]?.start, "peal_partner_synt");
        assert.strictEqual(v.keys[keyId]?.revokedAt, null);
      }),
    ),
  );

  it.effect("never through a key or staff acting, never what its maker lacks nor what a partner key never holds", () =>
    story(
      ...open,
      acting(member(ws, ["partner:manage", "post:read"], owner, { _tag: "ApiKey", keyId: "key_other1" })),
      Story.when(createPartnerKey({ permissions: ["post:read"] })),
      Story.rejected(new PersonRequired()),
      acting(maker),
      Story.when(createPartnerKey({ permissions: ["post:read", "post:delete"] })),
      Story.rejected(new PermissionNotGrantable({ permissions: ["post:delete"] })),
      acting(as("owner", owner)),
      Story.when(createPartnerKey({ permissions: ["member:read"] })),
      Story.rejected(new PermissionNotGrantable({ permissions: ["member:read"] })),
      acting(maker),
      Story.when(createPartnerKey({ expiresAt: inDays(400) })),
      Story.rejected(new InvalidExpiry({ maxDays: 365 })),
      Story.given(Digest.ref(digest), new DigestClaimed({ keyId: otherKeyId })),
      Story.when(createPartnerKey()),
      Story.rejected(new KeyTaken()),
    ),
  );

  it.effect("no account, no key", () =>
    story(
      Story.given(Workspace.ref(ws), created),
      acting(maker),
      Story.when(createPartnerKey()),
      Story.rejected(new PartnerNotFound()),
    ),
  );

  it.effect("revoked, it stops; closing the account empties the list", () =>
    story(
      ...open,
      acting(maker),
      Story.when(createPartnerKey()),
      Story.then(PartnerKey.ref(keyId), keyCreated),
      Story.then(Digest.ref(digest), new DigestClaimed({ keyId })),
      acting(as("viewer", viewer)),
      Story.when(new RevokePartnerKey({ keyId })),
      Story.rejected(new MissingPermission({ permission: "partner:manage" })),
      acting(as("admin", admin)),
      Story.when(new RevokePartnerKey({ keyId: otherKeyId })),
      Story.rejected(new PartnerKeyNotFound({ keyId: otherKeyId })),
      Story.when(new RevokePartnerKey({ keyId })),
      Story.then(PartnerKey.ref(keyId), new PartnerKeyRevoked({ workspaceId: ws, digest })),
      Story.replied({ revoked: true }),
      Story.view(PartnerBearer, digest, { _tag: "Revoked" }),
      Story.when(new ClosePartner({ workspaceId: ws })),
      Story.then(partner, new PartnerClosed()),
      Story.view(PartnerKeys, partner, { keys: {} }),
    ),
  );
});
