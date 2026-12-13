import * as Domain from "@alchemy.run/domain";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { StaffApi as AccessStaffApi } from "peal-domain-access/StaffApi.api";
import { staff } from "peal-domain-shared/Actor";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AuthLive, inMemorySecret } from "../src/Auth/Auth.ts";
import { MemoryAuthDatabase } from "../src/Auth/AuthDatabase.ts";
import { servePeal } from "../src/Http.ts";
import { FakeReceivers, fakeReceiverHost } from "../src/Outbound/FakeReceivers.ts";
import { outsideInMemory } from "../src/Outside.ts";
import { hostPeal, MemoryStores } from "../src/PealLive.ts";
import type { PlatformAdapter } from "../src/Platforms/Adapter.ts";
import { PlatformAdapters } from "../src/Platforms/Registry.ts";
import { browser, join, openWorkspace, secretOf } from "./accounts.ts";
import { unique } from "./stores/support.ts";
import { actingAs, ports } from "./support.ts";

// Partner embedding end-to-end across the server:
// 1. Staff-only override (`PEAL_PARTNER_SELF_SERVICE=false`) and legacy `/api/partner/workspaces`.
// 2. Self-service default (`true`), `/api/v1/partner/workspaces` CRUD + idempotency.
// 3. Partner-wide BYO OAuth app inheritance (plus per-customer override).
// 4. Partner-level multi-tenant webhook fan-out with `workspaceExternalId`.
// 5. Brokered `returnUrl` + `headless` + `getSelection` + branded picker handoff.

const options = { secret: inMemorySecret, requireEmailVerification: false, rateLimit: false };

const served = (opts?: {
  readonly selfService?: boolean;
  readonly slackAccounts?: number;
  readonly seenOAuth?: Array<{
    readonly redirectUri: string;
    readonly clientId: string | null;
    readonly clientSecret: string | null;
  }>;
}) => {
  const baseOutside = outsideInMemory();
  const mockSlack: PlatformAdapter | undefined =
    opts?.seenOAuth === undefined && opts?.slackAccounts === undefined
      ? undefined
      : {
          platform: "slack",
          capabilities: { server: false, threads: true, maxMedia: 10, lookUp: false },
          signIn: {
            _tag: "Redirect",
            start: ({ state, redirectUri, client }) =>
              Effect.sync(() => {
                opts?.seenOAuth?.push({
                  redirectUri,
                  clientId: client?.clientId ?? null,
                  clientSecret: null,
                });
                const url = new URL("https://slack.example.invalid/oauth/v2/authorize");
                url.search = new URLSearchParams({
                  client_id: client?.clientId ?? "peal-default-slack-client",
                  redirect_uri: redirectUri,
                  state,
                }).toString();
                return { url: url.href, kept: "pkce-partner-syn", server: null };
              }),
            complete: ({ redirectUri, client }) =>
              Effect.sync(() => {
                opts?.seenOAuth?.push({
                  redirectUri,
                  clientId: client?.clientId ?? null,
                  clientSecret:
                    client === undefined || client === null
                      ? null
                      : Redacted.value(client.clientSecret),
                });
                const count = opts?.slackAccounts ?? 1;
                return Array.from({ length: count }, (_, idx) => ({
                  platformAccountId: `T_PARTNER_${idx + 1}/C_${idx + 1}`,
                  handle: `#channel-${idx + 1}`,
                  displayName: `Partner Channel ${idx + 1}`,
                  avatarUrl: null,
                  secret: {
                    accessToken: `synthetic-token-${idx + 1}`,
                    refreshToken: null,
                    account: { id: `T_PARTNER_${idx + 1}/C_${idx + 1}`, server: null },
                  },
                  lifetime: { _tag: "Lasting" as const },
                  scopes: ["chat:write"],
                }));
              }),
          },
          publish: () =>
            Effect.succeed({ _tag: "Live", platformPostId: "fake-1", permalink: null }),
          resume: () => Effect.succeed({ _tag: "Unknown", reason: "noResponse" }),
        };

  const outside =
    mockSlack === undefined
      ? baseOutside
      : Layer.unwrap(
          Effect.gen(function* () {
            const existing = yield* PlatformAdapters;

            return Layer.succeed(PlatformAdapters, {
              of: (platform) => (platform === "slack" ? mockSlack : existing.of(platform)),
              platforms: existing.platforms,
            });
          }),
        ).pipe(Layer.provideMerge(baseOutside));

  const host = hostPeal(
    Domain.InMemory,
    MemoryStores,
    AuthLive(MemoryAuthDatabase, options),
    outside,
  );
  const base = servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, host.access, outside, ports([]))),
  );
  return opts?.selfService === undefined
    ? base
    : base.pipe(
        Layer.provide(
          ConfigProvider.layer(
            ConfigProvider.fromUnknown({
              PEAL_PARTNER_SELF_SERVICE: opts.selfService ? "true" : "false",
            }),
          ),
        ),
      );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers: Record<string, string> = {}) =>
  HttpClient.execute(HttpClientRequest.setHeaders(request, headers)).pipe(
    Effect.flatMap((response) =>
      Effect.map(response.text, (text) => ({
        status: response.status,
        body: text === "" ? undefined : (JSON.parse(text) as any),
      })),
    ),
  );

