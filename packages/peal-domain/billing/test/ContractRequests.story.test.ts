import * as Domain from "@alchemy.run/domain";
import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { member, staff } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { PersonRequired } from "peal-domain-shared/PersonRequired.rejection";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ApplyRequest } from "../src/Contract/ApplyRequest.command.ts";
import { ConfirmationAwaited } from "../src/Contract/AwaitConfirmation.command.ts";
import { CancelContract } from "../src/Contract/CancelContract.command.ts";
import { AcknowledgementClaimed } from "../src/Contract/ClaimAcknowledgement.command.ts";
import { CloseRequest, RequestClosed } from "../src/Contract/CloseRequest.command.ts";
import { ConfirmationExpired, ConfirmRequest } from "../src/Contract/ConfirmRequest.command.ts";
import { ContractRequest } from "../src/Contract/ContractRequest.aggregate.ts";
import { ContractRequestId } from "../src/Contract/ContractRequest.id.ts";
import { ContractRequests } from "../src/Contract/ContractRequests.view.ts";
import { ContractRefused, Contracts, CreditRefused } from "../src/Contract/Contracts.external.ts";
import { RequestDecided, RequestRefused } from "../src/Contract/DecideRequest.command.ts";
import { DesiredDayTooFar } from "../src/Contract/DesiredDayTooFar.rejection.ts";
import { ForgetSender, SenderForgotten } from "../src/Contract/ForgetSender.command.ts";
import { Holders } from "../src/Contract/Holders.external.ts";
import { LeaveToStaff, RequestLeftToStaff } from "../src/Contract/LeaveToStaff.command.ts";
import { OpenRequests } from "../src/Contract/OpenRequests.view.ts";
import { ForeignSeal, ReceiveRequest } from "../src/Contract/ReceiveRequest.command.ts";
import { Recipient } from "../src/Contract/Recipient.aggregate.ts";
import { RecordApplied, RequestApplied } from "../src/Contract/RecordApplied.command.ts";
import { ReleaseSender, SenderReleased } from "../src/Contract/ReleaseSender.command.ts";
import type { ContractFacts } from "../src/Contract/Request.ts";
import { RequestDetails } from "../src/Contract/RequestDetails.query.ts";
import { RequestMail } from "../src/Contract/RequestMail.external.ts";
import { RequestNotFound } from "../src/Contract/RequestNotFound.rejection.ts";
import { RequestNotOpen } from "../src/Contract/RequestNotOpen.rejection.ts";
import { RequestReceived } from "../src/Contract/RequestReceived.event.ts";
import { RequestTied } from "../src/Contract/RequestTied.event.ts";
import type { Sender } from "../src/Contract/Sender.ts";
import { RecipientKey, SealedIdentity, senderSubject } from "../src/Contract/Sender.ts";
import { Senders } from "../src/Contract/Senders.query.ts";
import { TiedSenders } from "../src/Contract/TiedSenders.view.ts";
import { WithdrawContract } from "../src/Contract/WithdrawContract.command.ts";
import { CreditProblem } from "../src/CreditProblem/CreditProblem.aggregate.ts";
import { CreditProblemRecorded } from "../src/CreditProblem/RecordCreditProblem.command.ts";
import { CurrentTerms } from "../src/CurrentTerms.context.ts";
import { BillingOff } from "../src/Customer/BillingOff.rejection.ts";
import { Customer } from "../src/Customer/Customer.aggregate.ts";
import {
  CustomerOpened,
  WorkspaceAdded,
  WorkspaceBilled,
} from "../src/Workspace/AddWorkspace.command.ts";
import {
  at,
  customer,
  metered,
  payer,
  payerWorkspace,
  second,
  secondWorkspace,
  story,
  subscription,
  told,
  unmetered,
} from "./fixtures.ts";

// The contract functions: cancelling a contract and withdrawing from it,
// from a member's session or from the form anyone reaches, decided once on
// what the payment provider says and carried out under keys made from the
// request. Synthetic ids and addresses only.

const requestId = ContractRequestId.make("req-synthetic-1");
const request = ContractRequest.ref(requestId);
const inPerson = member(payer, ["billing:read", "billing:manage"], "user-1", {
  _tag: "Session",
  secondFactor: false,
});
const identity = { name: "Sam Synthetic", email: "sam@example.com", contract: null };
const subject = senderSubject(requestId);
const recipientKey = RecipientKey.make("recipient-synthetic-sam");
const recipient = Recipient.ref(recipientKey);
// As the form's route sends it, and as the model keeps it, sealed under the request's key.
const sender: Sender = {
  identity: SealedIdentity.plain(subject, identity),
  locale: "fr",
  recipient: recipientKey,
};
const sealedSender: Sender = {
  ...sender,
  identity: Domain.sealedInTest(SealedIdentity, subject, identity),
};
const claimed = (outcome: string, iso: string) =>
  AcknowledgementClaimed.make({ claim: `${requestId}:${outcome}`, at: at(iso) });

/** The customer paying as `payer`, with one subscription. */
const subscribed = (
  status: Parameters<typeof subscription>[0] = "active",
  plan: Parameters<typeof subscription>[1] = "payAsYouGo",
  started = "2026-11-01T00:00:00Z",
) =>
  [
    Story.given(
      customer,
      CustomerOpened.make(),
      WorkspaceAdded.make({ workspaceId: payer }),
      subscription(status, plan, "sub_synthetic_1", started),
    ),
    Story.given(payerWorkspace, WorkspaceBilled.make({ customerId: payer })),
  ] as const;

