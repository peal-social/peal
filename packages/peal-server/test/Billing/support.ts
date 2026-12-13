import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import { catalogueLookupKeysOf } from "peal-contract/rate-card";
import { InternalApi } from "peal-domain-billing/InternalApi.api";
import { MemberApi } from "peal-domain-billing/MemberApi.api";
import type { Terms } from "peal-domain-billing/RateCard";
import type { Actor } from "peal-domain-shared/Actor";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { hostBilling } from "../../src/Billing/BillingLive.ts";
import { contractsInMemory } from "../../src/Billing/ContractPorts.ts";
import { NoPartners } from "../../src/Billing/Partners.ts";
import { pealCard, pricingWith } from "../../src/Billing/PricingLive.ts";
import type { StripeSettings } from "../../src/Billing/StripeSettings.ts";
import { actingAs } from "../support.ts";

/** Peal Cloud's rate card, as a server that bills takes it. */
export const metered: Terms = { _tag: "Metered", card: pealCard };

/** Made-up signing secrets, never the shape of a real one. */
export const webhookSecret = "whsec_synthetic_webhook";
export const meterWebhookSecret = "whsec_synthetic_meter_errors";

/** The settings of a server that bills, against the payment mock at `apiUrl`. */
export const settingsAt = (apiUrl: string): StripeSettings => ({
  apiKey: Redacted.make("sk_test_syntheticbilling"),
  apiUrl,
  prefix: "peal",
  lookupKeys: catalogueLookupKeysOf("peal"),
  webhookSecret: Option.some(Redacted.make(webhookSecret)),
  meterWebhookSecret: Option.some(Redacted.make(meterWebhookSecret)),
  portalConfiguration: Option.none(),
});

/**
 * The billing model alone, hosted over fresh memory with `payments`, its
 * commands passing `Audited` as recorded (the audit logs' own tests prove
 * it), with its internal client, and no workspace a partner's customer.
 */
export const billingWorld = <P>(
  payments: Layer.Layer<P>,
  terms: Terms = metered,
  contracts = contractsInMemory,
) => {
  const shared = Layer.mergeAll(Domain.InMemory, payments);
  const host = hostBilling(
    Layer.succeed(Audited, (effect) => effect),
    shared,
    pricingWith(terms),
    undefined,
    contracts,
  );
  return Layer.mergeAll(
    host,
    InternalApi.layerClientInProcess.pipe(Layer.provide(host)),
    NoPartners,
  );
};

/** The member Api's client acting as `actor`, over the model the world hosts, as the session would make it. */
export const memberClient = (actor: Actor) =>
  MemberApi.pipe(
    Domain.protocolInProcess,
    Layer.build,
    Effect.flatMap((protocol) => Effect.provide(MemberApi.client, protocol)),
    Effect.provide(actingAs(actor)),
  );

/** `MemberApi.Client` acting as `actor`, as the routes find it. */
export const asMember = (actor: Actor) => Layer.effect(MemberApi.Client, memberClient(actor));

/** A delivery's body signed as the payment provider signs it: `t=<seconds>,v1=<HMAC-SHA-256 of "<t>.<body>">`. */
export const signed = (payload: string, secret: string, seconds = Math.floor(Date.now() / 1000)) =>
  `t=${seconds},v1=${createHmac("sha256", secret).update(`${seconds}.${payload}`).digest("hex")}`;

/** Reads until `done` holds: views catch up just after a command. */
export const eventually = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(Effect.repeat({ schedule: Schedule.spaced("10 millis"), until: done, times: 200 }));

/** One Docker command, given two minutes at most: an engine that stopped answering fails it rather than hanging the run. */
const docker = (args: ReadonlyArray<string>, timeout = 120_000) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout,
  }).trim();

export interface StripeMockHandle {
  readonly url: string;
  readonly stop: () => void;
}

/**
 * The payment mock for a test file: `PEAL_TEST_STRIPE_URL` when set (CI's
 * own), else a throwaway `stripe/stripe-mock` container on a free local
 * port, the App stack's local stage's image, removed by the returned
 * function. Without Docker, `url` is "" and the suites that need it skip.
 * Nothing here reaches the payment provider.
 */
export const startStripeMock = (): StripeMockHandle => {
  const given = process.env["PEAL_TEST_STRIPE_URL"];
  if (given !== undefined && given !== "") return { url: given, stop: () => undefined };
  try {
    docker(["info", "--format", "{{.ServerVersion}}"], 20_000);
  } catch {
    return { url: "", stop: () => undefined };
  }
  const name = `peal-stripe-mock-test-${process.pid}-${Math.floor(Math.random() * 1e6)}`;
  docker([
    "run",
    "-d",
    "--rm",
    "--name",
    name,
    "-p",
    "127.0.0.1::12111",
    "stripe/stripe-mock:v0.206.0",
  ]);
  const stop = () => {
    try {
      docker(["rm", "-f", name]);
    } catch {
      // Already gone.
    }
  };
  const port = docker(["port", name, "12111/tcp"]).split("\n")[0]?.split(":").at(-1);
  return { url: `http://127.0.0.1:${port}`, stop };
};

/** Waits until the mock answers. */
export const ready = async (url: string) => {
  for (let tries = 0; tries < 200; tries++) {
    try {
      await fetch(`${url}/v1/customers`, {
        headers: { authorization: "Bearer sk_test_syntheticbilling" },
      });
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error("the payment mock did not answer");
};
