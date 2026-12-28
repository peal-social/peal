import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import type * as Schema from "effect/Schema";
import type { FakeHttpReply } from "../../src/outbound/PublicHttp.ts";
import { decodeRequestBody, jsonReply } from "../connection-harness.ts";

const STRIPE_HOST = "api.stripe.com";

interface Subscription {
  readonly customer: string;
  readonly priceId: string;
  quantity: number;
  status: "active" | "canceled";
}

interface Checkout {
  status: "expired" | "open";
}

/**
 * The parts of Stripe a workspace's billing calls. A key sent again is answered from the first
 * answer, and every change that Stripe really makes is counted in `changes`.
 */
export const makeFakeStripeAccount = (nowSec: number) => {
  const changes: string[] = [];
  const checkouts = new Map<string, Checkout>();
  const subscriptions = new Map<string, Subscription>();
  const answers = new Map<string, FakeHttpReply>();
  let made = 0;

  const newId = (prefix: string): string => {
    made += 1;

    return `${prefix}_${String(made)}`;
  };
  const listOf = (data: readonly Schema.Json[]) =>
    jsonReply({ data, has_more: false, object: "list", url: "/v1/list" });
  const subscriptionJson = (id: string, { customer, priceId, quantity, status }: Subscription) => ({
    cancel_at_period_end: false,
    created: nowSec,
    customer,
    id,
    items: {
      data: [{ id: `si_${id}`, price: { billing_scheme: "tiered", id: priceId }, quantity }],
    },
    object: "subscription",
    status,
  });
  const paidInvoice = (subscriptionId: string) => ({
    amount_paid: 2_900,
    billing_reason: "subscription_create",
    created: nowSec,
    id: `in_${subscriptionId}`,
    lines: { data: [{ amount: 2_900, id: `il_${subscriptionId}` }], has_more: false },
    object: "invoice",
    parent: { subscription_details: { subscription: subscriptionId } },
    status: "paid",
    total: 2_900,
  });

  const read = (path: string, params: URLSearchParams): FakeHttpReply => {
    const subscriptionId = /^\/v1\/subscriptions\/([^/]+)$/u.exec(path)?.[1];
    const subscription =
      subscriptionId === undefined ? undefined : subscriptions.get(subscriptionId);
    if (subscriptionId !== undefined && subscription !== undefined) {
      return jsonReply(subscriptionJson(subscriptionId, subscription));
    }

    const checkoutId = /^\/v1\/checkout\/sessions\/([^/]+)$/u.exec(path)?.[1];
    const checkout = checkoutId === undefined ? undefined : checkouts.get(checkoutId);
    if (checkoutId !== undefined && checkout !== undefined) {
      return jsonReply({ id: checkoutId, object: "checkout.session", status: checkout.status });
    }

    if (path === "/v1/invoices") {
      const paidFor = params.get("subscription");

      return listOf(paidFor === null ? [] : [paidInvoice(paidFor)]);
    }

    if (path === "/v1/invoice_payments") {
      const invoice = params.get("invoice") ?? "none";

      return listOf([
        {
          id: `inpay_${invoice}`,
          invoice,
          object: "invoice_payment",
          payment: { payment_intent: `pi_${invoice}`, type: "payment_intent" },
          status: "paid",
        },
      ]);
    }

    return listOf([]);
  };

  const write = (
    path: string,
    { body, method }: { readonly body: URLSearchParams; readonly method: string },
  ): FakeHttpReply => {
    const subscriptionId = /^\/v1\/subscriptions\/([^/]+)$/u.exec(path)?.[1];
    const subscription =
      subscriptionId === undefined ? undefined : subscriptions.get(subscriptionId);
    if (subscriptionId !== undefined && subscription !== undefined) {
      const quantity = Number(body.get("items[0][quantity]") ?? subscription.quantity);
      // Setting what is already set charges nobody anything.
      if (method === "DELETE" || quantity !== subscription.quantity) {
        changes.push(`${method} ${path}`);
      }
      subscription.quantity = quantity;
      if (method === "DELETE") {
        subscription.status = "canceled";
      }

      return jsonReply(subscriptionJson(subscriptionId, subscription));
    }

    changes.push(`${method} ${path}`);
    if (path === "/v1/checkout/sessions") {
      const id = newId("cs");
      checkouts.set(id, { status: "open" });

      return jsonReply({ id, object: "checkout.session", url: `https://checkout.example/${id}` });
    }

    const expiredId = /^\/v1\/checkout\/sessions\/([^/]+)\/expire$/u.exec(path)?.[1];
    const expired = expiredId === undefined ? undefined : checkouts.get(expiredId);
    if (expiredId !== undefined && expired !== undefined) {
      expired.status = "expired";

      return jsonReply({ id: expiredId, object: "checkout.session", status: "expired" });
    }

    if (path === "/v1/billing_portal/sessions") {
      return jsonReply({
        id: newId("bps"),
        object: "billing_portal.session",
        url: "https://billing.example/portal",
      });
    }

    if (path === "/v1/refunds") {
      return jsonReply({ amount: 2_900, id: newId("re"), object: "refund", status: "succeeded" });
    }

    return jsonReply({ id: newId("obj") });
  };

  return {
    changes,
    /** Answers a request to Stripe, or `null` for one that goes elsewhere. */
    answer: (request: HttpClientRequest.HttpClientRequest): FakeHttpReply | null => {
      const url = new URL(request.url);
      if (url.hostname !== STRIPE_HOST) {
        return null;
      }
      if (request.method === "GET") {
        return read(url.pathname, url.searchParams);
      }

      const key = request.headers["idempotency-key"] ?? "";
      const keyed = key === "" ? undefined : `${url.pathname} ${key}`;
      const earlier = keyed === undefined ? undefined : answers.get(keyed);
      if (earlier !== undefined) {
        return earlier;
      }
      const reply = write(url.pathname, {
        body: new URLSearchParams(decodeRequestBody(request)),
        method: request.method,
      });
      if (keyed !== undefined) {
        answers.set(keyed, reply);
      }

      return reply;
    },
    subscribe: (
      id: string,
      {
        quantity = 1,
        ...plan
      }: Pick<Subscription, "customer" | "priceId"> & {
        readonly quantity?: number;
      },
    ): void => {
      subscriptions.set(id, { ...plan, quantity, status: "active" });
    },
  };
};