/** A subscription as the provider describes it: active in November, nothing set to end, nothing paid. */
const facts = (over: Partial<ContractFacts> = {}): ContractFacts => ({
  status: "active",
  startedAt: at("2026-11-01T00:00:00Z"),
  currentPeriodStart: at("2026-11-01T00:00:00Z"),
  currentPeriodEnd: at("2026-12-01T00:00:00Z"),
  cancelAtPeriodEnd: false,
  cancelAt: null,
  endedAt: null,
  business: false,
  currency: "usd",
  invoices: [],
  ...over,
});

const received = (over: Partial<ConstructorParameters<typeof RequestReceived>[0]> = {}) =>
  RequestReceived.make({
    kind: "cancellation",
    channel: "session",
    customerId: payer,
    by: UserId.make("user-1"),
    receivedAt: at("2026-11-20T10:00:00Z"),
    desiredAt: null,
    sender: null,
    ...over,
  });

const decided = (over: Partial<ConstructorParameters<typeof RequestDecided>[0]> = {}) =>
  RequestDecided.make({
    customerId: payer,
    kind: "cancellation",
    subscriptionId: "sub_synthetic_1",
    plan: "payAsYouGo",
    ending: "atPeriodEnd",
    endsAt: at("2026-12-01T00:00:00Z"),
    credits: [],
    currency: "usd",
    invoiceNow: false,
    ...over,
  });

const member_ = [
  Story.provide(CurrentTerms, metered),
  Story.provide(CurrentActor, inPerson),
  Story.clock("2026-11-20T10:00:00Z"),
] as const;

