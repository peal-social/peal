import { InternalServerError, TooManyRequests, Unauthorized } from "@distilled.cloud/core/errors";
import {
  ApiError,
  IdempotencyError,
  InvalidRequestError,
  StripeParseError,
} from "@distilled.cloud/stripe/Errors";
import { afterAll, assert, beforeAll, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { Payments } from "peal-domain-billing/Payments.external";
import { meterEventRefusals, outcomeOf } from "../../src/Billing/ProviderOutcome.ts";
import { ProviderUnavailable } from "../../src/Billing/ProviderUnavailable.ts";
import { stripePayments } from "../../src/Billing/StripePayments.ts";
import { fakeProvider } from "./fakeProvider.ts";
import { ready, settingsAt, startStripeMock } from "./support.ts";

describe("how a call to the payment provider failed", () => {
  it("a meter event's own fault is refused for good, with its code", () => {
    assert.deepStrictEqual(
      outcomeOf(
        new InvalidRequestError({ code: "meter_event_customer_not_found", status: 400 }),
        meterEventRefusals,
      ),
      { sort: "refused", code: "meter_event_customer_not_found" },
    );
    assert.deepStrictEqual(
      outcomeOf(new InvalidRequestError({ code: "timestamp_too_far_in_past" }), meterEventRefusals),
      {
        sort: "refused",
        code: "timestamp_too_far_in_past",
      },
    );
  });

  it("an outage, a rate limit or a refused key may go again later", () => {
    for (const error of [
      new TooManyRequests({ message: "slow down" }),
      new InternalServerError({ message: "HTTP 500" }),
      new ApiError({ message: "try again" }),
      new Unauthorized({ message: "key refused" }),
    ]) {
      assert.strictEqual(outcomeOf(error, meterEventRefusals).sort, "unavailable", error._tag);
    }
  });

  it("anything else is unknown: it may have been taken, so it goes again under the same key", () => {
    assert.deepStrictEqual(
      outcomeOf(new InvalidRequestError({ code: "resource_missing" }), meterEventRefusals),
      {
        sort: "unknown",
        tag: "InvalidRequestError",
        code: "resource_missing",
      },
    );
    assert.strictEqual(
      outcomeOf(new IdempotencyError({ message: "key reused" }), meterEventRefusals).sort,
      "unknown",
    );
    assert.strictEqual(
      outcomeOf(new StripeParseError({ body: "<html>", cause: "not JSON" }), meterEventRefusals)
        .sort,
      "unknown",
    );
  });
});

const mock = startStripeMock();
afterAll(() => mock.stop());
beforeAll(async () => {
  if (mock.url !== "") await ready(mock.url);
}, 60_000);

const report = {
  identifier: "outboundMessages:ws-synthetic:2026-11:1",
  providerCustomerId: "cus_synthetic_1",
  value: 150,
  at: DateTime.makeUnsafe("2026-11-20T09:00:00Z"),
};

/** Runs `program` against the adapter as a policy calls it, outside any host: the runtime's context is a phantom. */
const withPayments = <A, E, R>(url: string, program: Effect.Effect<A, E, R>) =>
  program.pipe(
    Effect.provide(Layer.mergeAll(stripePayments(settingsAt(url)), RuntimeContext.phantom)),
  );

const reportUsage = Effect.gen(function* () {
  const payments = yield* Payments;
  return yield* payments.reportUsage({ ...report, meter: "outboundMessages" });
});

const reportAccountDays = Effect.gen(function* () {
  const payments = yield* Payments;
  return yield* payments.reportAccountDays({
    ...report,
    identifier: "acc:ws-synthetic:2026-11-20:3",
    value: 3,
  });
});

const endSubscription = Effect.gen(function* () {
  const payments = yield* Payments;
  return yield* payments.endSubscription({
    subscriptionId: "sub_synthetic_1",
    idempotencyKey: "duplicate-sub_synthetic_1",
  });
});

describe.skipIf(mock.url === "")(
  "the payment provider through its SDK, against the payment mock",
  () => {
    it.effect("a usage report is a meter event, taken", () =>
      withPayments(mock.url, reportUsage).pipe(
        Effect.map((answer) => assert.deepStrictEqual(answer, {})),
      ),
    );

    it.effect("account-days are a meter event of the social accounts' meter, taken", () =>
      withPayments(mock.url, reportAccountDays).pipe(
        Effect.map((answer) => assert.deepStrictEqual(answer, {})),
      ),
    );

    it.effect("ending a subscription ends it at once", () =>
      withPayments(mock.url, endSubscription).pipe(
        Effect.map((answer) => assert.deepStrictEqual(answer, {})),
      ),
    );
  },
);

/** A fake provider for one test, closed after it. */
const withFake = <A, E, R>(
  mode: Parameters<typeof fakeProvider>[0],
  use: (fake: Awaited<ReturnType<typeof fakeProvider>>) => Effect.Effect<A, E, R>,
) =>
  Effect.acquireUseRelease(
    Effect.promise(() => fakeProvider(mode)),
    use,
    (fake) => Effect.promise(() => fake.close()),
  );

describe("what the adapter sends, to a local stand-in of the provider", () => {
  it.effect(
    "a usage report is the meter's event, for the provider's customer, at the report's time, under `<identifier>:<seconds>`",
    () =>
      withFake({}, (fake) =>
        Effect.gen(function* () {
          yield* withPayments(fake.url, reportUsage);
          yield* withPayments(fake.url, reportUsage);
          assert.strictEqual(fake.taken.length, 2);
          const [first, second] = fake.taken;
          assert.strictEqual(first?.method, "POST");
          assert.strictEqual(first?.path, "/v1/billing/meter_events");
          assert.strictEqual(first?.form.get("event_name"), "peal_outbound_messages");
          assert.strictEqual(first?.form.get("identifier"), report.identifier);
          assert.strictEqual(first?.form.get("payload[stripe_customer_id]"), "cus_synthetic_1");
          assert.strictEqual(first?.form.get("payload[value]"), "150");
          assert.strictEqual(
            first?.form.get("timestamp"),
            String(Date.parse("2026-11-20T09:00:00Z") / 1000),
          );
          // Sent again, the same key: the provider counts it once.
          assert.strictEqual(
            first?.idempotencyKey,
            `${report.identifier}:${Date.parse("2026-11-20T09:00:00Z") / 1000}`,
          );
          assert.strictEqual(second?.idempotencyKey, first?.idempotencyKey);
        }),
      ),
  );

  it.effect("account-days are the social accounts' meter event", () =>
    withFake({}, (fake) =>
      Effect.gen(function* () {
        yield* withPayments(fake.url, reportAccountDays);
        assert.strictEqual(fake.taken[0]?.form.get("event_name"), "peal_accounts");
        assert.strictEqual(fake.taken[0]?.form.get("payload[value]"), "3");
      }),
    ),
  );

  it.effect("a report's own fault is refused for good, with the provider's code", () =>
    withFake({ failWith: 400, code: "meter_event_customer_not_found" }, (fake) =>
      Effect.gen(function* () {
        const refused = yield* withPayments(fake.url, reportUsage).pipe(Effect.flip);
        assert.deepStrictEqual(
          { tag: refused._tag, code: refused.code },
          { tag: "UsageRefused", code: "meter_event_customer_not_found" },
        );
      }),
    ),
  );
});

describe("a provider that does not answer", () => {
  it.effect("fails the run with a defect it may run again after, never a refusal", () =>
    withFake({ failWith: 503 }, (fake) =>
      Effect.gen(function* () {
        const exit = yield* withPayments(fake.url, reportUsage).pipe(Effect.exit);
        assert.isTrue(Exit.isFailure(exit));
        if (Exit.isFailure(exit)) {
          const defect = exit.cause.pipe(Cause.squash, Option.fromUndefinedOr);
          assert.isTrue(Option.isSome(defect) && defect.value instanceof ProviderUnavailable);
          if (Option.isSome(defect) && defect.value instanceof ProviderUnavailable) {
            assert.strictEqual(defect.value.outcome.sort, "unavailable");
          }
        }
        // One attempt per run: the policy runs again, under the same key.
        assert.strictEqual(fake.taken.length, 1);
      }),
    ),
  );
});
