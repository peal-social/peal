import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { MemberApi as BillingApi } from "peal-domain-billing/MemberApi.api";
import { CalendarMonth, periodId } from "peal-domain-billing/Period/Period.id";
import { MemberApi as PublishingApi } from "peal-domain-publishing/MemberApi.api";
import { monthOf } from "peal-domain-publishing/Schedule/Schedule";
import { TimeZone } from "peal-domain-publishing/Schedule/TimeZone";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { MemberApi as SocialAccountsApi } from "peal-domain-social-accounts/MemberApi.api";
import { FakePlatform } from "../src/SocialAccounts/FakePlatform.ts";
import { connect, opened, registerOneFlowTests, served, waitFor } from "./flow-support.ts";

registerOneFlowTests("memory");

describe("what the models ask of each other", () => {
  it.live(
    "billing finds a place for the free tier's two social accounts and refuses a third; X needs a paying plan",
    () =>
      Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("places");
        assert.isTrue((yield* connect(workspaceId, headers, "places-1")).admitted);
        assert.isTrue((yield* connect(workspaceId, headers, "places-2")).admitted);
        assert.isFalse((yield* connect(workspaceId, headers, "places-3")).admitted);
        const { workspaceId: other, headers: otherHeaders } = yield* opened("x-free");
        assert.isFalse((yield* connect(other, otherHeaders, "x-free-1", "x")).admitted);
      }).pipe(Effect.provide(served("memory"))),
    60_000,
  );

  it.live(
    "a server that does not bill connects any number of social accounts and counts no post",
    () =>
      Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("unbilled");
        for (const n of [1, 2, 3])
          assert.isTrue((yield* connect(workspaceId, headers, `unbilled-${n}`)).admitted);
        const { socialAccountId } = yield* connect(workspaceId, headers, "unbilled-1");
        const publishing = yield* PublishingApi.Client;
        const at = yield* DateTime.now;
        const sent = yield* publishing.SendPost(
          {
            postId: PostId.make("post-unbilled"),
            workspaceId,
            content: { parts: [{ text: "Synthetic", media: [], delaySeconds: 0 }] },
            targets: [{ targetId: PostTargetId.make("target-unbilled"), socialAccountId }],
            when: { _tag: "Now", timeZone: TimeZone.make("UTC") },
            queueId: null,
            allowDuplicate: false,
          },
          { headers, consistency: "strong" },
        );
        assert.notStrictEqual(sent.reply.status, "Draft");
        const billing = yield* BillingApi.Client;
        const book = yield* billing.Usage.get(
          periodId(workspaceId, CalendarMonth.make(monthOf(at))),
          { headers },
        );
        assert.strictEqual(book?.meters.posts.used ?? 0, 0);
      }).pipe(Effect.provide(served("memory", false))),
    60_000,
  );

  it.live(
    "a social account disconnected before its post's time is refused by Peal before any platform is called",
    () =>
      Effect.gen(function* () {
        const { workspaceId, headers } = yield* opened("leaves");
        const { socialAccountId } = yield* connect(workspaceId, headers, "leaves-1");
        const publishing = yield* PublishingApi.Client;
        const postId = PostId.make("post-leaves");
        const now = yield* DateTime.now;
        yield* publishing.SendPost(
          {
            postId,
            workspaceId,
            content: { parts: [{ text: "Synthetic", media: [], delaySeconds: 0 }] },
            targets: [{ targetId: PostTargetId.make("target-leaves"), socialAccountId }],
            when: {
              _tag: "Instant",
              at: DateTime.add(now, { seconds: 2 }),
              timeZone: TimeZone.make("UTC"),
            },
            queueId: null,
            allowDuplicate: false,
          },
          { headers, consistency: "strong" },
        );
        const socialAccounts = yield* SocialAccountsApi.Client;
        yield* socialAccounts.DisconnectAccount(
          { accountId: socialAccountId },
          { headers, consistency: "strong" },
        );
        const finished = yield* waitFor(
          publishing.Details.get(postId, { headers }),
          (state) => state?._tag === "Created" && state.status._tag === "Finished",
        );
        const target = (
          finished as {
            readonly targets: ReadonlyArray<{
              readonly status: { readonly _tag: string; readonly reason?: string };
            }>;
          }
        ).targets[0];
        assert.deepInclude(target?.status, { _tag: "Failed", reason: "socialAccountDisconnected" });
        const fakePlatform = yield* FakePlatform;
        const calls = yield* fakePlatform.calls;
        assert.strictEqual(calls, 0);
      }).pipe(Effect.provide(served("memory"))),
    60_000,
  );
});
