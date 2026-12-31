import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import type * as Scope from "effect/Scope";
import { SqlClient } from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import { signStripeWebhookPayload, withWorkspaceStripeLock } from "../src/billing/StripeWebhook.ts";
import { OperationalStore, OperationalStorePostgres } from "../src/db/OperationalStore.ts";
import { randomTokenHex } from "../src/http/HttpHelpers.ts";
import { makePostgresSqlLayer } from "../src/runtime/PostgresClusterRuntime.ts";
import { makeIdentityApp } from "./identity-harness.ts";

const postgresUrl = process.env["PEAL_TEST_POSTGRES_URL"] ?? "";
const WEBHOOK_SECRET = "whsec_synthetic_stripe_lock";

/** A connection of its own, as another server that overlaps with this one during a deploy has. */
const otherServer = <A, E>(
  effect: Effect.Effect<A, E, Scope.Scope | SqlClient>,
): Effect.Effect<A, E | SqlError.SqlError> =>
  effect.pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(postgresUrl), 1)), Effect.scoped);

/** Runs `whileHeld` while another server changes the billing of a workspace. */
const withBillingBusyElsewhere = <A, E>(workspaceId: string, whileHeld: Effect.Effect<A, E>) =>
  otherServer(
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      const key = `workspace-stripe:${workspaceId}`;
      yield* sql`SELECT pg_advisory_lock(hashtextextended(${key}, 0))`;
      const result = yield* whileHeld;
      yield* sql`SELECT pg_advisory_unlock(hashtextextended(${key}, 0))`;

      return result;
    }),
  );

describe.skipIf(postgresUrl.length === 0)("billing changes of one workspace, on PostgreSQL", () => {
  it.live("wait for another server's, and other workspaces don't", () =>
    Effect.gen(function* () {
      const busy = `ws_busy_${randomTokenHex(6)}`;
      const done: string[] = [];
      const change = (workspaceId: string) =>
        withWorkspaceStripeLock(
          workspaceId,
          Effect.sync(() => {
            done.push(workspaceId);
          }),
        );

      const database = yield* Effect.context<SqlClient>();
      const waiting = yield* withBillingBusyElsewhere(
        busy,
        Effect.gen(function* () {
          const fiber = yield* Effect.forkDetach(change(busy));
          yield* change("ws_other");
          yield* Effect.sleep("200 millis");
          expect(done).toEqual(["ws_other"]);

          return fiber;
        }).pipe(Effect.provideContext(database)),
      );
      yield* Fiber.join(waiting);
      expect(done).toEqual(["ws_other", busy]);
    }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(postgresUrl), 4)), Effect.scoped),
  );

  it.live("leave connections for the work they do, however many workspaces change at once", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient;
      const run = randomTokenHex(6);
      // Each change needs a second connection while its lock keeps the first.
      const change = (index: number) =>
        withWorkspaceStripeLock(
          `ws_${run}_${String(index)}`,
          Effect.andThen(Effect.sleep("20 millis"), sql`SELECT 1`),
        );
      const results = yield* Effect.forEach(
        Array.from({ length: 24 }, (_, index) => index),
        change,
        { concurrency: "unbounded" },
      ).pipe(Effect.timeout("10 seconds"));
      expect(results).toHaveLength(24);
    }).pipe(Effect.provide(makePostgresSqlLayer(Redacted.make(postgresUrl), 6)), Effect.scoped),
  );

  it.live("include the ones Stripe's webhooks and the billing page ask for", () =>
    Effect.gen(function* () {
      const app = yield* makeIdentityApp({
        config: {
          billingEnabled: true,
          stripeApiKey: Option.some(Redacted.make("sk_test_synthetic_stripe_lock")),
          stripeWebhookSecret: Option.some(Redacted.make(WEBHOOK_SECRET)),
        },
        postgresUrl,
      });
      const { browser, workspaceId } = yield* Effect.promise(() =>
        app.signUpOwner(
          `maya-${randomTokenHex(6)}@northstar.example`,
          `billing-${randomTokenHex(4)}`,
        ),
      );

      const nowMs = yield* Clock.currentTimeMillis;
      const event = {
        created: Math.floor(nowMs / 1000),
        data: {
          object: {
            customer: "cus_lock",
            id: "sub_lock",
            metadata: { planTier: "pro", workspaceId },
            status: "canceled",
          },
        },
        id: `evt_${randomTokenHex(6)}`,
        type: "customer.subscription.deleted",
      };
      const signature = yield* signStripeWebhookPayload(JSON.stringify(event), {
        secret: WEBHOOK_SECRET,
        timestampSeconds: Math.floor(nowMs / 1000),
      });

      const answered: string[] = [];
      const send = (name: string, request: () => Promise<Response>) =>
        Effect.promise(request).pipe(
          Effect.map((response) => {
            answered.push(name);

            return response.status;
          }),
          Effect.forkDetach({ startImmediately: true }),
        );
      const sent = yield* withBillingBusyElsewhere(
        workspaceId,
        Effect.gen(function* () {
          const webhook = yield* send("webhook", () =>
            app.newBrowser().send("/webhooks/stripe", {
              body: event,
              headers: { "stripe-signature": signature },
            }),
          );
          const checkout = yield* send("checkout", () =>
            browser.send(`/api/billing/${workspaceId}/checkout`, { body: { tier: "pro" } }),
          );
          yield* Effect.sleep("500 millis");
          expect(answered).toEqual([]);

          return [webhook, checkout];
        }),
      );
      const statuses = yield* Effect.forEach(sent, Fiber.join, { concurrency: 1 });
      expect(statuses).toEqual([200, 200]);
    }).pipe(Effect.scoped),
  );
});

describe.skipIf(postgresUrl.length === 0)("audit events by action, on PostgreSQL", () => {
  it.live("are found however many other events came after them", () =>
    Effect.gen(function* () {
      const store = yield* OperationalStore;
      const workspaceId = `ws_${randomTokenHex(6)}`;
      const record = (id: string, action: string) =>
        Effect.flatMap(Clock.currentTimeMillis, (nowMs) =>
          store.recordAuditEvent({
            action,
            actorId: "usr_1",
            actorKind: "human",
            actorLabel: "Maya Chen",
            category: "workspace",
            createdAtIso: new Date(nowMs).toISOString(),
            id: `${workspaceId}_${id}`,
            ipAddress: "test",
            metadataJson: "{}",
            targetId: workspaceId,
            workspaceId,
          }),
        );
      yield* record("wanted", "billing.contract_withdrawal_requested");
      yield* Effect.forEach(
        Array.from({ length: 60 }, (_, index) => String(index)),
        (id) => record(id, "post.scheduled"),
        { concurrency: 4 },
      );

      const found = yield* store.listAuditEventsByAction(workspaceId, [
        "billing.contract_withdrawal_requested",
        "billing.contract_withdrawn",
      ]);
      expect(found.map((event) => event.id)).toEqual([`${workspaceId}_wanted`]);
    }).pipe(
      Effect.provide(
        OperationalStorePostgres.pipe(
          Layer.provide(makePostgresSqlLayer(Redacted.make(postgresUrl), 4)),
        ),
      ),
    ),
  );
});
