import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { InvalidRequestError } from "@distilled.cloud/stripe/Errors";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import { Contracts } from "peal-domain-billing/Contract/Contracts.external";
import { Payments } from "peal-domain-billing/Payments.external";
import { outcomeOf } from "../../src/Billing/ProviderOutcome.ts";
import { ProviderUnavailable } from "../../src/Billing/ProviderUnavailable.ts";
import { stripeContracts } from "../../src/Billing/StripeContracts.ts";
import { stripePayments } from "../../src/Billing/StripePayments.ts";
import { settingsAt } from "./support.ts";

// What the adapters do with money at the payment provider, against a local
// stand-in that answers the provider's documented shapes: what is still
// refundable of an invoice, a credit capped by it, and a subscription's end
// taken as done only when the provider says it is gone or ended. Synthetic
// ids and amounts only; nothing leaves the machine.

interface Taken {
  readonly method: string;
  readonly path: string;
  readonly form: URLSearchParams;
}

type Answer = { readonly status?: number; readonly body: unknown };

/** A stand-in answering `routes[<METHOD> <path>]`, the query left out; anything else is 404 `resource_missing`. */
const standIn = async (routes: Record<string, Answer | ((taken: Taken) => Answer)>) => {
  const taken: Array<Taken> = [];
  const server: Server = createServer((request, response) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const path = (request.url ?? "").split("?")[0] ?? "";
      const one: Taken = {
        method: request.method ?? "",
        path,
        form: new URLSearchParams(Buffer.concat(chunks).toString("utf8")),
      };
      taken.push(one);
      const key = `${one.method} ${path}`;
      const route = Object.hasOwn(routes, key) ? routes[key] : undefined;
      let answer: Answer;
      if (route === undefined) {
        answer = {
          status: 404,
          body: {
            error: {
              type: "invalid_request_error",
              code: "resource_missing",
              message: "synthetic",
            },
          },
        };
      } else if (Predicate.isFunction(route)) {
        answer = route(one);
      } else {
        answer = route;
      }
      response.statusCode = answer.status ?? 200;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    taken,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

const withStandIn = <A, E, R>(
  routes: Parameters<typeof standIn>[0],
  use: (stand: Awaited<ReturnType<typeof standIn>>) => Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    Effect.promise(() => standIn(routes)),
    use,
    (stand) => Effect.promise(() => stand.close()),
  );

const adapters = (url: string) =>
  Layer.mergeAll(
    stripeContracts(settingsAt(url)),
    stripePayments(settingsAt(url)),
    RuntimeContext.phantom,
  );

const list = (data: ReadonlyArray<unknown>) => ({
  object: "list",
  data,
  has_more: false,
  url: "/v1/synthetic",
});

const subscription = (status: string) => ({
  id: "sub_synthetic_1",
  object: "subscription",
  customer: "cus_synthetic_1",
  status,
  currency: "usd",
  start_date: 1_793_000_000,
  cancel_at_period_end: false,
  cancel_at: null,
  ended_at: status === "canceled" ? 1_794_000_000 : null,
  items: {
    object: "list",
    data: [{ current_period_start: 1_793_000_000, current_period_end: 1_795_600_000 }],
  },
});

/**
 * An invoice that took 3,000: 1,000 went back through a credit note keyed
 * by an earlier request (its refund `re_synthetic_note`), and 500 were
 * refunded by hand outside any note (`re_synthetic_hand`). 1,500 is left.
 */
const creditedOnce = {
  "GET /v1/subscriptions/sub_synthetic_1": { body: subscription("active") },
  "GET /v1/customers/cus_synthetic_1/tax_ids": { body: list([]) },
  "GET /v1/invoices": {
    body: list([
      {
        id: "in_synthetic_1",
        object: "invoice",
        amount_paid: 3_000,
        post_payment_credit_notes_amount: 1_000,
        currency: "usd",
        lines: {
          object: "list",
          data: [{ amount: 3_000, period: { start: 1_793_000_000, end: 1_795_600_000 } }],
        },
      },
    ]),
  },
  "GET /v1/invoices/in_synthetic_1": {
    body: {
      id: "in_synthetic_1",
      object: "invoice",
      amount_paid: 3_000,
      post_payment_credit_notes_amount: 1_000,
      currency: "usd",
    },
  },
  "GET /v1/credit_notes": {
    body: list([
      {
        id: "cn_synthetic_1",
        object: "credit_note",
        amount: 1_000,
        metadata: { peal_key: "credit-sub_synthetic_1-in_synthetic_1" },
        refunds: [{ refund: "re_synthetic_note", amount_refunded: 1_000 }],
      },
    ]),
  },
  "GET /v1/invoice_payments": {
    body: list([
      {
        id: "inpay_synthetic_1",
        object: "invoice_payment",
        payment: { type: "payment_intent", payment_intent: "pi_synthetic_1" },
      },
    ]),
  },
  "GET /v1/refunds": {
    body: list([
      { id: "re_synthetic_note", object: "refund", amount: 1_000, status: "succeeded" },
      { id: "re_synthetic_hand", object: "refund", amount: 500, status: "succeeded" },
      { id: "re_synthetic_failed", object: "refund", amount: 700, status: "failed" },
    ]),
  },
  "POST /v1/credit_notes": (taken: Taken) => ({
    body: {
      id: "cn_synthetic_2",
      object: "credit_note",
      amount: Number(taken.form.get("amount")),
      metadata: {},
    },
  }),
};

describe("what is still refundable of an invoice", () => {
  it.effect(
    "the subscription's facts give each paid invoice as what it took, less its credit notes and the refunds outside them",
    () =>
      withStandIn(creditedOnce, (stand) =>
        Effect.gen(function* () {
          const contracts = yield* Contracts;
          const facts = yield* contracts.describe({ subscriptionId: "sub_synthetic_1" });
          assert.deepStrictEqual(
            facts.invoices.map(({ invoiceId, paid }) => ({ invoiceId, paid })),
            [{ invoiceId: "in_synthetic_1", paid: 1_500 }],
          );
        }).pipe(Effect.provide(adapters(stand.url))),
      ),
  );

  it.effect(
    "a credit under a key already used credits nothing more, and answers what its note credited",
    () =>
      withStandIn(creditedOnce, (stand) =>
        Effect.gen(function* () {
          const contracts = yield* Contracts;
          const answer = yield* contracts.credit({
            invoiceId: "in_synthetic_1",
            amount: 2_500,
            idempotencyKey: "credit-sub_synthetic_1-in_synthetic_1",
          });
          assert.deepStrictEqual(answer, { credited: 1_000 });
          assert.isFalse(
            stand.taken.some(
              ({ method, path }) => method === "POST" && path === "/v1/credit_notes",
            ),
          );
        }).pipe(Effect.provide(adapters(stand.url))),
      ),
  );

  it.effect("a new credit is capped at what is still refundable", () =>
    withStandIn(creditedOnce, (stand) =>
      Effect.gen(function* () {
        const contracts = yield* Contracts;
        const answer = yield* contracts.credit({
          invoiceId: "in_synthetic_1",
          amount: 2_500,
          idempotencyKey: "credit-sub_synthetic_2-in_synthetic_1",
        });
        assert.deepStrictEqual(answer, { credited: 1_500 });
        const made = stand.taken.filter(
          ({ method, path }) => method === "POST" && path === "/v1/credit_notes",
        );
        assert.strictEqual(made.length, 1);
        assert.strictEqual(made[0]?.form.get("amount"), "1500");
        assert.strictEqual(made[0]?.form.get("refund_amount"), "1500");
      }).pipe(Effect.provide(adapters(stand.url))),
    ),
  );
});

const refused = (code: string | undefined) => ({
  status: 400,
  body: {
    error: {
      type: "invalid_request_error",
      ...(code === undefined ? {} : { code }),
      message: "synthetic refusal",
    },
  },
});

const ending = Effect.gen(function* () {
  const contracts = yield* Contracts;
  const payments = yield* Payments;
  const ended = yield* contracts.end({
    subscriptionId: "sub_synthetic_1",
    invoiceNow: false,
    idempotencyKey: "contract-synthetic-end",
  });
  const endedAgain = yield* payments.endSubscription({
    subscriptionId: "sub_synthetic_1",
    idempotencyKey: "close-sub_synthetic_1",
  });

  return [ended, endedAgain];
});

describe("ending a subscription at the provider", () => {
  it.effect("one the provider no longer has is done", () =>
    withStandIn(
      { "DELETE /v1/subscriptions/sub_synthetic_1": refused("resource_missing") },
      (stand) =>
        ending.pipe(
          Effect.map((answers) => assert.deepStrictEqual(answers, [{}, {}])),
          Effect.provide(adapters(stand.url)),
        ),
    ),
  );

  it.effect(
    "one it refuses because it ended already is done, once its subscription reads ended",
    () =>
      withStandIn(
        {
          "DELETE /v1/subscriptions/sub_synthetic_1": refused(undefined),
          "GET /v1/subscriptions/sub_synthetic_1": { body: subscription("canceled") },
        },
        (stand) =>
          ending.pipe(
            Effect.map((answers) => assert.deepStrictEqual(answers, [{}, {}])),
            Effect.provide(adapters(stand.url)),
          ),
      ),
  );

  it.effect(
    "any other refusal of a subscription still billing is never taken as its end: the run fails, to run again",
    () =>
      withStandIn(
        {
          "DELETE /v1/subscriptions/sub_synthetic_1": refused("parameter_unknown"),
          "GET /v1/subscriptions/sub_synthetic_1": { body: subscription("active") },
        },
        (stand) =>
          Effect.gen(function* () {
            const contracts = yield* Contracts;
            const payments = yield* Payments;
            for (const end of [
              contracts.end({
                subscriptionId: "sub_synthetic_1",
                invoiceNow: false,
                idempotencyKey: "contract-synthetic-end",
              }),
              payments.endSubscription({
                subscriptionId: "sub_synthetic_1",
                idempotencyKey: "close-sub_synthetic_1",
              }),
            ]) {
              const exit = yield* Effect.exit(end);
              assert.isTrue(Exit.isFailure(exit));
              if (Exit.isFailure(exit))
                assert.instanceOf(Cause.squash(exit.cause), ProviderUnavailable);
            }
          }).pipe(Effect.provide(adapters(stand.url))),
      ),
  );
});

describe("what is kept of a provider's failure", () => {
  it("its tag and code only, never its message, which may name a customer", () => {
    const outcome = outcomeOf(
      new InvalidRequestError({
        code: "parameter_unknown",
        message: "No such customer: synthetic@example.com",
      }),
      new Set(),
    );
    assert.deepStrictEqual(outcome, {
      sort: "unknown",
      tag: "InvalidRequestError",
      code: "parameter_unknown",
    });
  });
});
