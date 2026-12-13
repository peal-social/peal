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
import { FakeInbox, plantReview } from "../src/Inbox/FakeInbox.ts";
import { ReviewLocations } from "../src/Inbox/ReviewLocations.ts";
import { sweepReviews } from "../src/Inbox/Sweeps.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { claimOf } from "../src/SocialAccounts/Connect.ts";
import { TokenVault } from "../src/SocialAccounts/TokenVault.ts";
import { browser, keyOf, openWorkspace } from "./accounts.ts";
import { eventually, ports } from "./support.ts";

// End-to-end tests of `/api/v1/inbox/reviews` over a real HTTP server,
// Better Auth sessions & API keys, and FakeInbox. Synthetic data only.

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
    const socialAccountId = SocialAccountId.make(`sa-${name}`);
    const savedGeneration = yield* vault.save(
      socialAccountId,
      platform,
      {
        accessToken: `synthetic-token-${name}`,
        refreshToken: null,
        account: { id: `platform-account-${name}`, server: null },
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
          claim: yield* claimOf(workspaceId, platform, `platform-account-${name}`),
          platformAccountId: `platform-account-${name}`,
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

const ws = WorkspaceId.make("ws-public-reviews");
const otherWs = WorkspaceId.make("ws-public-reviews-other");

describe("the public reviews API (/api/v1/inbox/reviews)", () => {
  it.live(
    "lists GBP reviews and Facebook recommendations with filters, enforces in-person reply/delete, and supports archive & reopen",
    () =>
      Effect.gen(function* () {
        const ownerSession = yield* openWorkspace(ws);
        const ownerHeaders = browser(ownerSession, ws);
        const apiKey = yield* keyOf(ownerSession, ws, ["inbox:read", "inbox:reply"]);
        const otherOwner = yield* openWorkspace(otherWs);
        const otherKey = yield* keyOf(otherOwner, otherWs, ["inbox:read", "inbox:reply"]);

        const gbpAccount = yield* connectAccount(ws, "googleBusiness", "rev-gbp", ownerHeaders);
        const fbAccount = yield* connectAccount(ws, "facebook", "rev-fb", ownerHeaders);

        // Wait for SocialAccounts Announcements to follow both accounts in ReviewLocations.
        const locations = yield* ReviewLocations;
        const now = yield* DateTime.now;
        yield* eventually(
          locations.due(DateTime.addDuration(now, Duration.seconds(10)), 50),
          (rows) =>
            rows.some((r) => r.socialAccountId === gbpAccount) &&
            rows.some((r) => r.socialAccountId === fbAccount),
        );

        const fake = yield* FakeInbox;
        yield* fake.change(
          plantReview({
            platformReviewId: "gbp-5-star",
            reviewer: "Elena Park",
            stars: 5,
            recommendationType: null,
            text: "Outstanding experience",
            photos: 2,
            updatedAt: DateTime.subtractDuration(now, Duration.minutes(5)),
            locationReply: "Thanks Elena!",
          }),
        );
        yield* fake.change(
          plantReview({
            platformReviewId: "gbp-2-star",
            reviewer: "Owen Cruz",
            stars: 2,
            recommendationType: null,
            text: "Could be faster",
            photos: 0,
            updatedAt: DateTime.subtractDuration(now, Duration.minutes(15)),
            locationReply: null,
          }),
        );
        yield* fake.change(
          plantReview({
            platformReviewId: "fb-rec-pos",
            reviewer: "Nadia Benali",
            stars: null,
            recommendationType: "positive",
            text: "Love this team!",
            photos: 0,
            updatedAt: DateTime.subtractDuration(now, Duration.minutes(2)),
            locationReply: null,
          }),
        );

        // Run review sweep; both accounts read from FakeInbox.
        yield* sweepReviews(DateTime.addDuration(now, Duration.seconds(10)));

        // List all reviews via API key.
        const all = yield* call(HttpClientRequest.get("/api/v1/inbox/reviews"), apiKey);
        assert.strictEqual(all.status, 200);
        assert.isAtLeast(all.body.items.length, 3);

        // Filter by platform=facebook and verify recommendation has rating: null + recommendationType: "positive".
        const fbOnly = yield* call(
          HttpClientRequest.get(
            `/api/v1/inbox/reviews?platform=facebook&socialAccountId=${fbAccount}`,
          ),
          apiKey,
        );
        assert.strictEqual(fbOnly.status, 200);
        const fbRec = fbOnly.body.items.find((r: any) => r.platformReviewId === "fb-rec-pos");
        assert.isDefined(fbRec);
        assert.strictEqual(fbRec.platform, "facebook");
        assert.isNull(fbRec.rating);
        assert.strictEqual(fbRec.recommendationType, "positive");
        assert.strictEqual(fbRec.hasReply, false);
        assert.strictEqual(fbRec.status, "active");

        // Filter by minRating=4 on GBP excludes 2-star reviews and null-rating recommendations.
        const highRated = yield* call(
          HttpClientRequest.get(
            `/api/v1/inbox/reviews?platform=googleBusiness&minRating=4&hasReply=true`,
          ),
          apiKey,
        );
        assert.strictEqual(highRated.status, 200);
        assert.strictEqual(highRated.body.items.length, 1);
        assert.strictEqual(highRated.body.items[0].platformReviewId, "gbp-5-star");
        assert.strictEqual(highRated.body.items[0].rating, 5);
        assert.strictEqual(highRated.body.items[0].photoCount, 2);

        const lowRated = yield* call(
          HttpClientRequest.get(
            `/api/v1/inbox/reviews?platform=googleBusiness&maxRating=3&hasReply=false`,
          ),
          apiKey,
        );
        assert.strictEqual(lowRated.status, 200);
        assert.strictEqual(lowRated.body.items.length, 1);
        const lowReview = lowRated.body.items[0];
        assert.strictEqual(lowReview.platformReviewId, "gbp-2-star");

        // Cursor pagination works cleanly.
        const page1 = yield* call(HttpClientRequest.get("/api/v1/inbox/reviews?limit=1"), apiKey);
        assert.strictEqual(page1.status, 200);
        assert.strictEqual(page1.body.items.length, 1);
        assert.isString(page1.body.nextCursor);
        const page2 = yield* call(
          HttpClientRequest.get(
            `/api/v1/inbox/reviews?limit=1&cursor=${encodeURIComponent(page1.body.nextCursor)}`,
          ),
          apiKey,
        );
        assert.strictEqual(page2.status, 200);
        assert.strictEqual(page2.body.items.length, 1);
        assert.notStrictEqual(page2.body.items[0].id, page1.body.items[0].id);

        // GET single review + cross-workspace isolation (404).
        const single = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/reviews/${lowReview.id}`),
          apiKey,
        );
        assert.strictEqual(single.status, 200);
        assert.strictEqual(single.body.id, lowReview.id);

        const crossWs = yield* call(
          HttpClientRequest.get(`/api/v1/inbox/reviews/${lowReview.id}`),
          otherKey,
        );
        assert.strictEqual(crossWs.status, 404);
        assert.strictEqual(crossWs.body.code, "review_not_found");

        // POST reply with API key is refused with 403 personRequired.
        const keyReply = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/reviews/${lowReview.id}/reply`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ text: "Automated reply blocked" }),
          ),
          apiKey,
        );
        assert.strictEqual(keyReply.status, 403);
        assert.strictEqual(keyReply.body.code, "forbidden");
        assert.strictEqual(keyReply.body.reason, "personRequired");

        // POST reply in person succeeds and settles to sent.
        const replyRes = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/reviews/${lowReview.id}/reply`).pipe(
            HttpClientRequest.bodyJsonUnsafe({ text: "Thank you for the feedback, Owen!" }),
          ),
          { ...ownerHeaders, "idempotency-key": "rev-reply-1" },
        );
        assert.strictEqual(replyRes.status, 200);
        assert.strictEqual(replyRes.body.reviewId, lowReview.id);
        assert.isString(replyRes.body.replyId);

        const afterReply = yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/reviews/${lowReview.id}`), apiKey),
          (res) =>
            res.status === 200 &&
            res.body.hasReply === true &&
            res.body.replies.some(
              (r: any) => r.id === replyRes.body.replyId && r.status === "sent",
            ),
        );
        assert.strictEqual(afterReply.body.hasReply, true);

        // DELETE reply in person withdraws the reply.
        const deleteRes = yield* call(
          HttpClientRequest.delete(`/api/v1/inbox/reviews/${lowReview.id}/reply`),
          { ...ownerHeaders, "idempotency-key": "rev-withdraw-1" },
        );
        assert.strictEqual(deleteRes.status, 200);
        yield* eventually(
          call(HttpClientRequest.get(`/api/v1/inbox/reviews/${lowReview.id}`), apiKey),
          (res) => res.status === 200 && res.body.withdrawal?.status === "done",
        );

        // Archive & reopen review via API key.
        const archived = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/reviews/${lowReview.id}/archive`),
          { ...apiKey, "idempotency-key": "rev-archive-1" },
        );
        assert.strictEqual(archived.status, 200);
        assert.strictEqual(archived.body.status, "archived");
        assert.strictEqual(archived.body.waiting, false);

        const archivedList = yield* eventually(
          call(HttpClientRequest.get("/api/v1/inbox/reviews?status=archived"), apiKey),
          (res) => res.status === 200 && res.body.items.some((r: any) => r.id === lowReview.id),
        );
        assert.isTrue(archivedList.body.items.some((r: any) => r.id === lowReview.id));

        const reopened = yield* call(
          HttpClientRequest.post(`/api/v1/inbox/reviews/${lowReview.id}/reopen`),
          { ...apiKey, "idempotency-key": "rev-reopen-1" },
        );
        assert.strictEqual(reopened.status, 200);
        assert.strictEqual(reopened.body.status, "active");
      }).pipe(Effect.provide(served())),
    60_000,
  );
});
