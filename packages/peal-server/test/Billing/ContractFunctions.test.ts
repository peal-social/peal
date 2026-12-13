import { assert, describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { retentionPeriods } from "peal-contract/data-processing";
import { ContractRequestId } from "peal-domain-billing/Contract/ContractRequest.id";
import { unmatchedRetentionYears } from "peal-domain-billing/Contract/ForgetSender.command";
import { Holders } from "peal-domain-billing/Contract/Holders.external";
import { RequestMail } from "peal-domain-billing/Contract/RequestMail.external";
import { RecipientKey, SealedIdentity, senderSubject } from "peal-domain-billing/Contract/Sender";
import { InternalApi } from "peal-domain-billing/InternalApi.api";
import { MemberApi } from "peal-domain-billing/MemberApi.api";
import { member } from "peal-domain-shared/Actor";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { type ContractCall, memoryContracts } from "../../src/Billing/MemoryContracts.ts";
import { MemoryPayments } from "../../src/Billing/MemoryPayments.ts";
import { asMember, billingWorld, eventually, metered } from "./support.ts";

// The contract functions hosted: a member's cancellation and a form's
// request carried out against the provider in memory, which keeps each call
// it took. Synthetic ids and addresses only.

const payer = WorkspaceId.make("ws-contract-payer");
const inPerson = { _tag: "Session", secondFactor: false } as const;
const manager = member(
  payer,
  ["billing:read", "billing:manage"],
  "user-synthetic-contract",
  inPerson,
);

const world = (calls: Array<ContractCall>, acknowledged: Array<string>) =>
  billingWorld(
    MemoryPayments,
    metered,
    Layer.mergeAll(
      memoryContracts({ calls }),
      Holders.toLayer(
        Effect.succeed({ managedBy: () => Effect.succeed({ workspaceIds: [payer] }) }),
      ),
      RequestMail.toLayer(
        Effect.succeed({
          acknowledge: ({ outcome }) =>
            Effect.sync(() => void acknowledged.push(outcome)).pipe(Effect.as({})),
        }),
      ),
    ),
  );

const run = <A, E, R>(
  calls: Array<ContractCall>,
  acknowledged: Array<string>,
  effect: Effect.Effect<A, E, R>,
) => {
  const hosted = world(calls, acknowledged);
  return effect.pipe(
    Effect.scoped,
    Effect.provide([hosted, asMember(manager).pipe(Layer.provide(hosted))]),
  );
};

/** The paying workspace, subscribed per social account since the start of this month. */
const subscribed = Effect.gen(function* () {
  const internal = yield* InternalApi.Client;
  const now = yield* DateTime.now;
  yield* internal.AddWorkspace(
    { workspaceId: payer, customerId: payer },
    { consistency: "strong" },
  );
  yield* internal.RecordSubscription(
    {
      customerId: payer,
      subscriptionId: "sub_synthetic_contract",
      plan: "payAsYouGo",
      status: "active",
      occurredAt: DateTime.startOf(now, "month"),
      providerCustomerId: "cus_synthetic_contract",
      startedAt: DateTime.startOf(now, "month"),
    },
    { consistency: "strong" },
  );
});

describe("the contract functions, hosted", () => {
  it.live(
    "a member cancels in their session: the provider sets the end with the period, once, and the request reads applied",
    () => {
      const calls: Array<ContractCall> = [];
      return run(
        calls,
        [],
        Effect.gen(function* () {
          yield* subscribed;
          const client = yield* MemberApi.Client;
          const requestId = ContractRequestId.make("req-synthetic-hosted-1");
          const sent = yield* client.CancelContract(
            { requestId, customerId: payer, desiredAt: null },
            { commandId: "contract:hosted-1" },
          );
          // Sent again after a lost answer: the same request.
          const again = yield* client.CancelContract(
            { requestId, customerId: payer, desiredAt: null },
            { commandId: "contract:hosted-1" },
          );
          assert.strictEqual(
            DateTime.toEpochMillis(again.reply.receivedAt),
            DateTime.toEpochMillis(sent.reply.receivedAt),
          );
          const view = yield* eventually(
            client.ContractRequests.get(payer, { atLeast: [] }),
            (read) => read?.requests[requestId]?.status === "applied",
          );
          assert.strictEqual(view?.requests[requestId]?.status, "applied");
          assert.deepStrictEqual(calls, [
            {
              operation: "cancelAt",
              key: `contract-${requestId}-sub_synthetic_contract-period-end-cancel`,
            },
          ]);
        }),
      );
    },
  );

  it.live(
    "a form's request whose address manages the contract waits for its link, then applies as of when it came",
    () => {
      const calls: Array<ContractCall> = [];
      const acknowledged: Array<string> = [];
      return run(
        calls,
        acknowledged,
        Effect.gen(function* () {
          yield* subscribed;
          const internal = yield* InternalApi.Client;
          const requestId = ContractRequestId.make("req-synthetic-hosted-2");
          yield* internal.ReceiveRequest(
            {
              requestId,
              kind: "withdrawal",
              sender: {
                identity: SealedIdentity.plain(senderSubject(requestId), {
                  name: "Sam Synthetic",
                  email: "sam@example.com",
                  contract: null,
                }),
                locale: "en",
                recipient: RecipientKey.make("recipient-synthetic-hosted"),
              },
              desiredAt: null,
            },
            { commandId: `form:${requestId}` },
          );
          const waiting = yield* eventually(
            internal.RequestDetails({ requestId }),
            (details) => details?.phase === "awaitingConfirmation",
          );
          assert.strictEqual(waiting?.email, "sam@example.com");
          yield* eventually(
            Effect.sync(() => acknowledged.length),
            (count) => count > 0,
          );
          assert.deepStrictEqual(acknowledged, ["confirm"]);
          yield* internal.ConfirmRequest(
            { requestId, customerId: payer },
            { commandId: `confirm:${requestId}` },
          );
          const done = yield* eventually(
            internal.RequestDetails({ requestId }),
            (details) => details?.phase === "applied",
          );
          assert.strictEqual(done?.phase, "applied");
          // Per-social-account pricing: ended at once, its usage invoiced, nothing paid ahead refunded.
          assert.deepStrictEqual(calls, [
            {
              operation: "end",
              key: `contract-${requestId}-sub_synthetic_contract-invoice-end`,
            },
          ]);
          yield* eventually(
            Effect.sync(() => acknowledged.length),
            (count) => count > 1,
          );
          assert.deepStrictEqual(acknowledged, ["confirm", "withdrawn"]);
        }),
      );
    },
  );

  it.live("one address is sent five acknowledgements a day at most, whoever sends the form", () => {
    const acknowledged: Array<string> = [];
    return run(
      [],
      acknowledged,
      Effect.gen(function* () {
        const internal = yield* InternalApi.Client;
        const recipient = RecipientKey.make("recipient-synthetic-flood");
        // The address manages no contract here: each request waits for staff, and says so once.
        const sent = yield* Effect.forEach(
          ["a", "b", "c", "d", "e", "f"],
          (suffix) =>
            Effect.gen(function* () {
              const requestId = ContractRequestId.make(`req-synthetic-flood-${suffix}`);
              yield* internal.ReceiveRequest(
                {
                  requestId,
                  kind: "cancellation",
                  sender: {
                    identity: SealedIdentity.plain(senderSubject(requestId), {
                      name: "Sam Synthetic",
                      email: "sam@example.com",
                      contract: null,
                    }),
                    locale: "en",
                    recipient,
                  },
                  desiredAt: null,
                },
                { commandId: `form:${requestId}` },
              );

              return requestId;
            }),
          { concurrency: 1 },
        );
        yield* Effect.forEach(
          sent,
          (requestId) =>
            eventually(
              internal.RequestDetails({ requestId }),
              (details) =>
                details?.phase === "awaitingConfirmation" || details?.phase === "leftToStaff",
            ),
          { concurrency: 1 },
        );
        yield* eventually(
          Effect.sync(() => acknowledged.length),
          (count) => count >= 5,
        );
        yield* Effect.sleep("200 millis");
        assert.strictEqual(acknowledged.length, 5);
      }),
    );
  });
});

describe("what a form's sender wrote", () => {
  it("is kept as long as the data-processing registry says, which the privacy policy shows", () => {
    assert.deepStrictEqual(retentionPeriods.contracts, { years: unmatchedRetentionYears });
  });
});
