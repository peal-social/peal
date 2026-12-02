import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import { memberInPerson, staffOnly } from "peal-domain-shared/Permission";
import { BillingOff } from "../Customer/BillingOff.rejection.ts";
import { CurrentTerms } from "../CurrentTerms.context.ts";
import { manageBilling } from "../Grants.ts";
import { ApplyRequest } from "./ApplyRequest.command.ts";
import { AwaitConfirmation, ConfirmationAwaited } from "./AwaitConfirmation.command.ts";
import { CancelContract } from "./CancelContract.command.ts";
import { CloseRequest, RequestClosed } from "./CloseRequest.command.ts";
import { ConfirmationExpired, ConfirmRequest } from "./ConfirmRequest.command.ts";
import { ContractRequestId } from "./ContractRequest.id.ts";
import { DecideRequest, RequestDecided, RequestRefused } from "./DecideRequest.command.ts";
import { DesiredDayTooFar } from "./DesiredDayTooFar.rejection.ts";
import { LeaveToStaff, RequestLeftToStaff } from "./LeaveToStaff.command.ts";
import { ForeignSeal, ReceiveRequest } from "./ReceiveRequest.command.ts";
import { ForgetSender, SenderForgotten } from "./ForgetSender.command.ts";
import { ReleaseSender, SenderReleased } from "./ReleaseSender.command.ts";
import { senderSubject } from "./Sender.ts";
import { RecordApplied, RequestApplied } from "./RecordApplied.command.ts";
import type { RequestKind } from "./Request.ts";
import { RequestNotFound } from "./RequestNotFound.rejection.ts";
import { RequestNotOpen } from "./RequestNotOpen.rejection.ts";
import { RequestReceived } from "./RequestReceived.event.ts";
import { type RequestState, decidable, initialRequest, RequestState as RequestStateSchema, waitsForStaff } from "./RequestState.ts";
import { RequestTied } from "./RequestTied.event.ts";
import { decideCancellation, decideWithdrawal, desiredDayHorizonDays, withinHorizon } from "./Rules.ts";
import { WithdrawContract } from "./WithdrawContract.command.ts";
import * as DateTime from "effect/DateTime";

const never = DateTime.makeUnsafe(0);

/** What a request records as it comes, the first time its id is seen. */
const received = (s: RequestState, event: RequestReceived): ReadonlyArray<RequestReceived> => (s.phase === "none" ? [event] : []);

/** A request staff may handle: received, and waiting for them or its sender. */
const forStaff = (s: RequestState, requestId: string) =>
  s.phase === "none"
    ? Effect.fail(new RequestNotFound({ requestId }))
    : waitsForStaff(s)
      ? Effect.void
      : Effect.fail(new RequestNotOpen({ phase: s.phase }));

/** What refusing for want of a subscription is called, by kind. */
const noContract = (kind: RequestKind) => (kind === "cancellation" ? "nothingToCancel" : "notSubscribed");

/**
 * One request to cancel a contract or to withdraw from it, keyed by the id
 * the server drew when it came: received with the moment that counts,
 * matched to its contract (a member's names it; a form's through its
 * address and the link emailed there, or by staff), decided once on what
 * the payment provider says of the subscription, then carried out and
 * recorded as applied, or refused, or closed by staff. The proof of what
 * the customer asked and when.
 */
