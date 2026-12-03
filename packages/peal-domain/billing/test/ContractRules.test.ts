import { describe, expect, it } from "@effect/vitest";
import * as Result from "effect/Result";
import type { Contract, ContractFacts } from "../src/Contract/Request.ts";
import {
  decideCancellation,
  decideWithdrawal,
  renewalRefund,
  unusedRefund,
  withinHorizon,
} from "../src/Contract/Rules.ts";
import { at } from "./fixtures.ts";

// The contract functions' rules, pure. Synthetic ids only.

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

const contract = (over: Partial<ContractFacts> = {}, plan: Contract["plan"] = "pro"): Contract => ({
  subscriptionId: "sub_synthetic_1",
  plan,
  facts: facts(over),
});

describe("what a late cancellation gives back", () => {
  it("the lines of periods that began after the request, with their share of the tax, never more than paid", () => {
    const invoice = {
      invoiceId: "in_synthetic_1",
      paid: 1_200,
      currency: "usd",
      lines: [
        { amount: 200, start: at("2026-11-15T00:00:00Z"), end: at("2026-12-01T00:00:00Z") },
        { amount: 800, start: at("2026-12-01T00:00:00Z"), end: at("2027-01-01T00:00:00Z") },
      ],
    };
    expect(renewalRefund(invoice, at("2026-11-20T00:00:00Z"))).toBe(960);
    expect(renewalRefund(invoice, at("2026-12-02T00:00:00Z"))).toBe(0);
    expect(renewalRefund({ ...invoice, lines: [] }, at("2026-11-20T00:00:00Z"))).toBe(0);
  });

  it("is worked out in whole cents: a share that floats below its cent loses nothing", () => {
    const invoice = {
      invoiceId: "in_synthetic_1",
      paid: 100,
      currency: "usd",
      lines: [
        { amount: 71, start: at("2026-11-15T00:00:00Z"), end: at("2026-12-01T00:00:00Z") },
        { amount: 29, start: at("2026-12-01T00:00:00Z"), end: at("2027-01-01T00:00:00Z") },
      ],
    };
    expect(renewalRefund(invoice, at("2026-11-20T00:00:00Z"))).toBe(29);
  });
});

describe("what a withdrawal gives back", () => {
  it("the part of the period not supplied, rounded down; a period over gives nothing, one not begun gives all", () => {
    const start = at("2026-11-01T00:00:00Z");
    const end = at("2026-12-01T00:00:00Z");
    expect(unusedRefund(3_000, start, end, at("2026-11-11T00:00:00Z"))).toBe(2_000);
    expect(unusedRefund(1_000, start, end, at("2026-11-01T00:00:01Z"))).toBe(999);
    expect(unusedRefund(3_000, start, end, at("2026-12-02T00:00:00Z"))).toBe(0);
    expect(unusedRefund(3_000, start, end, at("2026-10-01T00:00:00Z"))).toBe(3_000);
  });

  it("is worked out in whole cents: a share that floats below its cent loses nothing", () => {
    const start = at("2026-11-01T00:00:00.000Z");
    const end = at("2026-11-01T00:00:00.100Z");
    expect(unusedRefund(100, start, end, at("2026-11-01T00:00:00.071Z"))).toBe(29);
  });

  it("counts 14 days from the start, to the millisecond", () => {
    const withdrawn = (iso: string) => decideWithdrawal(contract(), at(iso));
    expect(Result.isSuccess(withdrawn("2026-11-14T23:59:59Z"))).toBe(true);
    expect(withdrawn("2026-11-15T00:00:00Z")).toStrictEqual(Result.fail("expired"));
    expect(withdrawn("2026-10-31T00:00:00Z")).toStrictEqual(Result.fail("notSubscribed"));
  });

  it("a subscription that ended after the statement came still can be withdrawn from; one ended before cannot", () => {
    const ended = (iso: string) => contract({ status: "canceled", endedAt: at(iso) });
    expect(
      Result.isSuccess(decideWithdrawal(ended("2026-11-06T00:00:00Z"), at("2026-11-05T00:00:00Z"))),
    ).toBe(true);
    expect(
      decideWithdrawal(ended("2026-11-04T00:00:00Z"), at("2026-11-05T00:00:00Z")),
    ).toStrictEqual(Result.fail("notSubscribed"));
  });
});

describe("what cancelling does", () => {
  const now = at("2026-11-20T00:00:00Z");
  const received = { desiredAt: null, receivedAt: at("2026-11-20T00:00:00Z") };

  it("a subscription set to end later than asked has its end brought forward", () => {
    const decided = decideCancellation(
      contract({ cancelAt: at("2027-06-01T00:00:00Z") }),
      received,
      now,
    );
    expect(Result.isSuccess(decided) && decided.success.endsAt).toStrictEqual(
      at("2026-12-01T00:00:00Z"),
    );
  });

  it("a contract that started after the request came is another one, never cancelled by it", () => {
    expect(
      decideCancellation(contract({ startedAt: at("2026-11-21T00:00:00Z") }), received, now),
    ).toStrictEqual(Result.fail("nothingToCancel"));
  });

  it("a day asked within the period paid for ends it with the period", () => {
    const decided = decideCancellation(
      contract(),
      { ...received, desiredAt: at("2026-11-25T00:00:00Z") },
      now,
    );
    expect(Result.isSuccess(decided) && decided.success.ending).toBe("atPeriodEnd");
  });

  it("a day may be asked up to 400 days ahead", () => {
    expect(withinHorizon(at("2027-12-25T00:00:00Z"), now)).toBe(true);
    expect(withinHorizon(at("2027-12-26T00:00:01Z"), now)).toBe(false);
    expect(withinHorizon(null, now)).toBe(true);
  });
});
