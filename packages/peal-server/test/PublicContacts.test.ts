import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { servePeal } from "../src/Http.ts";
import { FakeInbox, plantConversation } from "../src/Inbox/FakeInbox.ts";
import { sweepMessages } from "../src/Inbox/Sweeps.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { claimOf } from "../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { browser, keyOf, openWorkspace } from "./accounts.ts";
import { eventually, ports } from "./support.ts";

// End-to-end tests of `/api/v1/contacts`, `/api/v1/custom-fields`, participant
// auto-linking, opt-out preservation, and `GET /api/v1/inbox/conversations?tags=...`.
// Synthetic data only.

const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, host.serving, ports([]))),
  );
};

const call = (request: HttpClientRequest.HttpClientRequest, headers?: Record<string, string>) =>
  (headers === undefined ? request : HttpClientRequest.setHeaders(request, headers)).pipe(
    HttpClient.execute,
    Effect.flatMap((response) =>
      response.status === 204
        ? Effect.succeed({ status: 204, body: null as any })
        : Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
    ),
  );

const connectAccount = (
  workspaceId: WorkspaceId,
  platform: Platform,
  name: string,
  ownerHeaders: Record<string, string>,
) =>
  Effect.gen(function* () {
    const accounts = yield* SocialAccountsInternalApi.Client;
    const vault = yield* TokenVault;
    const socialAccountId = SocialAccountId.make(`sa-${name}`);
    const platformAccountId = `platform-account-${name}`;
    const savedGeneration = yield* vault.save(
      socialAccountId,
      platform,
      {
        accessToken: `synthetic-token-${name}`,
        refreshToken: null,
        account: { id: platformAccountId, server: null },
        lifetime: { _tag: "Lasting" },
      },
      "signIn",
    );
    const generation = Generation.make(savedGeneration);
    yield* accounts
      .ConnectAccount(
        {
          accountId: socialAccountId,
          workspaceId,
          platform,
          login: null,
          claim: yield* claimOf(workspaceId, platform, platformAccountId),
          platformAccountId,
          handle: `@${name}`,
          displayName: `Synthetic ${name}`,
          avatarUrl: null,
          scopes: [],
          lifetime: { _tag: "Lasting" },
          generation,
        },
        { headers: ownerHeaders, consistency: "strong" },
      )
      .pipe(Effect.orDie);
    yield* eventually(
      accounts.Access.get(socialAccountId, { atLeast: [] }).pipe(Effect.orDie),
      (access) => access?._tag === "Connected",
    );

    return socialAccountId;
  });

const ws = WorkspaceId.make("ws-public-contacts");
const otherWs = WorkspaceId.make("ws-public-contacts-other");

