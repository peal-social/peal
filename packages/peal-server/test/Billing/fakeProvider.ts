import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** A request the fake took: its method, path, headers and form body. */
export interface Taken {
  readonly method: string;
  readonly path: string;
  readonly idempotencyKey: string | undefined;
  readonly form: URLSearchParams;
}

/**
 * A local stand-in for the payment provider's HTTP API, for what the
 * payment mock cannot be asked (an outage) or when it cannot run: it
 * answers a meter event as the provider does, or every request with
 * `failWith` when told to (an outage, or a refusal with `code`), and keeps every request it took. Nothing
 * leaves the machine.
 */
export const fakeProvider = async (
  mode: {
    readonly failWith?: number;
    readonly code?: string;
    readonly lookupKeys?: ReadonlyArray<string>;
    readonly existingActiveSubscriptions?: ReadonlyArray<{
      readonly id: string;
      readonly lookupKey: string;
    }>;
  } = {},
) => {
  const taken: Array<Taken> = [];
  const server: Server = createServer((request, response) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
      const key = request.headers["idempotency-key"];
      const path = (request.url ?? "").split("?")[0] ?? "";
      taken.push({
        method: request.method ?? "",
        path,
        idempotencyKey: typeof key === "string" ? key : undefined,
        form,
      });
      response.setHeader("content-type", "application/json");
      if (mode.failWith !== undefined) {
        response.statusCode = mode.failWith;
        response.end(
          JSON.stringify({
            error:
              mode.code === undefined
                ? { type: "api_error", message: "synthetic outage" }
                : { type: "invalid_request_error", code: mode.code, message: "synthetic refusal" },
          }),
        );
        return;
      }
      if (request.method === "POST" && path === "/v1/billing/meter_events") {
        response.end(
          JSON.stringify({
            object: "billing.meter_event",
            created: 1_795_000_000,
            event_name: form.get("event_name"),
            identifier: form.get("identifier"),
            livemode: false,
            payload: {
              stripe_customer_id: form.get("payload[stripe_customer_id]"),
              value: form.get("payload[value]"),
            },
            timestamp: Number(form.get("timestamp")),
          }),
        );
        return;
      }
      if (request.method === "POST" && path === "/v1/customers") {
        response.end(
          JSON.stringify({
            id: "cus_synthetic_1",
            object: "customer",
            created: 1_795_000_000,
            livemode: false,
          }),
        );
        return;
      }
      if (request.method === "POST" && path.startsWith("/v1/customers/")) {
        response.end(
          JSON.stringify({
            id: path.slice("/v1/customers/".length),
            object: "customer",
            created: 1_795_000_000,
            livemode: false,
          }),
        );
        return;
      }
      if (request.method === "POST" && path === "/v1/checkout/sessions") {
        response.end(
          JSON.stringify({
            id: "cs_synthetic_1",
            object: "checkout.session",
            created: 1_795_000_000,
            expires_at: 1_795_086_400,
            livemode: false,
            mode: form.get("mode") ?? "setup",
            payment_method_types: ["card"],
            payment_status: "no_payment_required",
            url: "https://checkout.stripe.test/c/pay/cs_synthetic_1",
          }),
        );
        return;
      }
      if (request.method === "GET" && path.startsWith("/v1/setup_intents/")) {
        response.end(
          JSON.stringify({
            id: path.slice("/v1/setup_intents/".length),
            object: "setup_intent",
            created: 1_795_000_000,
            livemode: false,
            payment_method: "pm_synthetic_1",
            payment_method_types: ["card"],
            status: "succeeded",
          }),
        );
        return;
      }
      if (request.method === "GET" && path === "/v1/prices") {
        const keys = mode.lookupKeys ?? [];
        response.end(
          JSON.stringify({
            object: "list",
            has_more: false,
            url: "/v1/prices",
            data: keys.map((lookupKey) => ({
              id: `price_${lookupKey}`,
              object: "price",
              active: true,
              billing_scheme: "per_unit",
              created: 1_795_000_000,
              currency: "usd",
              livemode: false,
              lookup_key: lookupKey,
              metadata: {},
              product: `prod_${lookupKey}`,
              type: "recurring",
            })),
          }),
        );
        return;
      }
      if (request.method === "GET" && path === "/v1/subscriptions") {
        const subs = mode.existingActiveSubscriptions ?? [];
        response.end(
          JSON.stringify({
            object: "list",
            has_more: false,
            url: "/v1/subscriptions",
            data: subs.map((sub) => ({
              id: sub.id,
              object: "subscription",
              automatic_tax: { enabled: true },
              billing_cycle_anchor: 1_796_083_200,
              cancel_at_period_end: false,
              collection_method: "charge_automatically",
              created: 1_795_000_000,
              currency: "usd",
              customer: "cus_synthetic_1",
              invoice_settings: { issuer: { type: "self" } },
              items: {
                object: "list",
                has_more: false,
                url: `/v1/subscription_items?subscription=${sub.id}`,
                data: [
                  {
                    id: `si_${sub.id}`,
                    object: "subscription_item",
                    created: 1_795_000_000,
                    current_period_end: 1_798_761_600,
                    current_period_start: 1_796_083_200,
                    metadata: {},
                    price: {
                      id: `price_${sub.lookupKey}`,
                      object: "price",
                      active: true,
                      billing_scheme: "per_unit",
                      created: 1_795_000_000,
                      currency: "usd",
                      livemode: false,
                      lookup_key: sub.lookupKey,
                      metadata: {},
                      product: `prod_${sub.lookupKey}`,
                      type: "recurring",
                    },
                    subscription: sub.id,
                  },
                ],
              },
              livemode: false,
              metadata: {},
              start_date: 1_795_000_000,
              status: "active",
            })),
          }),
        );
        return;
      }
      if (request.method === "POST" && path === "/v1/subscriptions") {
        response.end(
          JSON.stringify({
            id: "sub_synthetic_setup",
            object: "subscription",
            automatic_tax: { enabled: true },
            billing_cycle_anchor: Number(form.get("billing_cycle_anchor") ?? 1_796_083_200),
            cancel_at_period_end: false,
            collection_method: "charge_automatically",
            created: 1_795_000_000,
            currency: "usd",
            customer: form.get("customer") ?? "cus_synthetic_1",
            invoice_settings: { issuer: { type: "self" } },
            items: {
              object: "list",
              has_more: false,
              url: "/v1/subscription_items?subscription=sub_synthetic_setup",
              data: [
                {
                  id: "si_synthetic_accounts",
                  object: "subscription_item",
                  created: 1_795_000_000,
                  current_period_end: 1_798_761_600,
                  current_period_start: 1_796_083_200,
                  metadata: {},
                  price: {
                    id: "price_peal_accounts",
                    object: "price",
                    active: true,
                    billing_scheme: "per_unit",
                    created: 1_795_000_000,
                    currency: "usd",
                    livemode: false,
                    lookup_key: "peal_accounts",
                    metadata: {},
                    product: "prod_peal_accounts",
                    type: "recurring",
                  },
                  subscription: "sub_synthetic_setup",
                },
              ],
            },
            livemode: false,
            metadata: {
              peal_customer: form.get("metadata[peal_customer]") ?? "",
            },
            start_date: 1_795_000_000,
            status: "active",
          }),
        );
        return;
      }
      response.statusCode = 404;
      response.end(
        JSON.stringify({
          error: { type: "invalid_request_error", code: "resource_missing", message: "synthetic" },
        }),
      );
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