const asStaff = AccessStaffApi.pipe(
  Domain.protocolInProcess,
  Layer.build,
  Effect.flatMap((protocol) => Effect.provide(AccessStaffApi.client, protocol)),
  Effect.provide(actingAs(staff("staff-partner"))),
);

const issue = (
  headers: Record<string, string>,
  scopes: ReadonlyArray<string>,
  permissions: ReadonlyArray<string> = ["post:read"],
) =>
  call(
    HttpClientRequest.post("/api/partner/keys").pipe(
      HttpClientRequest.bodyJsonUnsafe({ name: "Backend", scopes, permissions }),
    ),
    headers,
  );

const bearer = (key: string, workspaceId?: string) => {
  const headers: Record<string, string> = {};
  headers["authorization"] = `Bearer ${key}`;
  if (workspaceId !== undefined) headers["peal-workspace"] = workspaceId;
  return headers;
};

const until = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("40 millis"), until: done, times: 200 }),
    Effect.tap((final) =>
      done(final)
        ? Effect.void
        : Effect.die(new Error(`condition never met: ${JSON.stringify(final)}`)),
    ),
  );

describe("partner accounts, served", () => {
  it.live(
    "when PEAL_PARTNER_SELF_SERVICE=false, staff open it; its key makes, lists and offboards customers, and acts only inside them",
    () =>
      Effect.gen(function* () {
        const home = `ws-${unique()}`;
        const owner = yield* openWorkspace(home, `owner-${unique()}`);
        const access = yield* AccessApi.Client;
        const headers = Headers.fromInput(browser(owner, home));

        const refused = yield* access
          .OpenPartner({ workspaceId: WorkspaceId.make(home), name: "Embedding Co" }, { headers })
          .pipe(Effect.flip);
        assert.strictEqual(refused._tag, "PartnerAccountsClosed");
        const selfService = yield* access.SelfService({}, { headers });
        assert.deepStrictEqual(selfService, { canOpen: false });
        const desk = yield* asStaff;
        yield* desk.GrantPartner(
          { workspaceId: WorkspaceId.make(home), name: "Embedding Co" },
          { consistency: "strong" },
        );
        const partnership = yield* access.Partnership.get(WorkspaceId.make(home), { headers });
        assert.strictEqual(partnership?._tag, "Open");

        const issued = yield* issue(browser(owner, home), [
          "workspaces:read",
          "workspaces:write",
          "workspaces:delete",
        ]);
        assert.strictEqual(issued.status, 201);
        const key: string = issued.body.key;
        assert.isTrue(key.startsWith("peal_partner_"));
        const reader: string = (yield* issue(browser(owner, home), ["workspaces:read"])).body.key;

        // Legacy `/api/partner/workspaces` alias still works cleanly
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
        assert.strictEqual(
          (yield* call(HttpClientRequest.get("/api/partner/workspaces"), browser(owner, home)))
            .status,
          401,
        );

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
      }).pipe(Effect.provide(served({ selfService: false }))),
  );

  it.live(
    "defaults to self-service activation and serves SDK-typed /api/v1/partner/workspaces CRUD with idempotency",
    () =>
      Effect.gen(function* () {
        const home = `ws-${unique()}`;
        const owner = yield* openWorkspace(home, `owner-${unique()}`);
        const access = yield* AccessApi.Client;
        const headers = Headers.fromInput(browser(owner, home));

        const selfService = yield* access.SelfService({}, { headers });
        assert.deepStrictEqual(selfService, { canOpen: true });
        yield* access.OpenPartner(
          { workspaceId: WorkspaceId.make(home), name: "SelfServe Embed" },
          { headers, consistency: "strong" },
        );

        const issued = yield* issue(browser(owner, home), [
          "workspaces:read",
          "workspaces:write",
          "workspaces:delete",
        ]);
        const key: string = issued.body.key;
        const idemKey = `idem-${unique()}`;

        const created = yield* call(
          HttpClientRequest.post("/api/v1/partner/workspaces").pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "Tenant Alpha", externalId: "ext-alpha" }),
          ),
          { ...bearer(key), "idempotency-key": idemKey },
        );
        assert.strictEqual(created.status, 201, JSON.stringify(created.body));
        const customerId: string = created.body.id;

        // Replaying with the same Idempotency-Key returns the same workspace id
        const replayed = yield* call(
          HttpClientRequest.post("/api/v1/partner/workspaces").pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "Tenant Alpha", externalId: "ext-alpha" }),
          ),
          { ...bearer(key), "idempotency-key": idemKey },
        );
        assert.strictEqual(replayed.status, 201, JSON.stringify(replayed.body));
        assert.strictEqual(replayed.body.id, customerId);

        // Duplicate externalId returns 409 ExternalIdInUse with workspaceId
        const conflict = yield* call(
          HttpClientRequest.post("/api/v1/partner/workspaces").pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "Tenant Beta", externalId: "ext-alpha" }),
          ),
          bearer(key),
        );
        assert.strictEqual(conflict.status, 409, JSON.stringify(conflict.body));
        assert.strictEqual(conflict.body._tag, "ExternalIdInUse");
        assert.strictEqual(conflict.body.workspaceId, customerId);

        // Create a second workspace to test cursor pagination + bounded concurrent listing
        const createdTwo = yield* call(
          HttpClientRequest.post("/api/v1/partner/workspaces").pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "Tenant Gamma", externalId: "ext-gamma" }),
          ),
          bearer(key),
        );
        assert.strictEqual(createdTwo.status, 201, JSON.stringify(createdTwo.body));
        const customerTwoId: string = createdTwo.body.id;

        const page1 = yield* call(
          HttpClientRequest.get("/api/v1/partner/workspaces?limit=1"),
          bearer(key),
        );
        assert.strictEqual(page1.status, 200, JSON.stringify(page1.body));
        assert.strictEqual(page1.body.items.length, 1);
        assert.isString(page1.body.nextCursor);

        const page2 = yield* call(
          HttpClientRequest.get(
            `/api/v1/partner/workspaces?limit=1&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
          ),
          bearer(key),
        );
        assert.strictEqual(page2.status, 200, JSON.stringify(page2.body));
        assert.strictEqual(page2.body.items.length, 1);
        assert.isNull(page2.body.nextCursor);
        const byId = (a: string, b: string) => {
          if (a < b) return -1;
          if (a > b) return 1;
          return 0;
        };
        assert.deepStrictEqual(
          [page1.body.items[0].id, page2.body.items[0].id].toSorted(byId),
          [customerId, customerTwoId].toSorted(byId),
        );

        const badCursor = yield* call(
          HttpClientRequest.get("/api/v1/partner/workspaces?cursor=!!!not-base64!!!"),
          bearer(key),
        );
        assert.strictEqual(badCursor.status, 400);
        assert.strictEqual(badCursor.body._tag, "InvalidCursor");

        const missing = yield* call(
          HttpClientRequest.delete("/api/v1/partner/workspaces/ws-missing-999"),
          bearer(key),
        );
        assert.strictEqual(missing.status, 404);
        assert.strictEqual(missing.body._tag, "CustomerWorkspaceNotFound");

        const removed = yield* call(
          HttpClientRequest.delete(`/api/v1/partner/workspaces/${customerId}`),
          bearer(key),
        );
        assert.strictEqual(removed.status, 202);
        assert.deepStrictEqual(removed.body, { id: customerId, offboarding: true });
        assert.strictEqual(
          (yield* call(
            HttpClientRequest.delete(`/api/v1/partner/workspaces/${customerTwoId}`),
            bearer(key),
          )).status,
          202,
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

        yield* access.OpenPartner(
          { workspaceId: WorkspaceId.make(home), name: "Demoted Co" },
          { headers: ownerHeaders, consistency: "strong" },
        );

        const issued = yield* issue(browser(admin, home), [
          "workspaces:read",
          "workspaces:write",
          "workspaces:delete",
        ]);
        assert.strictEqual(issued.status, 201);
        const key: string = issued.body.key;

        const created = yield* call(
          HttpClientRequest.post("/api/v1/partner/workspaces").pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "Customer Before Demotion" }),
          ),
          bearer(key),
        );
        assert.strictEqual(created.status, 201);
        const customerId: string = created.body.id;

        yield* access.ChangeRole(
          { workspaceId: WorkspaceId.make(home), userId: admin.userId, role: "viewer" },
          { headers: ownerHeaders, consistency: "strong" },
        );

        assert.strictEqual(
          (yield* call(HttpClientRequest.get("/api/v1/partner/workspaces"), bearer(key))).status,
          403,
        );
        assert.strictEqual(
          (yield* call(
            HttpClientRequest.post("/api/v1/partner/workspaces").pipe(
              HttpClientRequest.bodyJsonUnsafe({ name: "Customer After Demotion" }),
            ),
            bearer(key),
          )).status,
          403,
        );
        assert.strictEqual(
          (yield* call(
            HttpClientRequest.delete(`/api/v1/partner/workspaces/${customerId}`),
            bearer(key),
          )).status,
          403,
        );
      }).pipe(Effect.provide(served())),
  );

  it.live(
    "customer workspaces inherit partner home BYO OAuth apps automatically and support per-customer overrides",
    () => {
      const seenOAuth: Array<{
        readonly redirectUri: string;
        readonly clientId: string | null;
        readonly clientSecret: string | null;
      }> = [];
      return Effect.gen(function* () {
        const home = `ws-${unique()}`;
        const owner = yield* openWorkspace(home, `owner-${unique()}`);
        const access = yield* AccessApi.Client;
        const ownerHeaders = Headers.fromInput(browser(owner, home));

        yield* access.OpenPartner(
          { workspaceId: WorkspaceId.make(home), name: "Acme Embed" },
          { headers: ownerHeaders, consistency: "strong" },
        );
        yield* access.UpdatePartner(
          {
            workspaceId: WorkspaceId.make(home),
            logoUrl: "https://cdn.example.com/acme-embed.svg",
            accentColor: "#1d4ed8",
            connectOrigin: "https://connect.acme.example",
            returnOrigins: ["https://app.example.com"],
          },
          { headers: ownerHeaders, consistency: "strong" },
        );

        // On-demand TLS verification endpoint admits registered custom connect domain and refuses unknown ones
        const verified = yield* call(
          HttpClientRequest.get("/api/connect-domains/verify?domain=connect.acme.example"),
        );
        assert.strictEqual(verified.status, 200, JSON.stringify(verified.body));
        assert.deepStrictEqual(verified.body, { allowed: true, domain: "connect.acme.example" });
        const unverified = yield* call(
          HttpClientRequest.get("/api/connect-domains/verify?domain=evil.other.example"),
        );
        assert.strictEqual(unverified.status, 404);

        // Register a partner-wide BYO Slack app once on the home workspace
        const homeApiKey = yield* secretOf(owner, WorkspaceId.make(home), [
          "social-accounts:read",
          "social-accounts:connect",
        ]);
        const partnerApp = yield* call(
          HttpClientRequest.post("/api/v1/oauth-apps").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              platform: "slack",
              name: "Acme Partner Slack",
              clientId: "partner-slack-client-id",
              clientSecret: "partner-slack-secret-123",
            }),
          ),
          bearer(homeApiKey, home),
        );
        assert.strictEqual(partnerApp.status, 200, JSON.stringify(partnerApp.body));

        const key: string = (yield* issue(
          browser(owner, home),
          ["workspaces:read", "workspaces:write"],
          ["social-accounts:read", "social-accounts:connect"],
        )).body.key;
        const customerId: string = (yield* call(
          HttpClientRequest.post("/api/v1/partner/workspaces").pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "Bakery Customer", externalId: "cust-b1" }),
          ),
          bearer(key),
        )).body.id;

        // 1. Customer starts OAuth without passing oauthAppId -> automatically inherits partner app!
        const started = yield* call(
          HttpClientRequest.post("/api/v1/connect/slack").pipe(
            HttpClientRequest.bodyJsonUnsafe({}),
          ),
          bearer(key, customerId),
        );
        assert.strictEqual(started.status, 200, JSON.stringify(started.body));
        const authUrl = new URL(started.body.url);
        assert.strictEqual(authUrl.searchParams.get("client_id"), "partner-slack-client-id");

        const completed = yield* call(
          HttpClientRequest.post("/api/v1/connect/slack/callback").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              state: authUrl.searchParams.get("state"),
              code: "syn-code-1",
            }),
          ),
          bearer(key, customerId),
        );
        assert.strictEqual(completed.status, 200, JSON.stringify(completed.body));
        assert.strictEqual(completed.body.status, "connected");
        assert.strictEqual(seenOAuth.at(-1)?.clientId, "partner-slack-client-id");
        assert.strictEqual(seenOAuth.at(-1)?.clientSecret, "partner-slack-secret-123");

        // 2. Per-customer BYO OAuth app overrides the partner default
        const overrideApp = yield* call(
          HttpClientRequest.post("/api/v1/oauth-apps").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              platform: "slack",
              name: "Bakery Own Slack",
              clientId: "bakery-override-client-id",
              clientSecret: "bakery-override-secret",
            }),
          ),
          bearer(key, customerId),
        );
        assert.strictEqual(overrideApp.status, 200);
        const startedOverride = yield* call(
          HttpClientRequest.post("/api/v1/connect/slack").pipe(
            HttpClientRequest.bodyJsonUnsafe({}),
          ),
          bearer(key, customerId),
        );
        assert.strictEqual(startedOverride.status, 200);
        assert.strictEqual(
          new URL(startedOverride.body.url).searchParams.get("client_id"),
          "bakery-override-client-id",
        );

        // 3. Hosted connect link also exposes partner branding and honors returnOrigins
        const link = yield* call(
          HttpClientRequest.post("/api/v1/connect-links").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              platforms: ["bluesky", "linkedin"],
              hours: 2,
              returnUrl: "https://app.example.com/channels/connected",
            }),
          ),
          bearer(key, customerId),
        );
        assert.strictEqual(link.status, 200, JSON.stringify(link.body));
        const linkUrl = new URL(link.body.url);
        assert.strictEqual(linkUrl.origin, "https://connect.acme.example");
        const token = linkUrl.hash.slice(1);
        const hosted = yield* call(HttpClientRequest.get("/api/connect-links/hosted"), {
          "x-connect-link-token": token,
        });
        assert.strictEqual(hosted.status, 200);
        assert.deepStrictEqual(hosted.body.partner, {
          name: "Acme Embed",
          logoUrl: "https://cdn.example.com/acme-embed.svg",
          accentColor: "#1D4ED8",
        });
        assert.strictEqual(hosted.body.returnUrl, "https://app.example.com/channels/connected");
      }).pipe(Effect.provide(served({ seenOAuth })));
    },
  );

  it.live(
    "fans out customer workspace webhook events to a single partner home endpoint with workspaceExternalId",
    () =>
      Effect.gen(function* () {
        const home = `ws-${unique()}`;
        const owner = yield* openWorkspace(home, `owner-${unique()}`);
        const access = yield* AccessApi.Client;
        const receivers = yield* FakeReceivers;
        const ownerHeaders = Headers.fromInput(browser(owner, home));

        yield* access.OpenPartner(
          { workspaceId: WorkspaceId.make(home), name: "Webhook Partner" },
          { headers: ownerHeaders, consistency: "strong" },
        );

        // Register ONE webhook endpoint on the partner home workspace
        const homeApiKey = yield* secretOf(owner, WorkspaceId.make(home), ["webhooks:manage"]);
        const endpoint = yield* call(
          HttpClientRequest.post("/api/v1/webhooks").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              url: `https://${fakeReceiverHost}/partner-hook`,
              eventTypes: ["social_account.connected"],
            }),
          ),
          bearer(homeApiKey, home),
        );
        assert.strictEqual(endpoint.status, 200, JSON.stringify(endpoint.body));

        const key: string = (yield* issue(
          browser(owner, home),
          ["workspaces:read", "workspaces:write"],
          ["social-accounts:read", "social-accounts:connect"],
        )).body.key;
        const customerId: string = (yield* call(
          HttpClientRequest.post("/api/v1/partner/workspaces").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Webhook Customer",
              externalId: "cust-wh-99",
            }),
          ),
          bearer(key),
        )).body.id;

        // Connect a Bluesky account inside the customer workspace -> triggers `account.connected`
        const connected = yield* call(
          HttpClientRequest.post("/api/v1/connect/bluesky/secret").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              identifier: "customer99.bsky.social",
              secret: "syn-app-pass",
            }),
          ),
          bearer(key, customerId),
        );
        assert.strictEqual(connected.status, 200, JSON.stringify(connected.body));

        const sent = yield* until(receivers.received, (items) =>
          items.some((item) => item.path === "/partner-hook"),
        );
        const delivered = sent.find((item) => item.path === "/partner-hook");
        assert.isDefined(delivered);
        assert.isDefined(delivered?.headers["webhook-signature"]);
        const payload = JSON.parse(delivered?.body ?? "{}") as {
          readonly type: string;
          readonly workspaceExternalId: string | null;
          readonly data: { readonly workspaceId: string };
        };
        assert.strictEqual(payload.type, "social_account.connected");
        assert.strictEqual(payload.data.workspaceId, customerId);
        assert.strictEqual(payload.workspaceExternalId, "cust-wh-99");
      }).pipe(Effect.provide(served())),
    30_000,
  );

  it.live(
    "brokers returnUrl OAuth callbacks in both headless (getSelection + accounts) and branded-picker modes, refusing unregistered origins",
    () =>
      Effect.gen(function* () {
        const home = `ws-${unique()}`;
        const owner = yield* openWorkspace(home, `owner-${unique()}`);
        const access = yield* AccessApi.Client;
        const ownerHeaders = Headers.fromInput(browser(owner, home));

        yield* access.OpenPartner(
          { workspaceId: WorkspaceId.make(home), name: "Broker Embed" },
          { headers: ownerHeaders, consistency: "strong" },
        );
        yield* access.UpdatePartner(
          {
            workspaceId: WorkspaceId.make(home),
            logoUrl: "https://cdn.example.com/broker.svg",
            accentColor: "#1d4ed8",
            returnOrigins: ["https://partner.example.com"],
          },
          { headers: ownerHeaders, consistency: "strong" },
        );

        const key: string = (yield* issue(
          browser(owner, home),
          ["workspaces:read", "workspaces:write"],
          ["social-accounts:read", "social-accounts:connect"],
        )).body.key;
        const customerId: string = (yield* call(
          HttpClientRequest.post("/api/v1/partner/workspaces").pipe(
            HttpClientRequest.bodyJsonUnsafe({ name: "Multi-Page Client" }),
          ),
          bearer(key),
        )).body.id;

        // Unregistered returnUrl origin is rejected with 400 InvalidRequest
        const evil = yield* call(
          HttpClientRequest.post("/api/v1/connect/slack").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              returnUrl: "https://evil.example.net/steal",
              headless: true,
            }),
          ),
          bearer(key, customerId),
        );
        assert.strictEqual(evil.status, 400);

        // 1. Headless mode with 2 channels: handoff redirects to returnUrl?status=choose&selection=...
        const headlessStart = yield* call(
          HttpClientRequest.post("/api/v1/connect/slack").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              returnUrl: "https://partner.example.com/connect/done?tab=channels",
              headless: true,
            }),
          ),
          bearer(key, customerId),
        );
        assert.strictEqual(headlessStart.status, 200, JSON.stringify(headlessStart.body));
        const headlessState = new URL(headlessStart.body.url).searchParams.get("state");
        assert.isNotNull(headlessState);

        const handoff = yield* call(
          HttpClientRequest.post("/api/connect/handoff").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              platform: "slack",
              state: headlessState,
              code: "syn-code-headless",
            }),
          ),
        );
        assert.strictEqual(handoff.status, 200, JSON.stringify(handoff.body));
        assert.strictEqual(handoff.body.status, "redirect");
        const redirected = new URL(handoff.body.url);
        assert.strictEqual(redirected.origin, "https://partner.example.com");
        assert.strictEqual(redirected.searchParams.get("tab"), "channels");
        assert.strictEqual(redirected.searchParams.get("status"), "choose");
        assert.strictEqual(redirected.searchParams.get("platform"), "slack");
        const selection = redirected.searchParams.get("selection");
        assert.isNotNull(selection);

        // Partner backend fetches selectable options via GET /api/v1/connect/:platform/selections/:selection
        const fetchedSelection = yield* call(
          HttpClientRequest.get(`/api/v1/connect/slack/selections/${selection}`),
          bearer(key, customerId),
        );
        assert.strictEqual(fetchedSelection.status, 200, JSON.stringify(fetchedSelection.body));
        assert.strictEqual(fetchedSelection.body.options.length, 2);

        // Partner backend submits the customer's chosen account
        const chosen = yield* call(
          HttpClientRequest.post("/api/v1/connect/slack/accounts").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              selection,
              picked: [fetchedSelection.body.options[0].platformAccountId],
            }),
          ),
          bearer(key, customerId),
        );
        assert.strictEqual(chosen.status, 200, JSON.stringify(chosen.body));
        assert.strictEqual(chosen.body.status, "connected");
        assert.strictEqual(chosen.body.socialAccountIds.length, 1);

        // 2. Non-headless brokered mode: handoff returns branded choose payload, then /handoff/accounts redirects
        const brandedStart = yield* call(
          HttpClientRequest.post("/api/v1/connect/slack").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              returnUrl: "https://partner.example.com/connect/done",
              headless: false,
            }),
          ),
          bearer(key, customerId),
        );
        assert.strictEqual(brandedStart.status, 200);
        const brandedState = new URL(brandedStart.body.url).searchParams.get("state");

        const brandedHandoff = yield* call(
          HttpClientRequest.post("/api/connect/handoff").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              platform: "slack",
              state: brandedState,
              code: "syn-code-branded",
            }),
          ),
        );
        assert.strictEqual(brandedHandoff.status, 200, JSON.stringify(brandedHandoff.body));
        assert.strictEqual(brandedHandoff.body.status, "choose");
        assert.strictEqual(brandedHandoff.body.partner.name, "Broker Embed");
        assert.strictEqual(brandedHandoff.body.options.length, 2);

        const finishedBranded = yield* call(
          HttpClientRequest.post("/api/connect/handoff/accounts").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              platform: "slack",
              selection: brandedHandoff.body.selection,
              picked: [brandedHandoff.body.options[1].platformAccountId],
            }),
          ),
        );
        assert.strictEqual(finishedBranded.status, 200, JSON.stringify(finishedBranded.body));
        assert.strictEqual(finishedBranded.body.status, "redirect");
        const finalUrl = new URL(finishedBranded.body.url);
        assert.strictEqual(finalUrl.searchParams.get("status"), "connected");
        assert.isTrue((finalUrl.searchParams.get("accountIds") ?? "").length > 0);
      }).pipe(Effect.provide(served({ slackAccounts: 2 }))),
  );
});