describe("cancelling in a member's session", () => {
  it.effect(
    "ends the contract with the period paid for, and the members who manage billing are told",
    () => {
      told.length = 0;
      return story(
        ...subscribed(),
        ...member_,
        Story.when(CancelContract.make({ requestId, customerId: payer, desiredAt: null })),
        Story.then(request, received()),
        Story.replied({ receivedAt: at("2026-11-20T10:00:00Z") }),
        Story.call(Contracts.describe, { subscriptionId: "sub_synthetic_1" }),
        Story.succeed(Contracts.describe, facts()),
        Story.then(request, decided()),
        Story.call(Contracts.cancelAt, {
          subscriptionId: "sub_synthetic_1",
          at: null,
          idempotencyKey: "contract-req-synthetic-1-sub_synthetic_1-period-end-cancel",
        }),
        Story.succeed(Contracts.cancelAt, {}),
        Story.then(
          request,
          RequestApplied.make({
            customerId: payer,
            kind: "cancellation",
            plan: "payAsYouGo",
            effectiveAt: at("2026-12-01T00:00:00Z"),
            refunded: null,
          }),
        ),
        Story.view(ContractRequests, customer, (v) => {
          const line = v.requests[requestId];
          assert.strictEqual(line?.status, "applied");
          assert.strictEqual(line?.endsAt?.toString(), at("2026-12-01T00:00:00Z").toString());
        }),
        Story.view(OpenRequests, "open", { requests: {} }),
      ).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            const cancelled = told.find((fact) => fact._tag === "SubscriptionCancelled");
            assert.strictEqual(cancelled?.workspaceId, payer);
            assert.strictEqual(
              cancelled?._tag === "SubscriptionCancelled" ? cancelled.plan : null,
              "payAsYouGo",
            );
          }),
        ),
      );
    },
  );

  it.effect("a later day asked ends it that day; a day more than 400 days ahead is refused", () =>
    story(
      ...subscribed(),
      ...member_,
      Story.when(
        CancelContract.make({
          requestId,
          customerId: payer,
          desiredAt: at("2028-01-01T00:00:00Z"),
        }),
      ),
      Story.rejected(DesiredDayTooFar.make({ horizonDays: 400 })),
      Story.when(
        CancelContract.make({
          requestId,
          customerId: payer,
          desiredAt: at("2027-02-15T00:00:00Z"),
        }),
      ),
      Story.then(request, received({ desiredAt: at("2027-02-15T00:00:00Z") })),
      Story.call(Contracts.describe, { subscriptionId: "sub_synthetic_1" }),
      Story.succeed(Contracts.describe, facts()),
      Story.then(request, decided({ ending: "onDate", endsAt: at("2027-02-15T00:00:00Z") })),
      Story.call(Contracts.cancelAt, {
        at: at("2027-02-15T00:00:00Z"),
        idempotencyKey: "contract-req-synthetic-1-sub_synthetic_1-1802649600-cancel",
      }),
      Story.succeed(Contracts.cancelAt, {}),
      Story.then(
        request,
        RequestApplied.make({
          customerId: payer,
          kind: "cancellation",
          plan: "payAsYouGo",
          effectiveAt: at("2027-02-15T00:00:00Z"),
          refunded: null,
        }),
      ),
    ),
  );

  it.effect("a trial ends at once, and nothing is charged", () =>
    story(
      ...subscribed("trialing"),
      ...member_,
      Story.when(CancelContract.make({ requestId, customerId: payer, desiredAt: null })),
      Story.then(request, received()),
      Story.call(Contracts.describe, {}),
      Story.succeed(Contracts.describe, facts({ status: "trialing" })),
      Story.then(request, decided({ ending: "now", endsAt: at("2026-11-20T10:00:00Z") })),
      Story.call(Contracts.end, {
        subscriptionId: "sub_synthetic_1",
        invoiceNow: false,
        idempotencyKey: "contract-req-synthetic-1-sub_synthetic_1-no-invoice-end",
      }),
      Story.succeed(Contracts.end, {}),
      Story.then(
        request,
        RequestApplied.make({
          customerId: payer,
          kind: "cancellation",
          plan: "payAsYouGo",
          effectiveAt: at("2026-11-20T10:00:00Z"),
          refunded: null,
        }),
      ),
    ),
  );

  it.effect("a subscription already set to end has nothing to cancel", () =>
    story(
      ...subscribed(),
      ...member_,
      Story.when(CancelContract.make({ requestId, customerId: payer, desiredAt: null })),
      Story.then(request, received()),
      Story.call(Contracts.describe, {}),
      Story.succeed(Contracts.describe, facts({ cancelAtPeriodEnd: true })),
      Story.then(
        request,
        RequestRefused.make({
          customerId: payer,
          kind: "cancellation",
          refusal: "nothingToCancel",
        }),
      ),
      Story.view(ContractRequests, customer, (v) =>
        assert.strictEqual(v.requests[requestId]?.refusal, "nothingToCancel"),
      ),
    ),
  );

  it.effect(
    "a customer with no subscription has nothing to cancel, and the provider is not asked",
    () =>
      story(
        Story.given(customer, CustomerOpened.make(), WorkspaceAdded.make({ workspaceId: payer })),
        ...member_,
        Story.when(CancelContract.make({ requestId, customerId: payer, desiredAt: null })),
        Story.then(request, received()),
        Story.then(
          request,
          RequestRefused.make({
            customerId: payer,
            kind: "cancellation",
            refusal: "nothingToCancel",
          }),
        ),
      ),
  );

  it.effect("the provider refusing to set the end leaves it to staff", () =>
    story(
      ...subscribed(),
      ...member_,
      Story.when(CancelContract.make({ requestId, customerId: payer, desiredAt: null })),
      Story.then(request, received()),
      Story.call(Contracts.describe, {}),
      Story.succeed(Contracts.describe, facts()),
      Story.then(request, decided()),
      Story.call(Contracts.cancelAt, {}),
      Story.fail(Contracts.cancelAt, ContractRefused.make({ code: "resource_missing" })),
      Story.then(request, RequestLeftToStaff.make({ why: "providerRefused", customerId: payer })),
      Story.view(OpenRequests, "open", (v) =>
        assert.strictEqual(v.requests[requestId]?.waiting, "staff"),
      ),
    ),
  );

  it.effect(
    "staff re-tying a refused request to another customer uses a distinct idempotency key, while replaying the same decision reuses the same key",
    () => {
      const otherCustomer = Customer.ref(second);
      return story(
        ...subscribed(),
        Story.given(
          otherCustomer,
          CustomerOpened.make(),
          WorkspaceAdded.make({ workspaceId: second }),
          subscription("active", "payAsYouGo", "sub_synthetic_2", "2026-11-01T00:00:00Z"),
        ),
        Story.given(secondWorkspace, WorkspaceBilled.make({ customerId: second })),
        ...member_,
        Story.when(CancelContract.make({ requestId, customerId: payer, desiredAt: null })),
        Story.then(request, received()),
        Story.call(Contracts.describe, { subscriptionId: "sub_synthetic_1" }),
        Story.succeed(Contracts.describe, facts()),
        Story.then(request, decided()),
        Story.call(Contracts.cancelAt, {
          subscriptionId: "sub_synthetic_1",
          at: null,
          idempotencyKey: "contract-req-synthetic-1-sub_synthetic_1-period-end-cancel",
        }),
        Story.fail(Contracts.cancelAt, ContractRefused.make({ code: "resource_missing" })),
        Story.then(request, RequestLeftToStaff.make({ why: "providerRefused", customerId: payer })),
        // Re-applying to the same customer replays the exact decision under the identical key.
        Story.provide(CurrentActor, staff("staff-1")),
        Story.when(
          ApplyRequest.make({ requestId, customerId: payer, reason: "Retry same subscription" }),
        ),
        Story.then(
          request,
          RequestTied.make({
            customerId: payer,
            kind: "cancellation",
            receivedAt: at("2026-11-20T10:00:00Z"),
            by: "staff",
            staffId: "staff-1",
            reason: "Retry same subscription",
          }),
        ),
        Story.call(Contracts.describe, { subscriptionId: "sub_synthetic_1" }),
        Story.succeed(Contracts.describe, facts()),
        Story.then(request, decided()),
        Story.call(Contracts.cancelAt, {
          subscriptionId: "sub_synthetic_1",
          at: null,
          idempotencyKey: "contract-req-synthetic-1-sub_synthetic_1-period-end-cancel",
        }),
        Story.fail(Contracts.cancelAt, ContractRefused.make({ code: "resource_missing" })),
        Story.then(request, RequestLeftToStaff.make({ why: "providerRefused", customerId: payer })),
        // Re-tying to a different customer decides anew and uses a distinct key for the new subscription.
        Story.when(
          ApplyRequest.make({
            requestId,
            customerId: second,
            reason: "Tied to the workspace with the active subscription",
          }),
        ),
        Story.then(
          request,
          RequestTied.make({
            customerId: second,
            kind: "cancellation",
            receivedAt: at("2026-11-20T10:00:00Z"),
            by: "staff",
            staffId: "staff-1",
            reason: "Tied to the workspace with the active subscription",
          }),
        ),
        Story.call(Contracts.describe, { subscriptionId: "sub_synthetic_2" }),
        Story.succeed(Contracts.describe, facts()),
        Story.then(request, decided({ customerId: second, subscriptionId: "sub_synthetic_2" })),
        Story.call(Contracts.cancelAt, {
          subscriptionId: "sub_synthetic_2",
          at: null,
          idempotencyKey: "contract-req-synthetic-1-sub_synthetic_2-period-end-cancel",
        }),
        Story.succeed(Contracts.cancelAt, {}),
        Story.then(
          request,
          RequestApplied.make({
            customerId: second,
            kind: "cancellation",
            plan: "payAsYouGo",
            effectiveAt: at("2026-12-01T00:00:00Z"),
            refunded: null,
          }),
        ),
      );
    },
  );

  it.effect("the same request sent again records nothing and answers the same", () =>
    story(
      Story.given(request, received()),
      ...member_,
      Story.when(CancelContract.make({ requestId, customerId: payer, desiredAt: null })),
      Story.then(request),
      Story.replied({ receivedAt: at("2026-11-20T10:00:00Z") }),
    ),
  );

  it.effect("only a member with billing:manage, in their own session, on a server that bills", () =>
    story(
      Story.provide(CurrentTerms, metered),
      Story.provide(
        CurrentActor,
        member(payer, ["billing:read"], "user-1", { _tag: "Session", secondFactor: false }),
      ),
      Story.when(CancelContract.make({ requestId, customerId: payer, desiredAt: null })),
      Story.rejected(MissingPermission.make({ permission: "billing:manage" })),
      Story.provide(
        CurrentActor,
        member(payer, ["billing:manage"], "user-1", { _tag: "ApiKey", keyId: "key-1" }),
      ),
      Story.when(WithdrawContract.make({ requestId, customerId: payer })),
      Story.rejected(PersonRequired.make()),
      Story.provide(
        CurrentActor,
        member(payer, ["billing:manage"], "user-1", {
          _tag: "Session",
          secondFactor: false,
          impersonatedBy: UserId.make("staff-1"),
        }),
      ),
      Story.when(CancelContract.make({ requestId, customerId: payer, desiredAt: null })),
      Story.rejected(PersonRequired.make()),
      Story.provide(CurrentActor, inPerson),
      Story.provide(CurrentTerms, unmetered),
      Story.when(CancelContract.make({ requestId, customerId: payer, desiredAt: null })),
      Story.rejected(BillingOff.make()),
    ),
  );
});