export class ContractRequest extends Domain.Aggregate(
  "ContractRequest",
  {
    id: ContractRequestId,
    state: RequestStateSchema,
    initial: initialRequest,
    commands: [
      CancelContract,
      WithdrawContract,
      ReceiveRequest,
      AwaitConfirmation,
      LeaveToStaff,
      ConfirmRequest,
      ApplyRequest,
      CloseRequest,
      DecideRequest,
      RecordApplied,
      ForgetSender,
      ReleaseSender,
    ],
    keyOf: (command) => command.requestId,
    decide: {
      CancelContract: Effect.fn(function* (s, cmd, { now }) {
        const member = yield* memberInPerson(manageBilling, cmd.customerId);
        if ((yield* CurrentTerms)._tag === "Unmetered") return yield* new BillingOff();
        if (s.phase !== "none") return [];
        if (!withinHorizon(cmd.desiredAt, now)) return yield* new DesiredDayTooFar({ horizonDays: desiredDayHorizonDays });
        return received(
          s,
          new RequestReceived({
            kind: "cancellation",
            channel: "session",
            customerId: cmd.customerId,
            by: member.userId,
            receivedAt: now,
            desiredAt: cmd.desiredAt,
            sender: null,
          }),
        );
      }),
      WithdrawContract: Effect.fn(function* (s, cmd, { now }) {
        const member = yield* memberInPerson(manageBilling, cmd.customerId);
        if ((yield* CurrentTerms)._tag === "Unmetered") return yield* new BillingOff();
        return received(
          s,
          new RequestReceived({
            kind: "withdrawal",
            channel: "session",
            customerId: cmd.customerId,
            by: member.userId,
            receivedAt: now,
            desiredAt: null,
            sender: null,
          }),
        );
      }),
      ReceiveRequest: Effect.fn(function* (s, cmd, { now }) {
        if ((yield* CurrentTerms)._tag === "Unmetered") return yield* new BillingOff();
        if (s.phase !== "none") return [];
        if (cmd.sender.identity.subject !== senderSubject(cmd.requestId)) return yield* new ForeignSeal();
        const desiredAt = cmd.kind === "cancellation" ? cmd.desiredAt : null;
        if (!withinHorizon(desiredAt, now)) return yield* new DesiredDayTooFar({ horizonDays: desiredDayHorizonDays });
        return received(
          s,
          new RequestReceived({
            kind: cmd.kind,
            channel: "form",
            customerId: null,
            by: null,
            receivedAt: now,
            desiredAt,
            sender: cmd.sender,
          }),
        );
      }),
      AwaitConfirmation: (s, cmd) =>
        s.phase === "received" && s.customerId === null ? [new ConfirmationAwaited({ until: cmd.until })] : [],
      // Once tied to its contract, only the provider refusing what it was asked leaves it to staff:
      // a late word from matching or acknowledging must not stop it being recorded applied.
      LeaveToStaff: (s, cmd) =>
        s.phase === "received" ||
        s.phase === "awaitingConfirmation" ||
        ((s.phase === "tied" || s.phase === "decided") && cmd.why === "providerRefused")
          ? [new RequestLeftToStaff({ why: cmd.why, customerId: s.customerId })]
          : [],
      ConfirmRequest: Effect.fn(function* (s, cmd, { now }) {
        if (s.phase !== "awaitingConfirmation" || s.kind === null || s.receivedAt === null) {
          return yield* new RequestNotOpen({ phase: s.phase });
        }
        if (s.until !== null && DateTime.toEpochMillis(now) >= DateTime.toEpochMillis(s.until)) return yield* new ConfirmationExpired();
        return [
          new RequestTied({
            customerId: cmd.customerId,
            kind: s.kind,
            receivedAt: s.receivedAt,
            by: "confirmation",
            staffId: null,
            reason: null,
          }),
        ];
      }),
      ApplyRequest: Effect.fn(function* (s, cmd) {
        const staff = yield* staffOnly();
        yield* forStaff(s, cmd.requestId);
        return [
          new RequestTied({
            customerId: cmd.customerId,
            kind: s.kind ?? "cancellation",
            receivedAt: s.receivedAt ?? never,
            by: "staff",
            staffId: staff.staffId,
            reason: cmd.reason,
          }),
        ];
      }),
      CloseRequest: Effect.fn(function* (s, cmd) {
        const staff = yield* staffOnly();
        yield* forStaff(s, cmd.requestId);
        return [new RequestClosed({ by: staff.staffId, reason: cmd.reason, customerId: s.customerId })];
      }),
      DecideRequest: (s, cmd, { now }) => {
        const { customerId, kind, receivedAt } = s;
        if (!decidable(s) || customerId === null || kind === null || receivedAt === null) return [];
        // Decided already: carried out again exactly as before.
        if (s.decision !== null) return [new RequestDecided({ customerId, kind, ...s.decision })];
        const { contract } = cmd;
        if (contract === null) return [new RequestRefused({ customerId, kind, refusal: noContract(kind) })];
        const decided =
          kind === "cancellation"
            ? decideCancellation(contract, { desiredAt: s.desiredAt, receivedAt }, now)
            : decideWithdrawal(contract, receivedAt);
        if (Result.isFailure(decided)) return [new RequestRefused({ customerId, kind, refusal: decided.failure })];
        const { ending, endsAt, credits, invoiceNow } = decided.success;
        return [
          new RequestDecided({
            customerId,
            kind,
            subscriptionId: contract.subscriptionId,
            plan: contract.plan,
            ending,
            endsAt,
            credits,
            currency: contract.facts.currency,
            invoiceNow,
          }),
        ];
      },
      // A form's sender never tied to a contract, or tied to one whose workspace went since.
      ForgetSender: (s) =>
        s.channel === "form" && !s.forgotten && (s.customerId === null || s.releasedAt !== null) ? [new SenderForgotten()] : [],
      ReleaseSender: (s, cmd, { now }) =>
        s.channel === "form" && s.customerId === cmd.customerId && !s.forgotten && s.releasedAt === null
          ? [new SenderReleased({ releasedAt: now })]
          : [],
      RecordApplied: (s, cmd) =>
        s.phase === "decided" && s.decision !== null && s.customerId !== null && s.kind !== null
          ? [
              new RequestApplied({
                customerId: s.customerId,
                kind: s.kind,
                plan: s.decision.plan,
                effectiveAt: s.decision.endsAt,
                refunded: cmd.refunded,
              }),
            ]
          : [],
    },
    evolve: {
      RequestReceived: (s, e): RequestState => ({
        ...s,
        phase: "received",
        kind: e.kind,
        channel: e.channel,
        customerId: e.customerId,
        receivedAt: e.receivedAt,
        desiredAt: e.desiredAt,
        sender: e.sender,
      }),
      ConfirmationAwaited: (s, e): RequestState => ({ ...s, phase: "awaitingConfirmation", until: e.until }),
      RequestLeftToStaff: (s, e): RequestState => ({ ...s, phase: "leftToStaff", why: e.why, until: null }),
      RequestTied: (s, e): RequestState => ({
        ...s,
        phase: "tied",
        customerId: e.customerId,
        why: null,
        until: null,
        // Decided for another contract: decided anew for this one.
        decision: s.customerId === e.customerId ? s.decision : null,
      }),
      RequestDecided: (s, e): RequestState => ({
        ...s,
        phase: "decided",
        decision: {
          subscriptionId: e.subscriptionId,
          plan: e.plan,
          ending: e.ending,
          endsAt: e.endsAt,
          credits: e.credits,
          currency: e.currency,
          invoiceNow: e.invoiceNow,
        },
      }),
      RequestRefused: (s, e): RequestState => ({ ...s, phase: "refused", refusal: e.refusal }),
      RequestApplied: (s, e): RequestState => ({ ...s, phase: "applied", effectiveAt: e.effectiveAt, refunded: e.refunded }),
      RequestClosed: (s): RequestState => ({ ...s, phase: "closed" }),
      SenderForgotten: (s): RequestState => ({ ...s, forgotten: true }),
      SenderReleased: (s, e): RequestState => ({ ...s, releasedAt: e.releasedAt }),
    },
    reply: {
      CancelContract: (s) => ({ receivedAt: s.receivedAt ?? never }),
      WithdrawContract: (s) => ({ receivedAt: s.receivedAt ?? never }),
      ReceiveRequest: (s) => ({ receivedAt: s.receivedAt ?? never }),
    },
    invariants: {
      DecidedHasContract: (s) => s.phase !== "decided" || (s.decision !== null && s.customerId !== null),
      CreditsNeverNegative: (s) => s.decision === null || s.decision.credits.every(({ amount }) => amount > 0),
    },
  },
  {
    description:
      "A request to cancel a contract or withdraw from it: received with the moment that counts, matched to its contract, decided once on the provider's facts, then applied, refused or closed.",
  },
) {}
