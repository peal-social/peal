import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import { PartnerName } from "peal-domain-access/Partner/Details";
import { StaffApi as AccessStaffApi } from "peal-domain-access/StaffApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Auth, AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { MemoryAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { payerOf } from "../src/Billing/Payers.ts";
import { rpcPaths, servePeal } from "../src/Http.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import { create } from "../src/ShortLinks/Create.ts";
import { browser, join, openWorkspace, signUp, slugOf, type Person } from "./accounts.ts";
import { code1, destination, post, socialAccount, target } from "./fixtures.ts";
import { unique } from "./stores/support.ts";
import { ports } from "./support.ts";

// The staff console's calls on a real HTTP server: each read and each
// action staff only, in their own session, every action with a reason and
// kept in the staff's audit log. Synthetic accounts and ids only.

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
    Layer.provideMerge(Layer.mergeAll(host.clients, ports([code1]))),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers: Record<string, string>) =>
  HttpClient.execute(HttpClientRequest.setHeaders(request, headers)).pipe(
    Effect.flatMap((response) =>
      Effect.map(
        Effect.orElseSucceed(response.json, () => null),
        (body) => ({ status: response.status, body: body as any }),
      ),
    ),
  );

const command = (path: string, input: unknown, headers: Record<string, string>) =>
  call(
    HttpClientRequest.post(path).pipe(
      HttpClientRequest.bodyJsonUnsafe({
        commandId: crypto.randomUUID(),
        input,
        consistency: "strong",
      }),
    ),
    headers,
  );
const query = (path: string, input: unknown, headers: Record<string, string>) =>
  call(HttpClientRequest.query(path).pipe(HttpClientRequest.bodyJsonUnsafe({ input })), headers);
const view = (path: string, headers: Record<string, string>) =>
  call(HttpClientRequest.get(path), headers);

/** Reads until `done` holds: views and the audit log's index catch up just after a command. */
const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(Effect.repeat({ schedule: Schedule.spaced("20 millis"), until: done, times: 100 }));

/** Someone made staff, as the admin plugin's role makes them. */
const staffMember = Effect.gen(function* () {
  const desk = yield* signUp(`staff-${unique()}`);
  const auth = yield* Auth;
  const instance = yield* auth.auth;
  const context = yield* Effect.promise(() => instance.$context);
  yield* Effect.promise(() => context.internalAdapter.updateUser(desk.userId, { role: "admin" }));
  return desk;
}).pipe(Effect.provide(RuntimeContext.phantom), Effect.scoped);

/** Staff's own session, naming no workspace; the web app's server reads without an origin. */
const asStaff = (desk: Person) => browser(desk);
const readingAs = (desk: Person) => {
  const { origin: _, ...headers } = browser(desk);
  return headers;
};

