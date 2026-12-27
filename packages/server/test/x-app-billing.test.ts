import { describe, expect, it } from "@effect/vitest";
import { PealApi } from "@peal/domain";
import { WorkspaceId } from "@peal/shared/Ids";
import type { PlanTier } from "@peal/shared/Pricing";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { OperationalStore } from "../src/db/OperationalStore.ts";
import { syncWorkspaceMetricsOnce } from "../src/workers/MetricsSyncWorker.ts";
import { runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import {
  jsonReply,
  makeConnectionHarness,
  scheduleDueXPost,
  seedConnectionWorkspace,
  seedXAccount,
  selectOwnXApp,
} from "./connection-harness.ts";

const PEAL_X_CLIENT = "x_peal_client";
const OWN_X_CLIENT = "x_customer_client";

const xConfig = {
  xClientId: Option.some(PEAL_X_CLIENT),
  xClientSecret: Option.some(Redacted.make("x_peal_secret_1234")),
};

describe("own X app credentials", () => {
  it.live("refuse the client ID of Peal's own X app", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const workspaceId = WorkspaceId.make("ws_xapp_refused");
        const { req, runtime, sharedLayer } = yield* makeConnectionHarness({ config: xConfig });

        yield* Effect.gen(function* () {
          const { ownerHeaders } = yield* seedConnectionWorkspace({
            prefix: "xapprefused",
            workspaceId,
          });
          yield* runtime.control.drain;

          const response = yield* req(`/api/oauth/${workspaceId}/social/x/byo-app`, {
            body: JSON.stringify({
              clientId: ` ${PEAL_X_CLIENT} `,
              clientSecret: "made_up_secret_1234",
            }),
            headers: ownerHeaders,
            method: "PUT",
          });

          expect(response.status).toBe(400);
          const store = yield* OperationalStore;
          const saved = yield* store.getByoXApp(workspaceId);
          expect(saved).toBeNull();
          const billing = yield* store.getWorkspaceBilling(workspaceId);
          expect(billing?.byoXAppConfigured).toBe(false);
        }).pipe(Effect.provide(sharedLayer));
      }),
    ),
  );
});

/** Publishes one post as a Free workspace in own-app mode, and reports what reached X. */
const publishInOwnAppMode = (input: {
  readonly issuedBy: string | null;
  readonly name: string;
  readonly savedClientId: string;
}) =>
  Effect.scoped(
    Effect.gen(function* () {
      const workspaceId = WorkspaceId.make(`ws_xapp_${input.name}`);
      let xPosts = 0;
      const { runtime, sharedLayer } = yield* makeConnectionHarness({
        config: xConfig,
        onOutbound: (request) => {
          if (request.url === "https://api.x.com/2/tweets") {
            xPosts += 1;

            return jsonReply({ data: { id: "tweet_1", text: "ok" } }, 201);
          }

          return jsonReply({});
        },
      });

      return yield* Effect.gen(function* () {
        const prefix = `xapp${input.name}`;
        yield* seedConnectionWorkspace({ prefix, workspaceId });
        const vault = yield* TokenVault;
        yield* vault.storeByoXAppCredentials({
          clientId: input.savedClientId,
          clientSecret: Redacted.make("saved_secret_1234"),
          workspaceId,
        });
        yield* selectOwnXApp(workspaceId, prefix);
        const socialAccountId = yield* seedXAccount({
          accountId: `soc_x_${input.name}`,
          oauthClientId: input.issuedBy,
          prefix,
          workspaceId,
        });
        const postId = yield* scheduleDueXPost({
          postId: `post_${input.name}`,
          prefix,
          socialAccountId,
          text: "Read https://example.com/launch",
          workspaceId,
        });
        yield* runtime.control.drain;
        yield* runPostDispatchOnce();
        yield* runtime.control.drain;

        const peal = yield* PealApi.Client;
        const posts = yield* peal.WorkspacePosts.get(workspaceId, {
          headers: Headers.fromInput({ authorization: `Bearer ${prefix}_owner` }),
        });

        return { status: posts?.posts[postId]?.status, xPosts };
      }).pipe(Effect.provide(sharedLayer));
    }),
  );