describe("withdrawing in a member's session", () => {
  const withdrawal = (receivedAt: string) =>
    received({ kind: "withdrawal", receivedAt: at(receivedAt) });

  it.effect(
    "ends the contract at once and refunds the part of the period not supplied, to the millisecond",
    () =>
      story(
        ...subscribed("active", "pro", "2026-11-10T00:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.provide(CurrentActor, inPerson),
        Story.clock("2026-11-15T00:00:00Z"),
        Story.when(WithdrawContract.make({ requestId, customerId: payer })),
        Story.then(request, withdrawal("2026-11-15T00:00:00Z")),
        Story.call(Contracts.describe, {}),
        Story.succeed(
          Contracts.describe,
          facts({
            startedAt: at("2026-11-10T00:00:00Z"),
            currentPeriodStart: at("2026-11-10T00:00:00Z"),
            currentPeriodEnd: at("2026-12-10T00:00:00Z"),
            invoices: [
              {
                invoiceId: "in_synthetic_1",
                paid: 3_000,
                currency: "usd",
                lines: [
                  {
                    amount: 2_500,
                    start: at("2026-11-10T00:00:00Z"),
                    end: at("2026-12-10T00:00:00Z"),
                  },
                ],
              },
            ],
          }),
        ),
        // 25 of the 30 days were not supplied: 2,500 of the 3,000 paid.
        Story.then(
          request,
          decided({
            kind: "withdrawal",
            plan: "pro",
            ending: null,
            endsAt: at("2026-11-15T00:00:00Z"),
            credits: [{ invoiceId: "in_synthetic_1", amount: 2_500 }],
          }),
        ),
        Story.call(Contracts.credit, {
          invoiceId: "in_synthetic_1",
          amount: 2_500,
          idempotencyKey: "credit-sub_synthetic_1-in_synthetic_1",
        }),
        Story.succeed(Contracts.credit, { credited: 2_500 }),
        Story.call(Contracts.end, {
          invoiceNow: false,
          idempotencyKey: "contract-req-synthetic-1-sub_synthetic_1-no-invoice-end",
        }),
        Story.succeed(Contracts.end, {}),
        Story.then(
          request,
          RequestApplied.make({
            customerId: payer,
            kind: "withdrawal",
            plan: "pro",
            effectiveAt: at("2026-11-15T00:00:00Z"),
            refunded: { amount: 2500, currency: "usd" },
          }),
        ),
      ),
  );

  it.effect(
    "an invoice credited already for the subscription credits nothing more: the request records what the provider credited",
    () =>
      story(
        ...subscribed("active", "pro", "2026-11-10T00:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.provide(CurrentActor, inPerson),
        Story.clock("2026-11-15T00:00:00Z"),
        Story.when(WithdrawContract.make({ requestId, customerId: payer })),
        Story.then(request, withdrawal("2026-11-15T00:00:00Z")),
        Story.call(Contracts.describe, {}),
        Story.succeed(
          Contracts.describe,
          facts({
            startedAt: at("2026-11-10T00:00:00Z"),
            currentPeriodStart: at("2026-11-10T00:00:00Z"),
            currentPeriodEnd: at("2026-12-10T00:00:00Z"),
            invoices: [
              {
                invoiceId: "in_synthetic_1",
                paid: 3_000,
                currency: "usd",
                lines: [
                  {
                    amount: 2_500,
                    start: at("2026-11-10T00:00:00Z"),
                    end: at("2026-12-10T00:00:00Z"),
                  },
                ],
              },
            ],
          }),
        ),
        Story.then(
          request,
          decided({
            kind: "withdrawal",
            plan: "pro",
            ending: null,
            endsAt: at("2026-11-15T00:00:00Z"),
            credits: [{ invoiceId: "in_synthetic_1", amount: 2_500 }],
          }),
        ),
        // An earlier request on this subscription credited the invoice under the same key.
        Story.call(Contracts.credit, {
          invoiceId: "in_synthetic_1",
          amount: 2_500,
          idempotencyKey: "credit-sub_synthetic_1-in_synthetic_1",
        }),
        Story.succeed(Contracts.credit, { credited: 0 }),
        Story.call(Contracts.end, {}),
        Story.succeed(Contracts.end, {}),
        Story.then(
          request,
          RequestApplied.make({
            customerId: payer,
            kind: "withdrawal",
            plan: "pro",
            effectiveAt: at("2026-11-15T00:00:00Z"),
            refunded: null,
          }),
        ),
      ),
  );

  it.effect(
    "per-social-account pricing refunds nothing paid ahead: its usage to then is invoiced as it ends",
    () =>
      story(
        ...subscribed(),
        Story.provide(CurrentTerms, metered),
        Story.provide(CurrentActor, inPerson),
        Story.clock("2026-11-05T00:00:00Z"),
        Story.when(WithdrawContract.make({ requestId, customerId: payer })),
        Story.then(request, withdrawal("2026-11-05T00:00:00Z")),
        Story.call(Contracts.describe, {}),
        Story.succeed(Contracts.describe, facts()),
        Story.then(
          request,
          decided({
            kind: "withdrawal",
            ending: null,
            endsAt: at("2026-11-05T00:00:00Z"),
            invoiceNow: true,
          }),
        ),
        Story.call(Contracts.end, { invoiceNow: true }),
        Story.succeed(Contracts.end, {}),
        Story.then(
          request,
          RequestApplied.make({
            customerId: payer,
            kind: "withdrawal",
            plan: "payAsYouGo",
            effectiveAt: at("2026-11-05T00:00:00Z"),
            refunded: null,
          }),
        ),
      ),
  );

  it.effect("14 days after the contract started, it is too late", () =>
    story(
      ...subscribed(),
      Story.provide(CurrentTerms, metered),
      Story.provide(CurrentActor, inPerson),
      Story.clock("2026-11-15T00:00:00Z"),
      Story.when(WithdrawContract.make({ requestId, customerId: payer })),
      Story.then(request, withdrawal("2026-11-15T00:00:00Z")),
      Story.call(Contracts.describe, {}),
      Story.succeed(Contracts.describe, facts()),
      Story.then(
        request,
        RequestRefused.make({ customerId: payer, kind: "withdrawal", refusal: "expired" }),
      ),
    ),
  );

  it.effect("a business with a verified VAT number has no right to withdraw", () =>
    story(
      ...subscribed(),
      Story.provide(CurrentTerms, metered),
      Story.provide(CurrentActor, inPerson),
      Story.clock("2026-11-05T00:00:00Z"),
      Story.when(WithdrawContract.make({ requestId, customerId: payer })),
      Story.then(request, withdrawal("2026-11-05T00:00:00Z")),
      Story.call(Contracts.describe, {}),
      Story.succeed(Contracts.describe, facts({ business: true })),
      Story.then(
        request,
        RequestRefused.make({ customerId: payer, kind: "withdrawal", refusal: "business" }),
      ),
    ),
  );

  it.effect(
    "a credit the provider refuses is left to staff as a credit problem, and the rest goes on",
    () =>
      story(
        ...subscribed("active", "pro", "2026-11-10T00:00:00Z"),
        Story.provide(CurrentTerms, metered),
        Story.provide(CurrentActor, inPerson),
        Story.clock("2026-11-15T00:00:00Z"),
        Story.when(WithdrawContract.make({ requestId, customerId: payer })),
        Story.then(request, withdrawal("2026-11-15T00:00:00Z")),
        Story.call(Contracts.describe, {}),
        Story.succeed(
          Contracts.describe,
          facts({
            startedAt: at("2026-11-10T00:00:00Z"),
            invoices: [
              {
                invoiceId: "in_synthetic_1",
                paid: 3_000,
                currency: "usd",
                lines: [
                  {
                    amount: 3_000,
                    start: at("2026-11-10T00:00:00Z"),
                    end: at("2026-12-10T00:00:00Z"),
                  },
                ],
              },
            ],
          }),
        ),
        Story.then(
          request,
          decided({
            kind: "withdrawal",
            plan: "pro",
            ending: null,
            endsAt: at("2026-11-15T00:00:00Z"),
            credits: [{ invoiceId: "in_synthetic_1", amount: 2_500 }],
          }),
        ),
        Story.call(Contracts.credit, {}),
        Story.fail(Contracts.credit, CreditRefused.make({ code: "charge_disputed" })),
        Story.then(
          CreditProblem.ref("credit:req-synthetic-1:in_synthetic_1"),
          CreditProblemRecorded.make({
            kind: "creditRefused",
            amount: 2500,
            currency: "usd",
            code: "charge_disputed",
            reference: "in_synthetic_1",
          }),
        ),
        Story.call(Contracts.end, {}),
        Story.succeed(Contracts.end, {}),
        Story.then(
          request,
          RequestApplied.make({
            customerId: payer,
            kind: "withdrawal",
            plan: "pro",
            effectiveAt: at("2026-11-15T00:00:00Z"),
            refunded: null,
          }),
        ),
      ),
  );

  it.effect(
    "decided once: a try taken up again carries the same decision out, whatever the provider says since",
    () =>
      story(
        Story.given(
          request,
          received({ kind: "withdrawal", receivedAt: at("2026-11-15T00:00:00Z") }),
          decided({
            kind: "withdrawal",
            plan: "pro",
            ending: null,
            endsAt: at("2026-11-15T00:00:00Z"),
            credits: [{ invoiceId: "in_synthetic_1", amount: 2_500 }],
          }),
          RequestLeftToStaff.make({ why: "providerRefused", customerId: payer }),
        ),
        ...subscribed("active", "pro", "2026-11-10T00:00:00Z"),
        Story.provide(CurrentActor, staff("staff-1")),
        Story.clock("2026-11-20T00:00:00Z"),
        Story.when(
          ApplyRequest.make({ requestId, customerId: payer, reason: "The provider answers again" }),
        ),
        Story.then(
          request,
          RequestTied.make({
            customerId: payer,
            kind: "withdrawal",
            receivedAt: at("2026-11-15T00:00:00Z"),
            by: "staff",
            staffId: "staff-1",
            reason: "The provider answers again",
          }),
        ),
        Story.call(Contracts.describe, {}),
        // Five more days were supplied since: the refund still counts from the statement.
        Story.succeed(Contracts.describe, facts({ startedAt: at("2026-11-10T00:00:00Z") })),
        Story.then(
          request,
          decided({
            kind: "withdrawal",
            plan: "pro",
            ending: null,
            endsAt: at("2026-11-15T00:00:00Z"),
            credits: [{ invoiceId: "in_synthetic_1", amount: 2_500 }],
          }),
        ),
        Story.call(Contracts.credit, {
          amount: 2_500,
          idempotencyKey: "credit-sub_synthetic_1-in_synthetic_1",
        }),
        Story.succeed(Contracts.credit, { credited: 2_500 }),
        Story.call(Contracts.end, {}),
        Story.succeed(Contracts.end, {}),
        Story.then(
          request,
          RequestApplied.make({
            customerId: payer,
            kind: "withdrawal",
            plan: "pro",
            effectiveAt: at("2026-11-15T00:00:00Z"),
            refunded: { amount: 2500, currency: "usd" },
          }),
        ),
      ),
  );
});

describe("a request from the form", () => {
  const form = (kind: "cancellation" | "withdrawal" = "cancellation") =>
    ReceiveRequest.make({ requestId, kind, sender, desiredAt: null });
  const fromForm = received({ channel: "form", customerId: null, by: null, sender: sealedSender });

  it.effect(
    "an address that manages a contract applies it through the link emailed there, as of when it came",
    () =>
      story(
        ...subscribed(),
        Story.provide(CurrentTerms, metered),
        Story.clock("2026-11-20T10:00:00Z"),
        Story.when(form()),
        Story.then(request, fromForm),
        Story.replied({ receivedAt: at("2026-11-20T10:00:00Z") }),
        Story.call(Holders.managedBy, { email: "sam@example.com" }),
        Story.succeed(Holders.managedBy, { workspaceIds: [payer] }),
        Story.then(request, ConfirmationAwaited.make({ until: at("2026-12-20T10:00:00Z") })),
        Story.call(RequestMail.acknowledge, {
          requestId,
          outcome: "confirm",
          receivedAt: at("2026-11-20T10:00:00Z"),
          sender: { ...identity, locale: "fr" },
        }),
        Story.succeed(RequestMail.acknowledge, {}),
        Story.then(recipient, claimed("confirm", "2026-11-20T10:00:00Z")),
        Story.view(OpenRequests, "open", (v) =>
          assert.strictEqual(v.requests[requestId]?.waiting, "link"),
        ),
        // The plan renews on the 1st; the link is followed on the 3rd.
        Story.clock("2026-12-03T09:00:00Z"),
        Story.when(ConfirmRequest.make({ requestId, customerId: payer })),
        Story.then(
          request,
          RequestTied.make({
            customerId: payer,
            kind: "cancellation",
            receivedAt: at("2026-11-20T10:00:00Z"),
            by: "confirmation",
            staffId: null,
            reason: null,
          }),
        ),
        Story.call(Contracts.describe, {}),
        Story.succeed(
          Contracts.describe,
          facts({
            currentPeriodStart: at("2026-12-01T00:00:00Z"),
            currentPeriodEnd: at("2027-01-01T00:00:00Z"),
            invoices: [
              {
                invoiceId: "in_synthetic_2",
                paid: 1_200,
                currency: "usd",
                lines: [
                  {
                    amount: 1_000,
                    start: at("2026-12-01T00:00:00Z"),
                    end: at("2027-01-01T00:00:00Z"),
                  },
                ],
              },
            ],
          }),
        ),
        // The renewal it should have stopped goes back, and the plan ends now.
        Story.then(
          request,
          decided({
            ending: "now",
            endsAt: at("2026-12-03T09:00:00Z"),
            credits: [{ invoiceId: "in_synthetic_2", amount: 1_200 }],
          }),
        ),
        Story.call(Contracts.credit, {
          invoiceId: "in_synthetic_2",
          amount: 1_200,
          idempotencyKey: "credit-sub_synthetic_1-in_synthetic_2",
        }),
        Story.succeed(Contracts.credit, { credited: 1_200 }),
        Story.call(Contracts.end, {}),
        Story.succeed(Contracts.end, {}),
        Story.then(
          request,
          RequestApplied.make({
            customerId: payer,
            kind: "cancellation",
            plan: "payAsYouGo",
            effectiveAt: at("2026-12-03T09:00:00Z"),
            refunded: { amount: 1200, currency: "usd" },
          }),
        ),
        Story.call(RequestMail.acknowledge, {
          outcome: "cancelled",
          refunded: { amount: 1_200, currency: "usd" },
        }),
        Story.succeed(RequestMail.acknowledge, {}),
        Story.then(recipient, claimed("cancelled", "2026-12-03T09:00:00Z")),
        Story.query(RequestDetails, { requestId }, { phase: "applied", email: "sam@example.com" }),
        Story.when(ConfirmRequest.make({ requestId, customerId: payer })),
        Story.rejected(RequestNotOpen.make({ phase: "applied" })),
      ),
  );

  it.effect(
    "a reason to wait for staff that comes once the link was followed changes nothing: the request carried out is recorded applied",
    () => {
      const tied = RequestTied.make({
        customerId: payer,
        kind: "cancellation",
        receivedAt: at("2026-11-20T10:00:00Z"),
        by: "confirmation",
        staffId: null,
        reason: null,
      });
      return story(
        Story.given(
          request,
          fromForm,
          ConfirmationAwaited.make({ until: at("2026-12-20T10:00:00Z") }),
          tied,
        ),
        Story.clock("2026-11-21T10:00:00Z"),
        // The link's acknowledgement, withheld, and the link's end, both told late.
        Story.when(LeaveToStaff.make({ requestId, why: "withheld" })),
        Story.then(request),
        Story.given(request, decided()),
        Story.when(LeaveToStaff.make({ requestId, why: "unconfirmed" })),
        Story.then(request),
        // What the payment provider was asked is recorded.
        Story.when(RecordApplied.make({ requestId, refunded: null })),
        Story.then(
          request,
          RequestApplied.make({
            customerId: payer,
            kind: "cancellation",
            plan: "payAsYouGo",
            effectiveAt: at("2026-12-01T00:00:00Z"),
            refunded: null,
          }),
        ),
        // Its sender is told it was applied, not that a person will look at it.
        Story.call(RequestMail.acknowledge, { outcome: "cancelled" }),
        Story.succeed(RequestMail.acknowledge, {}),
        Story.then(recipient, claimed("cancelled", "2026-11-21T10:00:00Z")),
      );
    },
  );

  it.effect("the link stops working after 30 days", () =>
    story(
      Story.given(
        request,
        fromForm,
        ConfirmationAwaited.make({ until: at("2026-12-20T10:00:00Z") }),
      ),
      Story.clock("2026-12-20T10:00:00Z"),
      Story.when(ConfirmRequest.make({ requestId, customerId: payer })),
      Story.rejected(ConfirmationExpired.make()),
    ),
  );

  it.effect(
    "no contract found for the address: a person looks at it, and staff apply it or close it",
    () =>
      story(
        Story.provide(CurrentTerms, metered),
        Story.clock("2026-11-20T10:00:00Z"),
        Story.when(form()),
        Story.then(request, fromForm),
        Story.call(Holders.managedBy, {}),
        Story.succeed(Holders.managedBy, { workspaceIds: [] }),
        Story.then(request, RequestLeftToStaff.make({ why: "unmatched", customerId: null })),
        Story.call(RequestMail.acknowledge, { outcome: "review" }),
        Story.succeed(RequestMail.acknowledge, {}),
        Story.then(recipient, claimed("review", "2026-11-20T10:00:00Z")),
        Story.when(ConfirmRequest.make({ requestId, customerId: payer })),
        Story.rejected(RequestNotOpen.make({ phase: "leftToStaff" })),
        Story.provide(CurrentActor, inPerson),
        Story.when(CloseRequest.make({ requestId, reason: "Not ours" })),
        Story.rejected(StaffOnly.make()),
        Story.provide(CurrentActor, staff("staff-1")),
        Story.view(OpenRequests, "open", (v) => {
          const open = v.requests[requestId];
          assert.strictEqual(open?.waiting, "staff");
          assert.strictEqual(open?.why, "unmatched");
          assert.strictEqual(open?.sender?.recipient, "recipient-synthetic-sam");
        }),
        // What the sender wrote, opened for staff alone.
        Story.query(Senders, { requestIds: [requestId] }, { [requestId]: identity }),
        Story.when(CloseRequest.make({ requestId, reason: "The sender holds no contract here" })),
        Story.then(
          request,
          RequestClosed.make({
            by: "staff-1",
            reason: "The sender holds no contract here",
            customerId: null,
          }),
        ),
        Story.view(OpenRequests, "open", { requests: {} }),
        Story.when(CloseRequest.make({ requestId, reason: "Again" })),
        Story.rejected(RequestNotOpen.make({ phase: "closed" })),
        Story.when(
          CloseRequest.make({ requestId: ContractRequestId.make("req-unknown"), reason: "None" }),
        ),
        Story.rejected(RequestNotFound.make({ requestId: "req-unknown" })),
      ),
  );

  it.effect(
    "a withdrawal staff apply is refused when its contract cannot be withdrawn from, and its sender told why",
    () =>
      story(
        Story.clock("2026-11-25T00:00:00Z"),
        Story.given(
          request,
          received({
            kind: "withdrawal",
            channel: "form",
            customerId: null,
            by: null,
            sender: sealedSender,
            receivedAt: at("2026-11-20T10:00:00Z"),
          }),
        ),
        Story.given(request, RequestLeftToStaff.make({ why: "unmatched", customerId: null })),
        ...subscribed(),
        Story.provide(CurrentActor, staff("staff-1")),
        Story.when(
          ApplyRequest.make({
            requestId,
            customerId: payer,
            reason: "Matched by the workspace's name",
          }),
        ),
        Story.then(
          request,
          RequestTied.make({
            customerId: payer,
            kind: "withdrawal",
            receivedAt: at("2026-11-20T10:00:00Z"),
            by: "staff",
            staffId: "staff-1",
            reason: "Matched by the workspace's name",
          }),
        ),
        Story.call(Contracts.describe, {}),
        Story.succeed(Contracts.describe, facts()),
        Story.then(
          request,
          RequestRefused.make({ customerId: payer, kind: "withdrawal", refusal: "expired" }),
        ),
        Story.call(RequestMail.acknowledge, { outcome: "expired" }),
        Story.succeed(RequestMail.acknowledge, {}),
        Story.then(recipient, claimed("expired", "2026-11-25T00:00:00Z")),
      ),
  );

  it.effect("what the sender wrote must be sealed under the request's own key", () =>
    story(
      Story.provide(CurrentTerms, metered),
      Story.when(
        ReceiveRequest.make({
          requestId,
          kind: "cancellation",
          sender: {
            ...sender,
            identity: SealedIdentity.plain(senderSubject("req-another"), identity),
          },
          desiredAt: null,
        }),
      ),
      Story.rejected(ForeignSeal.make()),
    ),
  );

  it.effect(
    "a request no contract was found for is forgotten 5 years after it came: its key is shredded",
    () =>
      story(
        Story.provide(CurrentTerms, metered),
        Story.clock("2026-11-20T10:00:00Z"),
        Story.when(form()),
        Story.then(request, fromForm),
        Story.call(Holders.managedBy, {}),
        Story.succeed(Holders.managedBy, { workspaceIds: [] }),
        Story.then(request, RequestLeftToStaff.make({ why: "unmatched", customerId: null })),
        Story.call(RequestMail.acknowledge, { outcome: "review" }),
        Story.succeed(RequestMail.acknowledge, {}),
        Story.then(recipient, claimed("review", "2026-11-20T10:00:00Z")),
        Story.query(RequestDetails, { requestId }, { email: "sam@example.com" }),
        Story.advance("1826 days"),
        Story.then(request, SenderForgotten.make()),
        Story.query(RequestDetails, { requestId }, { email: null }),
        Story.provide(CurrentActor, staff("staff-1")),
        Story.query(Senders, { requestIds: [requestId] }, { [requestId]: null }),
      ),
  );

  it.effect("a request tied to a contract keeps its sender with that contract", () =>
    story(
      Story.given(
        request,
        received({ channel: "form", customerId: null, by: null, sender: sealedSender }),
        RequestTied.make({
          customerId: payer,
          kind: "cancellation",
          receivedAt: at("2026-11-20T10:00:00Z"),
          by: "confirmation",
          staffId: null,
          reason: null,
        }),
        RequestRefused.make({
          customerId: payer,
          kind: "cancellation",
          refusal: "nothingToCancel",
        }),
      ),
      Story.when(ForgetSender.make({ requestId })),
      Story.then(request),
    ),
  );

  it.effect(
    "a tied sender is forgotten 5 years after its contract's workspace goes, and listed for that erasure until then",
    () =>
      story(
        Story.given(
          request,
          received({ channel: "form", customerId: null, by: null, sender: sealedSender }),
          RequestTied.make({
            customerId: payer,
            kind: "cancellation",
            receivedAt: at("2026-11-20T10:00:00Z"),
            by: "confirmation",
            staffId: null,
            reason: null,
          }),
        ),
        Story.view(TiedSenders, customer, { requestIds: [requestId] }),
        Story.clock("2027-03-01T00:00:00Z"),
        Story.when(ReleaseSender.make({ requestId, customerId: payer })),
        Story.then(request, SenderReleased.make({ releasedAt: at("2027-03-01T00:00:00Z") })),
        // Released once: the erasure run again records nothing.
        Story.when(ReleaseSender.make({ requestId, customerId: payer })),
        Story.then(request),
        // Five years, two of them leap years.
        Story.advance("1826 days"),
        Story.then(request),
        Story.advance("1 day"),
        Story.then(request, SenderForgotten.make()),
      ),
  );

  it.effect(
    "a sender tied since to another contract is not released by the first one's erasure",
    () =>
      story(
        Story.given(
          request,
          received({ channel: "form", customerId: null, by: null, sender: sealedSender }),
          RequestTied.make({
            customerId: payer,
            kind: "cancellation",
            receivedAt: at("2026-11-20T10:00:00Z"),
            by: "confirmation",
            staffId: null,
            reason: null,
          }),
        ),
        Story.when(
          ReleaseSender.make({ requestId, customerId: WorkspaceId.make("ws-synthetic-other") }),
        ),
        Story.then(request),
      ),
  );

  it.effect("a member's own request has no sender to release", () =>
    story(
      Story.given(
        request,
        received({
          channel: "session",
          customerId: payer,
          by: UserId.make("user-1"),
          sender: null,
        }),
      ),
      Story.when(ReleaseSender.make({ requestId, customerId: payer })),
      Story.then(request),
    ),
  );

  it.effect(
    "an address sent five acknowledgements in the last day gets no sixth, and its request is left to staff",
    () =>
      story(
        ...subscribed(),
        Story.given(
          recipient,
          ...["a", "b", "c", "d", "e"].map((other) =>
            AcknowledgementClaimed.make({
              claim: `req-synthetic-${other}:confirm`,
              at: at("2026-11-19T12:00:00Z"),
            }),
          ),
        ),
        Story.provide(CurrentTerms, metered),
        Story.clock("2026-11-20T10:00:00Z"),
        Story.when(form()),
        Story.then(request, fromForm),
        Story.call(Holders.managedBy, {}),
        Story.succeed(Holders.managedBy, { workspaceIds: [payer] }),
        // Its link would be the sixth: withheld, and only staff can apply it.
        Story.then(
          request,
          ConfirmationAwaited.make({ until: at("2026-12-20T10:00:00Z") }),
          RequestLeftToStaff.make({ why: "withheld", customerId: null }),
        ),
        Story.then(recipient),
      ),
  );

  it.effect("acknowledgements older than a day no longer count", () =>
    story(
      Story.given(
        recipient,
        ...["a", "b", "c", "d", "e"].map((other) =>
          AcknowledgementClaimed.make({
            claim: `req-synthetic-${other}:confirm`,
            at: at("2026-11-19T09:00:00Z"),
          }),
        ),
      ),
      Story.provide(CurrentTerms, metered),
      Story.clock("2026-11-20T10:00:00Z"),
      Story.when(form()),
      Story.then(request, fromForm),
      Story.call(Holders.managedBy, {}),
      Story.succeed(Holders.managedBy, { workspaceIds: [] }),
      Story.then(request, RequestLeftToStaff.make({ why: "unmatched", customerId: null })),
      Story.call(RequestMail.acknowledge, { outcome: "review" }),
      Story.succeed(RequestMail.acknowledge, {}),
      Story.then(recipient, claimed("review", "2026-11-20T10:00:00Z")),
    ),
  );

  it.effect("a server that does not bill takes no request", () =>
    story(
      Story.provide(CurrentTerms, unmetered),
      Story.when(form("withdrawal")),
      Story.rejected(BillingOff.make()),
    ),
  );
});
