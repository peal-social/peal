import { describe, expect, it } from "@effect/vitest";
import { CreatePost, PealApi, ProposeAdChange, ReconnectAlerts, SchedulePost } from "@peal/domain";
import {
  AdAccountId,
  AdChangeProposalId,
  PostId,
  PostTargetId,
  SocialAccountId,
  WorkspaceId,
} from "@peal/shared/Ids";
import { TimeZone } from "@peal/shared/TimeZone";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { TokenVault } from "../src/auth/TokenVault.ts";
import { Mailer } from "../src/mail/Mailer.ts";
import { freeDailyMailLimit } from "../src/mail/UserMail.ts";
import { runPostDispatchOnce } from "../src/workers/PostDispatchWorker.ts";
import { runTokenHealthOnce } from "../src/workers/TokenHealthWorker.ts";
import { makeConnectionHarness, seedConnectionWorkspace } from "./connection-harness.ts";

const MORE_THAN_ALLOWED = freeDailyMailLimit + 5;
const workspaceId = WorkspaceId.make("ws_mail_limits");
const headers = Headers.fromInput({ authorization: "Bearer mail_limits_owner" });
const indexes = Array.from({ length: MORE_THAN_ALLOWED }, (_, index) => String(index));

/** A Free workspace with no connected account, as anyone gets by signing up. */
const freeWorkspace = Effect.gen(function* () {
  const harness = yield* makeConnectionHarness({});
  yield* seedConnectionWorkspace({ prefix: "mail_limits", tier: "free", workspaceId }).pipe(
    Effect.provide(harness.sharedLayer),
  );

  return harness;
});

/** Schedules a post whose accounts don't exist, so every target fails. */
const schedulePostThatFails = (name: string, targetCount: number) =>
  Effect.gen(function* () {
    const peal = yield* PealApi.Client;
    const postId = PostId.make(`post_${name}`);
    yield* peal.CreatePost(
      new CreatePost({
        idempotencyKey: `ik_${name}`,
        parts: [{ mediaIds: [], text: `Post ${name}` }],
        postId,
        targets: Array.from({ length: targetCount }, (_, index) => ({
          platform: "bluesky" as const,
          socialAccountId: SocialAccountId.make("soc_made_up"),
          targetId: PostTargetId.make(`tgt_${name}_${String(index)}`),
        })),
        workspaceId,
      }),
      { headers },
    );
    const nowMs = yield* Clock.currentTimeMillis;
    yield* peal.SchedulePost(
      new SchedulePost({
        postId,
        scheduledAt: DateTime.makeUnsafe(nowMs - 1000),
        timeZone: TimeZone.make("UTC"),
        workspaceId,
      }),
      { headers },
    );
  });

const makeTestRuntimeContext = (id: string) =>
  Layer.succeed(RuntimeContext, {
    Type: "Peal.TestRuntimeContext",
    env: {},
    get: <T>() => Effect.succeed<T | undefined>(undefined),
    id,
    set: (key: string) => Effect.succeed(key),
  });

const notifyReconnect = (name: string) =>
  Effect.flatMap(ReconnectAlerts, (alerts) =>
    alerts.notifyReconnectRequired({
      eventId: `seq-${name}`,
      expiresAt: null,
      platform: "bluesky",
      reason: "The token was revoked",
      socialAccountId: SocialAccountId.make(`soc_${name}`),
      workspaceId,
    }),
  ).pipe(Effect.provide(makeTestRuntimeContext(`mail-limits-${name}`)));

const sentEmails = Effect.flatMap(Mailer, (mailer) => mailer.getSentEmails);