describe("own-app mode", () => {
  it.live("does not publish through Peal's app when its client ID was saved as the own app", () =>
    Effect.gen(function* () {
      const result = yield* publishInOwnAppMode({
        issuedBy: PEAL_X_CLIENT,
        name: "peal_as_own",
        savedClientId: PEAL_X_CLIENT,
      });

      expect(result).toEqual({ status: "failed", xPosts: 0 });
    }),
  );

  it.live("does not publish with a token whose X app is unknown", () =>
    Effect.gen(function* () {
      const result = yield* publishInOwnAppMode({
        issuedBy: null,
        name: "unknown_issuer",
        savedClientId: OWN_X_CLIENT,
      });

      expect(result).toEqual({ status: "failed", xPosts: 0 });
    }),
  );

  it.live("publishes with a token the customer's app issued", () =>
    Effect.gen(function* () {
      const result = yield* publishInOwnAppMode({
        issuedBy: OWN_X_CLIENT,
        name: "own_issuer",
        savedClientId: OWN_X_CLIENT,
      });

      expect(result).toEqual({ status: "published", xPosts: 1 });
    }),
  );
});

/** Runs one stats sweep for an account with X analytics on, and counts the reads X would bill. */
const countXReads = (input: {
  readonly billingEnabled?: boolean;
  readonly issuedBy: string | null;
  readonly name: string;
  readonly tier: PlanTier;
}) =>
  Effect.scoped(
    Effect.gen(function* () {
      const workspaceId = WorkspaceId.make(`ws_xreads_${input.name}`);
      let xReads = 0;
      const { runtime, sharedLayer } = yield* makeConnectionHarness({
        config: xConfig,
        onOutbound: (request) => {
          if (new URL(request.url).pathname.endsWith("/tweets")) {
            xReads += 1;
          }

          return jsonReply({ data: [] });
        },
      });

      return yield* Effect.gen(function* () {
        const prefix = `xreads${input.name}`;
        yield* seedConnectionWorkspace({ prefix, workspaceId });
        yield* seedXAccount({
          accountId: `soc_xreads_${input.name}`,
          oauthClientId: input.issuedBy,
          prefix,
          workspaceId,
          xAnalyticsOptIn: true,
        });
        yield* runtime.control.drain;
        const store = yield* OperationalStore;
        yield* store.upsertWorkspaceBilling({
          billingEnabled: input.billingEnabled ?? true,
          byoXAppConfigured: false,
          stripeCustomerId: null,
          stripeSubscriptionId: null,
          tier: input.tier,
          workspaceId,
        });

        yield* syncWorkspaceMetricsOnce({ workspaceId });

        return xReads;
      }).pipe(Effect.provide(sharedLayer));
    }),
  );

describe("X analytics", () => {
  it.live("does not read stats through Peal's app on a plan without X posts", () =>
    Effect.gen(function* () {
      const reads = yield* countXReads({ issuedBy: PEAL_X_CLIENT, name: "free", tier: "free" });
      expect(reads).toBe(0);
      const legacyReads = yield* countXReads({ issuedBy: null, name: "freelegacy", tier: "free" });
      expect(legacyReads).toBe(0);
    }),
  );

  it.live("reads stats through the customer's own app on every plan", () =>
    Effect.gen(function* () {
      const reads = yield* countXReads({ issuedBy: OWN_X_CLIENT, name: "ownapp", tier: "free" });
      expect(reads).toBe(1);
    }),
  );

  it.live("reads stats through Peal's app on paid plans and self-hosted servers", () =>
    Effect.gen(function* () {
      const paidReads = yield* countXReads({ issuedBy: PEAL_X_CLIENT, name: "pro", tier: "pro" });
      expect(paidReads).toBe(1);
      const selfHostedReads = yield* countXReads({
        billingEnabled: false,
        issuedBy: PEAL_X_CLIENT,
        name: "selfhosted",
        tier: "selfHosted",
      });
      expect(selfHostedReads).toBe(1);
    }),
  );
});
