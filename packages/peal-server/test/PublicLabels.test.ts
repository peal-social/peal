import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import { ConversationId } from "peal-domain-inbox/Conversation/Conversation.id";
import { ConversationStore } from "peal-domain-inbox/Conversation/ConversationStore";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import type { Platform } from "peal-domain-social-accounts/Platform";
import { Generation } from "peal-domain-social-accounts/Token/Generation";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { encodePublicConversationId } from "../src/Public/MessagesGroupLive.ts";
import { claimOf } from "../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { browser, keyOf, openWorkspace } from "./accounts.ts";
import { eventually, ports } from "./support.ts";

// End-to-end tests of Messenger Page labels (`/api/v1/inbox/labels` and
// `/api/v1/inbox/conversations/:conversationId/labels`) including `400
// platformNotSupported` enforcement on non-Facebook platforms. Synthetic data only.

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

const ws = WorkspaceId.make("ws-public-labels");

describe("the Messenger Page labels API (/api/v1/inbox/labels)", () => {
  it.live(
    "manages Facebook Page labels and conversation labels, and returns 400 platformNotSupported on non-Facebook platforms",
    () =>
      Effect.gen(function* () {
        const ownerSession = yield* openWorkspace(ws);
        const ownerHeaders = browser(ownerSession, ws);
        const apiKey = yield* keyOf(ownerSession, ws, ["messages:read", "messages:send"]);

        const fbAccount = yield* connectAccount(ws, "facebook", "lbl-fb", ownerHeaders);
        const igAccount = yield* connectAccount(ws, "instagram", "lbl-ig", ownerHeaders);

        // 1. Non-Facebook account returns 400 PlatformNotSupported (`platformNotSupported`).
        const igList = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/labels?socialAccountId=${igAccount}`),
          apiKey,
        );
        assert.strictEqual(igList.status, 400, JSON.stringify(igList.body));
        assert.strictEqual(igList.body._tag, "PlatformNotSupported");
        assert.strictEqual(igList.body.code, "platform_not_supported");

        const igCreate = yield* call(
          HttpClientRequest.post("/api/v1/inbox/labels").pipe(
            HttpClientRequest.bodyJsonUnsafe({ socialAccountId: igAccount, name: "VIP" }),
          ),
          apiKey,
        );
        assert.strictEqual(igCreate.status, 400);
        assert.strictEqual(igCreate.body.code, "platform_not_supported");

        // 2. Facebook Page create & list labels
        const created = yield* call(
          HttpClientRequest.post("/api/v1/inbox/labels").pipe(
            HttpClientRequest.bodyJsonUnsafe({ socialAccountId: fbAccount, name: "VIP Buyer" }),
          ),
          apiKey,
        );
        assert.strictEqual(created.status, 200, JSON.stringify(created.body));
        assert.strictEqual(created.body.name, "VIP Buyer");
        const labelId = created.body.id as string;

        const listed = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/labels?socialAccountId=${fbAccount}`),
          apiKey,
        );
        assert.strictEqual(listed.status, 200);
        assert.deepStrictEqual(listed.body.items, [{ id: labelId, name: "VIP Buyer" }]);

        // 3. Seed one Facebook and one Instagram conversation directly into ConversationStore.
        const conversations = yield* ConversationStore;
        const now = yield* DateTime.now;
        const fbConvId = ConversationId.make(`${fbAccount}/fb-thread-1`);
        const igConvId = ConversationId.make(`${igAccount}/ig-thread-1`);
        yield* conversations.upsertOutbound({
          conversationId: fbConvId,
          workspaceId: ws,
          socialAccountId: fbAccount,
          platform: "facebook",
          platformConversationId: "fb-thread-1",
          participants: [{ platformId: "9007199254740993123", handle: "", displayName: "Nadia" }],
          at: now,
        });
        yield* conversations.upsertOutbound({
          conversationId: igConvId,
          workspaceId: ws,
          socialAccountId: igAccount,
          platform: "instagram",
          platformConversationId: "ig-thread-1",
          participants: [{ platformId: "ig-user-1", handle: "@sam", displayName: "Sam" }],
          at: now,
        });

        const fbPublicId = encodePublicConversationId(fbConvId);
        const igPublicId = encodePublicConversationId(igConvId);

        // Non-Facebook conversation returns 400 platformNotSupported.
        const igConvLabels = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/conversations/${igPublicId}/labels`),
          apiKey,
        );
        assert.strictEqual(igConvLabels.status, 400, JSON.stringify(igConvLabels.body));
        assert.strictEqual(igConvLabels.body.code, "platform_not_supported");

        // 4. Assign, list, remove label on Facebook conversation, then delete Page label.
        const assigned = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/conversations/${fbPublicId}/labels`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ labelId }),
          ),
          apiKey,
        );
        assert.strictEqual(assigned.status, 200, JSON.stringify(assigned.body));
        assert.deepStrictEqual(assigned.body, { conversationId: fbPublicId, labelId });

        const convLabels = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/conversations/${fbPublicId}/labels`),
          apiKey,
        );
        assert.strictEqual(convLabels.status, 200);
        assert.deepStrictEqual(convLabels.body.items, [{ id: labelId, name: "VIP Buyer" }]);

        const removed = yield* call(
          HttpClientRequest.delete(`/api/v1/inbox/conversations/${fbPublicId}/labels/${labelId}`),
          apiKey,
        );
        assert.strictEqual(removed.status, 204);

        const afterRemove = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/conversations/${fbPublicId}/labels`),
          apiKey,
        );
        assert.strictEqual(afterRemove.status, 200);
        assert.deepStrictEqual(afterRemove.body.items, []);

        const deleted = yield* call(
          HttpClientRequest.delete(`/api/v1/inbox/labels/${labelId}?socialAccountId=${fbAccount}`),
          apiKey,
        );
        assert.strictEqual(deleted.status, 204);

        const afterDelete = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/labels?socialAccountId=${fbAccount}`),
          apiKey,
        );
        assert.strictEqual(afterDelete.status, 200);
        assert.deepStrictEqual(afterDelete.body.items, []);
      }).pipe(Effect.provide(served())),
    30_000,
  );
});