describe("mail Peal sends to the owners of a workspace", () => {
  it.live("is one mail for a post, however many of its accounts failed", () =>
    Effect.gen(function* () {
      const { runtime, sharedLayer } = yield* freeWorkspace;
      yield* Effect.gen(function* () {
        yield* schedulePostThatFails("many", 100);
        yield* runtime.control.drain;
        const summary = yield* runPostDispatchOnce(10);
        expect(summary.failedTargets).toBe(100);

        const sent = yield* sentEmails;
        expect(sent.map((mail) => mail.to)).toEqual(["mail_limits@peal.example"]);
        expect(sent[0]?.rendered.text).toContain("bluesky");
        expect(sent[0]?.rendered.text).toContain("100 accounts");
      }).pipe(Effect.provide(sharedLayer));
    }).pipe(Effect.scoped),
  );

  it.live("stops at the daily allowance, which each sort of mail has to itself", () =>
    Effect.gen(function* () {
      const { runtime, sharedLayer } = yield* freeWorkspace;
      yield* Effect.gen(function* () {
        for (const index of indexes) {
          yield* schedulePostThatFails(index, 1);
        }
        yield* runtime.control.drain;
        let failedTargets = 0;
        for (let round = 0; round < 40 && failedTargets < MORE_THAN_ALLOWED; round += 1) {
          failedTargets += (yield* runPostDispatchOnce(50)).failedTargets;
        }
        expect(failedTargets).toBe(MORE_THAN_ALLOWED);
        const sent = yield* sentEmails;
        expect(sent).toHaveLength(freeDailyMailLimit);

        // Failing posts must not keep an owner from hearing about a connection.
        for (const index of indexes) {
          yield* notifyReconnect(index);
        }
        const kinds = (yield* sentEmails).map((mail) => mail.email.kind);
        expect(kinds.filter((kind) => kind === "accountReconnectRequired")).toHaveLength(
          freeDailyMailLimit,
        );
      }).pipe(Effect.provide(sharedLayer));
    }).pipe(Effect.scoped),
  );

  it.live(
    "stops at the daily allowance for ad changes that wait for approval",
    () =>
      Effect.gen(function* () {
        const { runtime, sharedLayer } = yield* freeWorkspace;
        yield* Effect.gen(function* () {
          const peal = yield* PealApi.Client;
          for (const index of indexes) {
            yield* peal.ProposeAdChange(
              new ProposeAdChange({
                adAccountId: AdAccountId.make("ad_made_up"),
                campaignId: null,
                currentValue: "5",
                estimatedDailySpendDeltaCents: 1,
                field: "daily_budget",
                kind: "updateBudget",
                linkedPostId: null,
                network: "meta",
                proposalId: AdChangeProposalId.make(`prop_${index}`),
                proposedDailyBudgetCents: 600,
                proposedValue: "6",
                rationale: "Synthetic rationale",
                targetRef: "camp_made_up",
                workspaceId,
              }),
              { headers },
            );
          }
          yield* runtime.control.drain;
          const sent = yield* sentEmails;
          expect(sent).toHaveLength(freeDailyMailLimit);
        }).pipe(Effect.provide(sharedLayer));
      }).pipe(Effect.scoped),
    20_000,
  );

  it.live(
    "stops at the daily allowance for connections that expire",
    () =>
      Effect.gen(function* () {
        const { sharedLayer } = yield* freeWorkspace;
        yield* Effect.gen(function* () {
          const vault = yield* TokenVault;
          const nowMs = yield* Clock.currentTimeMillis;
          for (const index of indexes) {
            yield* vault.storeAdCredential({
              accountRefId: `ad_${index}`,
              credentials: {
                accessToken: Redacted.make("synthetic"),
                externalAccountId: `act_${index}`,
              },
              expiresAtMs: nowMs + 3_600_000,
              network: "meta",
              refreshToken: null,
              workspaceId,
            });
          }
          const summary = yield* runTokenHealthOnce();
          expect(summary.adAccountsAlerted).toBe(MORE_THAN_ALLOWED);
          const sent = yield* sentEmails;
          expect(sent).toHaveLength(freeDailyMailLimit);
        }).pipe(Effect.provide(sharedLayer));
      }).pipe(Effect.scoped),
    20_000,
  );
});
