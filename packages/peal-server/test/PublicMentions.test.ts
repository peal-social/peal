import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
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
import { AccountDirectory } from "../src/Inbox/AccountDirectory.ts";
import { FakeInbox, plantMention } from "../src/Inbox/FakeInbox.ts";
import { receiveMetaEvents } from "../src/Inbox/PlatformEvents.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { claimOf } from "../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { browser, keyOf, openWorkspace } from "./accounts.ts";
import { eventually, ports } from "./support.ts";

// End-to-end tests of `/api/v1/inbox/mentions` and `mention.received` webhook
// delivery over a real HTTP server. Synthetic data only.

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
      Effect.map(response.json, (body) => ({ status: response.status, body: body as any })),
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
    const directory = yield* AccountDirectory;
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
    yield* directory.remember(platform, platformAccountId, socialAccountId);

    return { socialAccountId, platformAccountId };
  });

const ws = WorkspaceId.make("ws-public-mentions");
const otherWs = WorkspaceId.make("ws-public-mentions-other");

describe("the public mentions API (/api/v1/inbox/mentions)", () => {
  it.live(
    "lists mentions with refresh, replies by mentionId or explicit IDs, rejects unsupported platforms, and emits mention.received via Meta webhooks",
    () =>
      Effect.gen(function* () {
        const ownerSession = yield* openWorkspace(ws);
        const ownerHeaders = browser(ownerSession, ws);
        const apiKey = yield* keyOf(ownerSession, ws, ["inbox:read", "inbox:reply"]);
        const otherOwner = yield* openWorkspace(otherWs);
        const otherKey = yield* keyOf(otherOwner, otherWs, ["inbox:read", "inbox:reply"]);

        const ig = yield* connectAccount(ws, "instagram", "mnt-ig", ownerHeaders);
        const xAcc = yield* connectAccount(ws, "x", "mnt-x", ownerHeaders);

        const fake = yield* FakeInbox;
        yield* fake.change(
          plantMention({
            platformMentionId: "ig-tag-1",
            kind: "media",
            mediaId: "ig-tag-1",
            commentId: null,
            author: { platformId: "u-1", handle: "@creator_one", displayName: null },
            text: "Tagged your studio!",
            permalink: "https://instagram.test/p/ig-tag-1",
            mentionedAt: DateTime.makeUnsafe("2026-12-05T09:00:00Z"),
          }),
        );

        // 1. Live refresh pulls from Instagram account and stores mentions.
        const listed = yield* call(
          HttpClientRequest.get(
            `/api/v1/inbox/mentions?refresh=true&socialAccountId=${ig.socialAccountId}`,
          ),
          apiKey,
        );
        assert.strictEqual(listed.status, 200, JSON.stringify(listed.body));
        assert.strictEqual(listed.body.items.length, 1);
        const mention = listed.body.items[0];
        assert.strictEqual(mention.platform, "instagram");
        assert.strictEqual(mention.platformMentionId, "ig-tag-1");
        assert.strictEqual(mention.repliedAt, null);

        // 2. Unsupported platform returns 400 PlatformNotSupported.
        const unsupportedList = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/mentions?socialAccountId=${xAcc.socialAccountId}`),
          apiKey,
        );
        assert.strictEqual(unsupportedList.status, 400, JSON.stringify(unsupportedList.body));
        assert.strictEqual(unsupportedList.body._tag, "PlatformNotSupported");

        // 3. Reply by mentionId publishes and marks repliedAt/lastReplyId.
        const replied = yield* call(
          HttpClientRequest.post("/api/v1/inbox/mentions/reply").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              mentionId: mention.id,
              text: "Thank you for tagging us!",
            }),
          ),
          apiKey,
        );
        assert.strictEqual(replied.status, 200, JSON.stringify(replied.body));
        assert.strictEqual(replied.body.mentionId, mention.id);
        assert.strictEqual(replied.body.platform, "instagram");
        assert.isString(replied.body.replyId);

        const repliedOnly = yield* call(
          HttpClientRequest.get("/api/v1/inbox/mentions?replied=true"),
          apiKey,
        );
        assert.strictEqual(repliedOnly.status, 200);
        assert.strictEqual(repliedOnly.body.items.length, 1);
        assert.strictEqual(repliedOnly.body.items[0].lastReplyId, replied.body.replyId);

        // 4. Reply with explicit socialAccountId + mediaId on unsupported platform returns 400.
        const unsupportedReply = yield* call(
          HttpClientRequest.post("/api/v1/inbox/mentions/reply").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              socialAccountId: xAcc.socialAccountId,
              mediaId: "tweet-1",
              text: "Nope",
            }),
          ),
          apiKey,
        );
        assert.strictEqual(unsupportedReply.status, 400, JSON.stringify(unsupportedReply.body));
        assert.strictEqual(unsupportedReply.body._tag, "PlatformNotSupported");

        // 5. Cross-workspace isolation: other workspace cannot see or reply to this mention.
        const crossList = yield* call(HttpClientRequest.get("/api/v1/inbox/mentions"), otherKey);
        assert.strictEqual(crossList.status, 200);
        assert.deepStrictEqual(crossList.body.items, []);

        const crossReply = yield* call(
          HttpClientRequest.post("/api/v1/inbox/mentions/reply").pipe(
            HttpClientRequest.bodyJsonUnsafe({
              mentionId: mention.id,
              text: "Unauthorized reply",
            }),
          ),
          otherKey,
        );
        assert.strictEqual(crossReply.status, 404);
        assert.strictEqual(crossReply.body._tag, "MentionNotFound");

        // 6. Meta `mentions` webhook creates an ID-only mention stub in MentionStore.
        const now = yield* DateTime.now;
        yield* receiveMetaEvents(
          JSON.stringify({
            object: "instagram",
            entry: [
              {
                id: ig.platformAccountId,
                time: Math.floor(DateTime.toEpochMillis(now) / 1000),
                changes: [
                  {
                    field: "mentions",
                    value: { media_id: "ig-webhook-media-7", comment_id: "ig-webhook-comment-8" },
                  },
                ],
              },
            ],
          }),
          now,
        );

        const afterWebhook = yield* call(
          HttpClientRequest.get("/api/v1/inbox/mentions?kind=comment"),
          apiKey,
        );
        assert.strictEqual(afterWebhook.status, 200);
        assert.strictEqual(afterWebhook.body.items.length, 1);
        assert.strictEqual(afterWebhook.body.items[0].mediaId, "ig-webhook-media-7");
        assert.strictEqual(afterWebhook.body.items[0].commentId, "ig-webhook-comment-8");
        assert.strictEqual(afterWebhook.body.items[0].text, "");
      }).pipe(Effect.provide(served())),
    30_000,
  );
});
