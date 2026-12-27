// Buys and withdraws from a plan with the real Stripe API, in a sandbox, where no money moves.
// It needs Stripe to be up, so CI leaves it out. Run it after a change to billing or a Stripe
// update: STRIPE_SANDBOX_KEY=sk_test_… bun run test:live:stripe
import { afterAll, beforeAll, expect, it } from "bun:test";
import { createHmac } from "node:crypto";

import { Schema } from "effect";

import { startServer } from "./support/server-process.ts";

const key = process.env["STRIPE_SANDBOX_KEY"]?.trim() ?? "";

if (!/^[rs]k_test_/u.test(key)) {
  throw new Error("STRIPE_SANDBOX_KEY must be a sandbox key (sk_test_…)");
}

const WEBHOOK_SECRET = "whsec_live_check";

/** Software as a service, as for Peal's own plans: Stripe refuses a product without a tax code. */
const TAX_CODE = "txcd_10103001";

const stripe = async <A>(
  method: "DELETE" | "GET" | "POST",
  path: string,
  {
    fields = {},
    schema,
  }: {
    readonly fields?: Readonly<Record<string, string>>;
    readonly schema: Schema.Decoder<A>;
  }
): Promise<A> => {
  const init: RequestInit = {
    headers: { authorization: `Bearer ${key}` },
    method,
  };

  if (method === "POST") {
    init.body = new URLSearchParams(fields);
  }

  const response = await fetch(`https://api.stripe.com/v1/${path}`, init);
  const body: unknown = await response.json();

  if (!response.ok) {
    throw new Error(`Stripe ${method} ${path}: ${JSON.stringify(body)}`);
  }

  return Schema.decodeUnknownSync(schema)(body);
};

const WithId = Schema.Struct({ id: Schema.String });

let customer: typeof WithId.Type;
let product: typeof WithId.Type;
let price: typeof WithId.Type;
let server: Awaited<ReturnType<typeof startServer>>;
let cookie = "";

const peal = async <A>(
  path: string,
  {
    body,
    schema,
    workspaceId = "",
  }: {
    readonly body?: Schema.Json;
    readonly schema: Schema.Decoder<A>;
    readonly workspaceId?: string;
  }
): Promise<A> => {
  const init: RequestInit = {
    headers: {
      "content-type": "application/json",
      cookie,
      origin: server.origin,
      "x-peal-terms-version": "2026-12-25",
      "x-peal-workspace-id": workspaceId,
    },
    method: body === undefined ? "GET" : "POST",
  };

  if (body !== undefined) {
    init.body = JSON.stringify(body);
  }

  const response = await fetch(`${server.origin}${path}`, init);
  const text = await response.text();

  if (!response.ok) {
    throw new Error(`Peal ${path}: ${String(response.status)} ${text}`);
  }

  const cookies = response.headers.getSetCookie();

  if (cookies.length > 0) {
    cookie = cookies.map((line) => line.split(";")[0]).join("; ");
  }

  return Schema.decodeUnknownSync(Schema.fromJsonString(schema))(text);
};

beforeAll(async () => {
  product = await stripe("POST", "products", {
    fields: { name: "Peal live check", tax_code: TAX_CODE },
    schema: WithId,
  });
  price = await stripe("POST", "prices", {
    fields: {
      currency: "usd",
      product: product.id,
      "recurring[interval]": "month",
      unit_amount: "2900",
    },
    schema: WithId,
  });
  customer = await stripe("POST", "customers", {
    fields: { email: "live@peal.example" },
    schema: WithId,
  });
  server = await startServer({
    PEAL_BILLING_ENABLED: "true",
    STRIPE_API_KEY: key,
    STRIPE_PRICE_PRO: price.id,
    STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET,
  });
}, 60_000);

// Stripe keeps a used price and product, so the product is archived. The customer goes for good.
afterAll(async () => {
  server.child.kill();
  await server.child.exited;
  await stripe("DELETE", `customers/${customer.id}`, { schema: WithId });
  await stripe("POST", `products/${product.id}`, {
    fields: { active: "false" },
    schema: WithId,
  });
});

it("sells a plan, then refunds all of it once when the customer withdraws", async () => {
  await peal("/api/auth/sign-up/email", {
    body: {
      email: "live@peal.example",
      name: "Live check",
      password: "CorrectHorseBatteryStaple123!",
    },
    schema: Schema.Unknown,
  });

  const { workspaceId } = await peal("/api/workspaces/bootstrap", {
    body: { name: "Live check", slug: "live", timeZone: "Europe/Paris" },
    schema: Schema.Struct({ workspaceId: Schema.String }),
  });

  const checkout = await peal(`/api/billing/${workspaceId}/checkout`, {
    body: { tier: "pro" },
    schema: Schema.Struct({ url: Schema.String }),
    workspaceId,
  });

  expect(new URL(checkout.url).hostname).toBe("checkout.stripe.com");

  // Paying on Stripe's page needs a person, so the same plan is bought with a test card instead.
  const card = await stripe("POST", "payment_methods/pm_card_visa/attach", {
    fields: { customer: customer.id },
    schema: WithId,
  });

  const subscription = await stripe("POST", "subscriptions", {
    fields: {
      customer: customer.id,
      default_payment_method: card.id,
      "items[0][price]": price.id,
      "metadata[planTier]": "pro",
      "metadata[workspaceId]": workspaceId,
    },
    schema: WithId,
  });

  const now = Math.floor(Date.now() / 1000);

  const event = JSON.stringify({
    created: now,
    data: {
      object: {
        customer: customer.id,
        customer_details: { tax_ids: [] },
        metadata: { planTier: "pro", workspaceId },
        payment_status: "paid",
        status: "complete",
        subscription: subscription.id,
      },
    },
    id: `evt_live_${String(now)}`,
    type: "checkout.session.completed",
  });

  const signature = createHmac("sha256", WEBHOOK_SECRET)
    .update(`${String(now)}.${event}`)
    .digest("hex");

  const received = await fetch(`${server.origin}/webhooks/stripe`, {
    body: event,
    headers: { "stripe-signature": `t=${String(now)},v1=${signature}` },
    method: "POST",
  });

  expect(received.status).toBe(200);

  const consumer = {
    consumerEmail: "live@peal.example",
    consumerName: "Live Check",
  };

  const withdrawal = await peal(`/api/billing/${workspaceId}/withdraw`, {
    body: consumer,
    schema: Schema.Struct({ refundedCents: Schema.Finite }),
    workspaceId,
  });

  expect(withdrawal.refundedCents).toBe(2900);

  const again = await fetch(
    `${server.origin}/api/billing/${workspaceId}/withdraw`,
    {
      body: JSON.stringify(consumer),
      headers: {
        "content-type": "application/json",
        cookie,
        origin: server.origin,
        "x-peal-workspace-id": workspaceId,
      },
      method: "POST",
    }
  );

  expect(again.status).toBe(400);

  // What Stripe says, not what Peal says about it.
  const ended = await stripe("GET", `subscriptions/${subscription.id}`, {
    schema: Schema.Struct({ status: Schema.String }),
  });

  const charges = await stripe("GET", `charges?customer=${customer.id}`, {
    schema: Schema.Struct({
      data: Schema.Array(
        Schema.Struct({
          amount: Schema.Finite,
          amount_refunded: Schema.Finite,
        })
      ),
    }),
  });

  expect(ended.status).toBe("canceled");
  expect(charges.data).toEqual([{ amount: 2900, amount_refunded: 2900 }]);
}, 60_000);
