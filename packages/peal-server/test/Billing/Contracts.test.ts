import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, assert, beforeAll, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { ContractRequestId } from "peal-domain-billing/Contract/ContractRequest.id";
import { Contracts } from "peal-domain-billing/Contract/Contracts.external";
import { RequestLinks, RequestLinksLive } from "../../src/Billing/RequestLinks.ts";
import { stripeContracts } from "../../src/Billing/StripeContracts.ts";
import { ready, settingsAt, startStripeMock } from "./support.ts";

// The contract functions' adapter over the payment provider, against the
// payment mock, and through a stand-in in front of it that remembers the
// credit notes it was asked for. Synthetic ids only; nothing reaches the
// provider.

const mock = startStripeMock();
afterAll(() => mock.stop());
beforeAll(async () => {
  if (mock.url !== "") await ready(mock.url);
}, 60_000);

const decodeObject = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown));

const withContracts = <A, E, R>(url: string, program: Effect.Effect<A, E, R>) =>
  program.pipe(Effect.provide([stripeContracts(settingsAt(url)), RuntimeContext.phantom]));

const contracts = Contracts;

/**
 * The mock behind a stand-in that keeps each credit note made, by its
 * `metadata[peal_key]`, and lists them back with their metadata, as the
 * provider does: the mock itself keeps nothing.
 */
const keepingNotes = async (upstream: string) => {
  const made: Array<string> = [];
  const server: Server = createServer((request, response) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      const path = request.url ?? "";
      void (async () => {
        const answered = await fetch(`${upstream}${path}`, {
          method: request.method ?? "GET",
          headers: {
            authorization: String(request.headers.authorization ?? ""),
            "content-type": "application/x-www-form-urlencoded",
          },
          ...(request.method === "GET" || request.method === "DELETE" ? {} : { body }),
        });
        let json = decodeObject(await answered.json());
        if (request.method === "POST" && path.startsWith("/v1/credit_notes")) {
          made.push(new URLSearchParams(body).get("metadata[peal_key]") ?? "");
        }
        // The mock's invoice took nothing and its refunds are fixtures: this one took 10,000, none refunded.
        if (request.method === "GET" && path.startsWith("/v1/invoices/")) {
          json = { ...json, amount_paid: 10_000, post_payment_credit_notes_amount: 0 };
        }
        if (request.method === "GET" && path.startsWith("/v1/refunds")) {
          json = { ...json, data: [] };
        }
        if (request.method === "GET" && path.startsWith("/v1/credit_notes")) {
          const listed = json["data"];
          const template = Array.isArray(listed) ? decodeObject(listed[0] ?? {}) : {};
          json = {
            ...json,
            data: made.map((key) => ({ ...template, metadata: { peal_key: key } })),
          };
        }
        response.statusCode = answered.status;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(json));
      })();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    made,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

describe.skipIf(mock.url === "")(
  "the contract functions' provider, against the payment mock",
  () => {
    it.effect("describes a subscription: its status, its period, its paid invoices", () =>
      withContracts(
        mock.url,
        Effect.gen(function* () {
          const provider = yield* contracts;
          const facts = yield* provider.describe({ subscriptionId: "sub_synthetic_1" });
          assert.isString(facts.status);
          assert.isString(facts.currency);
          assert.isBoolean(facts.business);
          assert.isArray(facts.invoices);
        }),
      ),
    );

    it.effect("sets its end with its period or on a day, and ends it at once", () =>
      withContracts(
        mock.url,
        Effect.gen(function* () {
          const provider = yield* contracts;
          const cancelAtPeriodEnd = yield* provider.cancelAt({
            subscriptionId: "sub_synthetic_1",
            at: null,
            idempotencyKey: "contract-synthetic-cancel",
          });
          assert.deepStrictEqual(cancelAtPeriodEnd, {});
          const cancelOnDay = yield* provider.cancelAt({
            subscriptionId: "sub_synthetic_1",
            at: DateTime.makeUnsafe("2027-02-15T00:00:00Z"),
            idempotencyKey: "contract-synthetic-cancel-on",
          });
          assert.deepStrictEqual(cancelOnDay, {});
          const ended = yield* provider.end({
            subscriptionId: "sub_synthetic_1",
            invoiceNow: true,
            idempotencyKey: "contract-synthetic-end",
          });
          assert.deepStrictEqual(ended, {});
        }),
      ),
    );

    it.effect("credits a paid invoice once per key, however often it is asked", () =>
      Effect.acquireUseRelease(
        Effect.promise(() => keepingNotes(mock.url)),
        (stand) =>
          withContracts(
            stand.url,
            Effect.gen(function* () {
              const provider = yield* contracts;
              const credit = {
                invoiceId: "in_synthetic_1",
                amount: 2_500,
                idempotencyKey: "contract-req-synthetic-1-credit-in_synthetic_1",
              };
              yield* provider.credit(credit);
              // The answer was lost: asked again under the same key.
              yield* provider.credit(credit);
              yield* provider.credit({
                ...credit,
                idempotencyKey: "contract-req-synthetic-2-credit-in_synthetic_1",
              });
              assert.deepStrictEqual(stand.made, [
                "contract-req-synthetic-1-credit-in_synthetic_1",
                "contract-req-synthetic-2-credit-in_synthetic_1",
              ]);
            }),
          ),
        (stand) => Effect.promise(() => stand.close()),
      ),
    );
  },
);

describe("the link emailed to a form's sender", () => {
  const links = RequestLinksLive(Redacted.make("synthetic-secret-for-the-links"));
  const requestId = ContractRequestId.make("0193b5c0-0000-7000-8000-000000000001");

  it.effect("names its request, and nothing else reads as one", () =>
    Effect.gen(function* () {
      const signer = yield* RequestLinks;
      const token = yield* signer.tokenOf(requestId);
      const valid = yield* signer.read(token);
      assert.deepStrictEqual(valid, Option.some(requestId));
      const forged = yield* signer.read(`${requestId}.forged`);
      assert.deepStrictEqual(forged, Option.none());
      const tampered = yield* signer.read(
        `${String(requestId).slice(0, -1)}2.${token.split(".")[1] ?? ""}`,
      );
      assert.deepStrictEqual(tampered, Option.none());
      const empty = yield* signer.read("");
      assert.deepStrictEqual(empty, Option.none());
    }).pipe(Effect.provide(links)),
  );
});