describe("the staff console's calls", () => {
  it.live(
    "a reported short link: staff read it, turn it off with a reason, and the staff's audit log keeps who and why",
    () =>
      Effect.gen(function* () {
        const workspace = `ws-${unique()}`;
        yield* create({
          workspaceId: WorkspaceId.make(workspace),
          socialAccountId: socialAccount,
          postId: post,
          targetId: target,
          part: 0,
          destinations: [destination],
        });
        const desk = yield* staffMember;
        const read = yield* until(
          view(`/staff/short-links/Oversight/${code1}`, readingAs(desk)),
          (r) => r.status !== 200 || r.body !== null,
        );
        assert.strictEqual(read.status, 200);
        assert.strictEqual(read.body.destination, destination);
        assert.strictEqual(read.body.workspaceId, workspace);

        // A reason is required.
        const noReason = yield* command(
          "/staff/short-links/DisableLink",
          { code: code1 },
          asStaff(desk),
        );
        assert.strictEqual(noReason.status, 400);
        const off = yield* command(
          "/staff/short-links/DisableLink",
          { code: code1, reason: "Reported as phishing" },
          asStaff(desk),
        );
        assert.strictEqual(off.status, 200);
        assert.strictEqual(off.body.reply.disabled, true);

        const after = yield* until(
          view(`/staff/short-links/Oversight/${code1}`, readingAs(desk)),
          (r) => r.body?.lastSwitch !== null,
        );
        assert.strictEqual(after.body.lastSwitch.reason, "Reported as phishing");

        const log = yield* until(
          query("/staff/audit-logs/StaffEntries", { targetId: code1 }, readingAs(desk)),
          (r) => r.status !== 200 || r.body.entries.length > 0,
        );
        assert.strictEqual(log.status, 200);
        assert.deepInclude(log.body.entries[0], {
          staffId: desk.userId,
          action: "shortLinksStaff.disableLink",
          reason: "Reported as phishing",
          result: "success",
        });
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "a customer's free tier: staff take it away with a reason and read the customer; a member reaches none of it",
    () =>
      Effect.gen(function* () {
        const workspace = `ws-${unique()}`;
        const owner = yield* openWorkspace(workspace);
        yield* payerOf(WorkspaceId.make(workspace));
        const desk = yield* staffMember;

        const taken = yield* command(
          "/staff/billing/RequirePaymentMethod",
          { customerId: workspace, reason: "Free tier abused" },
          asStaff(desk),
        );
        assert.strictEqual(taken.status, 200);
        assert.deepStrictEqual(taken.body.reply, { freeTier: false });
        const customer = yield* until(
          view(`/staff/billing/Oversight/${workspace}`, readingAs(desk)),
          (r) => r.body?.freeTier === false,
        );
        assert.deepStrictEqual(customer.body.workspaces, [workspace]);
        assert.strictEqual(customer.body.lastFreeTierChange.reason, "Free tier abused");
        const problems = yield* view("/staff/billing/CreditProblems/open", readingAs(desk));
        assert.strictEqual(problems.status, 200);

        const log = yield* until(
          query("/staff/audit-logs/StaffEntries", { targetId: workspace }, readingAs(desk)),
          (r) => r.status !== 200 || r.body.entries.length > 0,
        );
        assert.strictEqual(log.body.entries[0].action, "billingStaff.requirePaymentMethod");
        assert.strictEqual(log.body.entries[0].reason, "Free tier abused");

        // The workspace's owner is no staff: refused, whatever they name.
        const refused = yield* command(
          "/staff/billing/RestoreFreeTier",
          { customerId: workspace, reason: "Mine" },
          browser(owner),
        );
        assert.strictEqual(refused.status, 403);
        assert.strictEqual(
          (yield* view(`/staff/billing/Oversight/${workspace}`, browser(owner))).status,
          403,
        );
        assert.strictEqual(
          (yield* query("/staff/audit-logs/StaffEntries", {}, browser(owner))).status,
          403,
        );
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "limit overrides: staff grant, list all active overrides, and revoke with audit log; a member is refused",
    () =>
      Effect.gen(function* () {
        const workspace = `ws-${unique()}`;
        const owner = yield* openWorkspace(workspace);
        yield* payerOf(WorkspaceId.make(workspace));
        const desk = yield* staffMember;

        const granted = yield* command(
          "/staff/billing/GrantLimitOverride",
          { customerId: workspace, reason: "Community partner" },
          asStaff(desk),
        );
        assert.strictEqual(granted.status, 200);
        assert.deepStrictEqual(granted.body.reply, { limitOverride: true });

        const oversight = yield* until(
          view(`/staff/billing/Oversight/${workspace}`, readingAs(desk)),
          (r) => r.body?.limitOverride === true,
        );
        assert.strictEqual(oversight.body.lastLimitOverrideChange.reason, "Community partner");

        const active = yield* until(
          view("/staff/billing/LimitOverrides/active", readingAs(desk)),
          (r) => r.body?.overrides?.[workspace]?.reason === "Community partner",
        );
        assert.strictEqual(active.status, 200);
        assert.strictEqual(active.body.overrides[workspace].by, desk.userId);

        const log = yield* until(
          query("/staff/audit-logs/StaffEntries", { targetId: workspace }, readingAs(desk)),
          (r) => r.status !== 200 || r.body.entries.length > 0,
        );
        assert.strictEqual(log.body.entries[0].action, "billingStaff.grantLimitOverride");
        assert.strictEqual(log.body.entries[0].reason, "Community partner");

        const revoked = yield* command(
          "/staff/billing/RevokeLimitOverride",
          { customerId: workspace, reason: "Override ended" },
          asStaff(desk),
        );
        assert.strictEqual(revoked.status, 200);
        assert.deepStrictEqual(revoked.body.reply, { limitOverride: false });

        const cleared = yield* until(
          view("/staff/billing/LimitOverrides/active", readingAs(desk)),
          (r) => r.body?.overrides?.[workspace] === undefined,
        );
        assert.strictEqual(cleared.status, 200);

        // Non-staff is refused on every override endpoint.
        assert.strictEqual(
          (yield* command(
            "/staff/billing/GrantLimitOverride",
            { customerId: workspace, reason: "Mine" },
            browser(owner),
          )).status,
          403,
        );
        assert.strictEqual(
          (yield* view("/staff/billing/LimitOverrides/active", browser(owner))).status,
          403,
        );
      }).pipe(Effect.provide(served())),
  );

  it.live("a workspace by its slug, and a person's workspaces, for staff only", () =>
    Effect.gen(function* () {
      const workspace = `ws-${unique()}`;
      const owner = yield* openWorkspace(workspace);
      const editor = yield* join(workspace, "editor", `editor-${unique()}`);
      const desk = yield* staffMember;

      const found = yield* query(
        "/staff/access/Oversight",
        { slug: slugOf(workspace) },
        readingAs(desk),
      );
      assert.strictEqual(found.status, 200);
      assert.strictEqual(found.body._tag, "Active");
      assert.strictEqual(found.body.workspaceId, workspace);
      assert.deepStrictEqual(found.body.members, {
        [owner.userId]: "owner",
        [editor.userId]: "editor",
      });

      const belongings = yield* query(
        "/staff/access/Belongings",
        { userId: editor.userId },
        readingAs(desk),
      );
      assert.strictEqual(belongings.status, 200);
      assert.strictEqual(belongings.body.workspaces[0].workspaceId, workspace);

      assert.strictEqual(
        (yield* query("/staff/access/Oversight", { workspaceId: workspace }, browser(owner)))
          .status,
        403,
      );
    }).pipe(Effect.provide(served())),
  );

  it.live("serves StaffApi over the Domain RPC protocol at /rpc/*-staff and /api/rpc/*-staff", () =>
    Effect.gen(function* () {
      const workspace = WorkspaceId.make(`ws-staff-rpc-${unique()}`);
      const owner = yield* openWorkspace(workspace);
      const desk = yield* staffMember;
      const server = yield* HttpServer.HttpServer;
      const port = server.address._tag === "UnixPathAddress" ? 0 : server.address.port;

      const accessStaff = yield* AccessStaffApi.client.pipe(
        Effect.provide(
          Domain.protocolHttp(`http://127.0.0.1:${port}/api${rpcPaths["access-staff"]}`).pipe(
            Layer.provide(FetchHttpClient.layer),
          ),
        ),
      );

      const found = yield* accessStaff.Oversight(
        { slug: Slug.make(slugOf(workspace)) },
        { headers: readingAs(desk) },
      );
      assert.strictEqual(found._tag, "Active");
      if (found._tag === "Active") {
        assert.strictEqual(found.workspaceId, workspace);
      }

      const refused = yield* accessStaff
        .Oversight({ workspaceId: workspace }, { headers: browser(owner) })
        .pipe(Effect.flip);
      assert.strictEqual(refused._tag, "StaffOnly");
    }).pipe(Effect.scoped, Effect.provide(served())),
  );

  it.live("GrantPartner on Access.StaffApi is recorded in the staff audit log", () =>
    Effect.gen(function* () {
      const workspace = WorkspaceId.make(`ws-grant-${unique()}`);
      yield* openWorkspace(workspace);
      const desk = yield* staffMember;
      const server = yield* HttpServer.HttpServer;
      const port = server.address._tag === "UnixPathAddress" ? 0 : server.address.port;

      const accessStaff = yield* AccessStaffApi.client.pipe(
        Effect.provide(
          Domain.protocolHttp(`http://127.0.0.1:${port}/api${rpcPaths["access-staff"]}`).pipe(
            Layer.provide(FetchHttpClient.layer),
          ),
        ),
      );
      yield* accessStaff.GrantPartner(
        { workspaceId: workspace, name: PartnerName.make("Audited Partner") },
        { headers: asStaff(desk), consistency: "strong" },
      );

      const log = yield* until(
        query("/staff/audit-logs/StaffEntries", { targetId: workspace }, readingAs(desk)),
        (r) => r.status !== 200 || r.body.entries.length > 0,
      );
      assert.strictEqual(log.status, 200);
      assert.deepInclude(log.body.entries[0], {
        staffId: desk.userId,
        action: "accessStaff.grantPartner",
        result: "success",
      });
    }).pipe(Effect.scoped, Effect.provide(served())),
  );
});
