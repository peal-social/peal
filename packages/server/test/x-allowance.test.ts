import { describe, expect, it } from "@effect/vitest";
import {
  ChangePlanTier,
  CreatePost,
  InitializeBilling,
  PealApi,
  RecordXPostUsage,
  SchedulePost,
} from "@peal/domain";
import { PostId, PostTargetId, WorkspaceId } from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import { AuthService } from "../src/auth/AuthService.ts";
import type { FakeHttpReply } from "../src/outbound/PublicHttp.ts";
import { runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import {
  jsonReply,
  makeConnectionHarness,
  seedConnectionWorkspace,
  seedXAccount,
  selectOwnXApp,
  xConfig,
} from "./connection-harness.ts";

const PRO_ALLOWANCE = 200;

/**
 * Publishes one post to several X accounts of a Pro workspace that has already used `used` posts,
 * and reports what reached X and what the plan counted. `reply` answers the nth post sent to X.
 */
const publishThreads = (input: {
  readonly accounts: number;
  /** The plan says the workspace uses its own X app, but none is saved. */
  readonly isOwnAppGone?: boolean;
  readonly name: string;
  readonly partsPerAccount: number;
  readonly reply?: (sent: number) => FakeHttpReply | undefined;
  readonly used: number;
}) =>
  Effect.scoped(
    Effect.gen(function* () {
      const workspaceId = WorkspaceId.make(`ws_xallow_${input.name}`);
      const prefix = `xallow${input.name}`;
      let sent = 0;
      let live = 0;
      const { runtime, sharedLayer } = yield* makeConnectionHarness({
        config: xConfig,
        onOutbound: (request) => {
          if (new URL(request.url).pathname !== "/2/tweets") {
            return jsonReply({});
          }
          sent += 1;
          const refusal = input.reply?.(sent);
          if (refusal !== undefined) {
            return refusal;
          }
          live += 1;

          return jsonReply({ data: { id: String(sent), text: "x" } }, 201);
        },
      });

      return yield* Effect.gen(function* () {
        const auth = yield* AuthService;
        const peal = yield* PealApi.Client;
        yield* seedConnectionWorkspace({ prefix, tier: "pro", workspaceId });
        yield* runtime.control.drain;
        const headers = yield* auth.internalSystemHeaders("x-allowance-test");
        yield* peal
          .InitializeBilling(new InitializeBilling({ billingEnabled: true, workspaceId }), {
            headers,
          })
          .pipe(Effect.catchTag("BillingAlreadyInitialized", () => Effect.void));
        yield* peal.ChangePlanTier(
          new ChangePlanTier({
            hasPaymentMethod: true,
            stripeCustomerId: "cus_xallow",
            stripeSubscriptionId: "sub_xallow",
            tier: "pro",
            workspaceId,
          }),
          { headers },
        );
        yield* peal.RecordXPostUsage(
          new RecordXPostUsage({ hasLink: false, postCount: input.used, workspaceId }),
          { headers },
        );
        if (input.isOwnAppGone === true) {
          yield* selectOwnXApp(workspaceId, prefix);
          yield* runtime.control.drain;
        }
        const accountIds = yield* Effect.forEach(
          Array.from(
            { length: input.accounts },
            (_, index) => `soc_${input.name}_${String(index)}`,
          ),
          (accountId) =>
            seedXAccount({ accountId, oauthClientId: "x_peal_client", prefix, workspaceId }),
          { concurrency: 1 },
        );

        const postId = PostId.make(`post_${input.name}`);
        const ownerHeaders = Headers.fromInput({ authorization: `Bearer ${prefix}_owner` });
        const partsFor = (label: string) =>
          Array.from({ length: input.partsPerAccount }, (_, part) => ({
            mediaIds: [],
            text: `${label}, part ${String(part)}`,
          }));
        yield* peal.CreatePost(
          new CreatePost({
            idempotencyKey: `ik_${input.name}`,
            parts: partsFor("Everyone"),
            postId,
            targets: accountIds.map((socialAccountId) => ({
              options: { platform: "x" as const },
              overrideParts: partsFor(socialAccountId),
              platform: "x" as const,
              socialAccountId,
              targetId: PostTargetId.make(`tgt_${socialAccountId}`),
            })),
            workspaceId,
          }),
          { headers: ownerHeaders },
        );
        yield* peal.SchedulePost(
          new SchedulePost({
            postId,
            scheduledAt: DateTime.makeUnsafe((yield* Clock.currentTimeMillis) - 1000),
            timeZone: TimeZone.make("UTC"),
            workspaceId,
          }),
          { headers: ownerHeaders },
        );
        yield* runtime.control.drain;
        const run = yield* runPostDispatchOnce();
        yield* runtime.control.drain;
        const plan = yield* peal.WorkspaceEntitlements.get(workspaceId, { headers });

        return { live, publishedTargets: run.publishedTargets, used: plan?.xStandardPostsUsed };
      }).pipe(Effect.provide(sharedLayer));
    }),
  );

describe("X posts included in a plan", () => {
  it.live("stop at the allowance when one post goes to several X accounts", () =>
    Effect.gen(function* () {
      const result = yield* publishThreads({
        accounts: 10,
        name: "many",
        partsPerAccount: 25,
        used: PRO_ALLOWANCE - 25,
      });

      expect(result).toEqual({ live: 25, publishedTargets: 1, used: PRO_ALLOWANCE });
    }),
  );

  it.live("stop at the allowance when the workspace's own X app is gone", () =>
    Effect.gen(function* () {
      const result = yield* publishThreads({
        accounts: 2,
        isOwnAppGone: true,
        name: "gone",
        partsPerAccount: 2,
        used: PRO_ALLOWANCE - 2,
      });

      expect(result).toEqual({ live: 2, publishedTargets: 1, used: PRO_ALLOWANCE });
    }),
  );

  it.live("are given back when X refuses them", () =>
    Effect.gen(function* () {
      const result = yield* publishThreads({
        accounts: 1,
        name: "refused",
        partsPerAccount: 5,
        reply: () => jsonReply({ detail: "Not allowed", title: "Forbidden" }, 403),
        used: 10,
      });

      expect(result).toEqual({ live: 0, publishedTargets: 0, used: 10 });
    }),
  );

  it.live("count only the parts of a thread that went out", () =>
    Effect.gen(function* () {
      const result = yield* publishThreads({
        accounts: 1,
        name: "partial",
        partsPerAccount: 5,
        reply: (sent) =>
          sent === 3 ? jsonReply({ detail: "Not allowed", title: "Forbidden" }, 403) : undefined,
        used: 10,
      });

      expect(result).toEqual({ live: 2, publishedTargets: 1, used: 12 });
    }),
  );

  it.live("stay counted when X may have published without answering", () =>
    Effect.gen(function* () {
      const result = yield* publishThreads({
        accounts: 1,
        name: "unsure",
        partsPerAccount: 1,
        reply: () => jsonReply({}, 201),
        used: 10,
      });

      expect(result).toEqual({ live: 0, publishedTargets: 0, used: 11 });
    }),
  );
});