describe("the public contacts CRM and custom fields API (/api/v1/contacts, /api/v1/custom-fields)", () => {
  it.live(
    "manages custom fields, contacts CRUD, bulk actions, autocomplete, auto-links conversation participants, and filters conversations by contact tags",
    () =>
      Effect.gen(function* () {
        const ownerSession = yield* openWorkspace(ws);
        const ownerHeaders = browser(ownerSession, ws);
        const apiKey = yield* keyOf(ownerSession, ws, [
          "inbox:read",
          "inbox:reply",
          "messages:read",
        ]);
        const otherOwner = yield* openWorkspace(otherWs);
        const otherKey = yield* keyOf(otherOwner, otherWs, ["inbox:read", "inbox:reply"]);

        // 1. Custom fields CRUD + duplicate slug 409
        const createdField = yield* call(
          HttpClientRequest.post("/api/v1/custom-fields").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Customer Tier",
              slug: "customer_tier",
              type: "select",
              options: ["standard", "vip"],
            }),
          ),
          apiKey,
        );
        assert.strictEqual(createdField.status, 200, JSON.stringify(createdField.body));
        assert.strictEqual(createdField.body.slug, "customer_tier");

        const dupField = yield* call(
          HttpClientRequest.post("/api/v1/custom-fields").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Duplicate",
              slug: "customer_tier",
              type: "text",
            }),
          ),
          apiKey,
        );
        assert.strictEqual(dupField.status, 409);
        assert.strictEqual(dupField.body._tag, "CustomFieldSlugExists");

        const updatedField = yield* call(
          HttpClientRequest.patch(`/api/v1/custom-fields/${createdField.body.id}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              name: "Account Tier",
              options: ["standard", "vip", "enterprise"],
            }),
          ),
          apiKey,
        );
        assert.strictEqual(updatedField.status, 200);
        assert.strictEqual(updatedField.body.name, "Account Tier");

        // 2. Auto-link conversation participant via sweepMessages
        const igAccount = yield* connectAccount(ws, "instagram", "crm-ig", ownerHeaders);
        const igOn = yield* call(
          HttpClientRequest.put(`/api/v1/social-accounts/${igAccount}/messages`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ enabled: true }),
          ),
          ownerHeaders,
        );
        assert.strictEqual(igOn.status, 200, JSON.stringify(igOn.body));
        const now = yield* DateTime.now;
        const fake = yield* FakeInbox;
        yield* fake.change(
          plantConversation({
            platformConversationId: "ig-thread-vip",
            participants: [
              { platformId: "ig-u-vip", handle: "@nadia_vip", displayName: "Nadia Benali" },
            ],
            request: false,
            revision: "rev-1",
            complete: true,
            messages: [
              {
                platformMessageId: "m-1",
                fromSocialAccount: false,
                senderId: "ig-u-vip",
                text: "Hello from Instagram!",
                sentAt: DateTime.subtractDuration(now, Duration.minutes(5)),
                files: 0,
              },
            ],
            deleted: [],
          }),
        );
        yield* fake.change(
          plantConversation({
            platformConversationId: "ig-thread-other",
            participants: [
              { platformId: "ig-u-other", handle: "@sam_other", displayName: "Sam Other" },
            ],
            request: false,
            revision: "rev-2",
            complete: true,
            messages: [
              {
                platformMessageId: "m-2",
                fromSocialAccount: false,
                senderId: "ig-u-other",
                text: "General inquiry",
                sentAt: DateTime.subtractDuration(now, Duration.minutes(4)),
                files: 0,
              },
            ],
            deleted: [],
          }),
        );

        yield* eventually(
          Effect.suspend(() =>
            sweepMessages(DateTime.addDuration(now, Duration.seconds(5))).pipe(
              Effect.andThen(call(HttpClientRequest.get("/api/v1/contacts?search=nadia"), apiKey)),
            ),
          ),
          (res) => res.status === 200 && res.body.items.length === 1,
        );

        const autoLinked = yield* call(
          HttpClientRequest.get("/api/v1/contacts?search=nadia"),
          apiKey,
        );
        assert.strictEqual(autoLinked.status, 200, JSON.stringify(autoLinked.body));
        assert.strictEqual(autoLinked.body.items.length, 1);
        const nadia = autoLinked.body.items[0];
        assert.strictEqual(nadia.isSubscribed, true);

        // 3. GET /{contactId}/channels
        const channels = yield* call(
          HttpClientRequest.get(`/api/v1/contacts/${nadia.id}/channels`),
          apiKey,
        );
        assert.strictEqual(channels.status, 200);
        assert.strictEqual(channels.body.items.length, 1);
        assert.strictEqual(channels.body.items[0].platformUserId, "ig-u-vip");

        // 4. Tag Nadia as VIP and opt her out, then verify custom field validation + set/delete
        const tagged = yield* call(
          HttpClientRequest.patch(`/api/v1/contacts/${nadia.id}`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ tags: ["VIP"], isSubscribed: false }),
          ),
          apiKey,
        );
        assert.strictEqual(tagged.status, 200);
        assert.deepStrictEqual(tagged.body.tags, ["vip"]);
        assert.strictEqual(tagged.body.isSubscribed, false);

        const badFieldVal = yield* call(
          HttpClientRequest.put(`/api/v1/contacts/${nadia.id}/fields/customer_tier`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ value: "invalid_option" }),
          ),
          apiKey,
        );
        assert.strictEqual(badFieldVal.status, 400);

        const setFieldVal = yield* call(
          HttpClientRequest.put(`/api/v1/contacts/${nadia.id}/fields/customer_tier`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ value: "enterprise" }),
          ),
          apiKey,
        );
        assert.strictEqual(setFieldVal.status, 200);
        assert.deepStrictEqual(setFieldVal.body.fields, { customer_tier: "enterprise" });

        // 5. Filter GET /api/v1/inbox/conversations?tags=vip (only Nadia's thread matches!)
        const vipConvs = yield* call(
          HttpClientRequest.get("/api/v1/inbox/conversations?tags=vip"),
          ownerHeaders,
        );
        assert.strictEqual(vipConvs.status, 200, JSON.stringify(vipConvs.body));
        assert.strictEqual(vipConvs.body.items.length, 1);
        assert.strictEqual(vipConvs.body.items[0].platformConversationId, "ig-thread-vip");

        // 6. Autocomplete + manual create + bulk + delete
        const createdManual = yield* call(
          HttpClientRequest.post("/api/v1/contacts").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              displayName: "Elena Park",
              email: "elena@example.test",
              tags: ["prospect"],
            }),
          ),
          apiKey,
        );
        assert.strictEqual(createdManual.status, 200);

        const auto = yield* call(
          HttpClientRequest.get("/api/v1/contacts/autocomplete?q=elena@"),
          apiKey,
        );
        assert.strictEqual(auto.status, 200);
        assert.strictEqual(auto.body.items.length, 1);
        assert.strictEqual(auto.body.items[0].id, createdManual.body.id);

        const bulkTagged = yield* call(
          HttpClientRequest.post("/api/v1/contacts/bulk").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              contactIds: [nadia.id, createdManual.body.id],
              action: "addTags",
              tags: ["q4_cohort"],
            }),
          ),
          apiKey,
        );
        assert.strictEqual(bulkTagged.status, 200);
        assert.strictEqual(bulkTagged.body.affected, 2);

        // Cross-workspace isolation
        const crossGet = yield* call(
          HttpClientRequest.get(`/api/v1/contacts/${nadia.id}`),
          otherKey,
        );
        assert.strictEqual(crossGet.status, 404);

        const deletedFieldVal = yield* call(
          HttpClientRequest.delete(`/api/v1/contacts/${nadia.id}/fields/customer_tier`),
          apiKey,
        );
        assert.strictEqual(deletedFieldVal.status, 200);
        assert.deepStrictEqual(deletedFieldVal.body.fields, {});

        const deletedContact = yield* call(
          HttpClientRequest.delete(`/api/v1/contacts/${createdManual.body.id}`),
          apiKey,
        );
        assert.strictEqual(deletedContact.status, 204);

        const deletedDef = yield* call(
          HttpClientRequest.delete(`/api/v1/custom-fields/${createdField.body.id}`),
          apiKey,
        );
        assert.strictEqual(deletedDef.status, 204);
      }).pipe(Effect.provide(served())),
    30_000,
  );
});
