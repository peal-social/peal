import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import { member, staff } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { CreditProblem } from "../src/CreditProblem/CreditProblem.aggregate.ts";
import { CreditProblems } from "../src/CreditProblem/CreditProblems.view.ts";
import {
  CreditProblemRecorded,
  RecordCreditProblem,
} from "../src/CreditProblem/RecordCreditProblem.command.ts";
import {
  CreditProblemNotFound,
  CreditProblemSettled,
  SettleCreditProblem,
} from "../src/CreditProblem/SettleCreditProblem.command.ts";
import { payer, story } from "./fixtures.ts";

// Money owed back that the payment provider did not give. Synthetic ids only.

const problem = CreditProblem.ref("refund:re_synthetic_1");
const failed = RecordCreditProblem.make({
  key: "refund:re_synthetic_1",
  kind: "refundFailed",
  amount: 500,
  currency: "usd",
  code: "expired_or_canceled_card",
  reference: "re_synthetic_1",
});
const recorded = CreditProblemRecorded.make({
  kind: "refundFailed",
  amount: 500,
  currency: "usd",
  code: "expired_or_canceled_card",
  reference: "re_synthetic_1",
});
const settle = SettleCreditProblem.make({
  key: "refund:re_synthetic_1",
  reason: "Refunded by bank transfer",
  refundId: null,
});

describe("credit problems", () => {
  it.effect("a failed refund is recorded once, however often the provider reports it", () =>
    story(
      Story.when(failed),
      Story.then(problem, recorded),
      Story.when(failed),
      Story.then(problem),
    ),
  );

  it.effect("staff read the open ones, settle one once, and it leaves the list", () =>
    story(
      Story.clock("2026-11-30T10:00:00Z"),
      Story.when(failed),
      Story.then(problem, recorded),
      Story.view(CreditProblems, "open", (v) => {
        const open = v.problems["refund:re_synthetic_1"];
        assert.strictEqual(open?.amount, 500);
        assert.strictEqual(open?.code, "expired_or_canceled_card");
        assert.strictEqual(open?.reference, "re_synthetic_1");
      }),
      Story.provide(CurrentActor, staff("staff-1")),
      Story.when(settle),
      Story.then(
        problem,
        CreditProblemSettled.make({
          by: "staff-1",
          reason: "Refunded by bank transfer",
          refundId: null,
        }),
      ),
      Story.replied({ settled: true }),
      Story.view(CreditProblems, "open", { problems: {} }),
      Story.when(settle),
      Story.then(problem),
    ),
  );

  it.effect("only staff settle one, and only one recorded", () =>
    story(
      Story.provide(CurrentActor, member(payer, ["billing:manage"])),
      Story.when(settle),
      Story.rejected(StaffOnly.make()),
      Story.provide(CurrentActor, staff("staff-1")),
      Story.when(settle),
      Story.rejected(CreditProblemNotFound.make({ key: "refund:re_synthetic_1" })),
    ),
  );
});
