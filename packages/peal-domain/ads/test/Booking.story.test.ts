import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { AdAccountNotFound } from "../src/AdAccount/AdAccountNotFound.rejection.ts";
import { AdAccountDisconnected } from "../src/AdAccount/DisconnectAdAccount.command.ts";
import { AccountFactsRecorded } from "../src/AdAccount/RecordAccountFacts.command.ts";
import { LimitReached } from "../src/Boost/LimitReached.rejection.ts";
import {
  AccountUnusable,
  BoostExists,
  CeilingExceeded,
  InvalidBoost,
  RequestBoost,
  SpendingOff,
} from "../src/Boost/RequestBoost.command.ts";
import { HeldElsewhere } from "../src/Ceiling/AllowSpending.command.ts";
import { SpendingAllowed } from "../src/Ceiling/AllowSpending.command.ts";
import { CommitmentAdjusted } from "../src/Ceiling/CommitmentAdjusted.event.ts";
import { CurrencyMismatch } from "../src/CurrencyMismatch.rejection.ts";
import { SpendingUnavailable } from "../src/SpendingUnavailable.rejection.ts";
import {
  adAccount,
  adAccountId,
  adminPermissions,
  boostId,
  eur,
  owner,
  ws,
  allowed,
  as,
  boost,
  ceiling,
  committed,
  connected,
  editorPermissions,
  euros,
  holdPutOff,
  allowance,
  modes,
  month,
  now,
  otherWs,
  request,
  requested,
  story,
  toFrance,
  usd,
} from "./fixtures.ts";

const ready = [
  Story.clock(now),
  Story.given(adAccount, connected()),
  Story.given(ceiling, allowed(10_000)),
] as const;

describe("a boost is counted against its account's ceiling when it is asked", () => {
  it.effect(
    "a boost within the ceiling is recorded on the boost and the ceiling together, and its placement starts",
    () =>
      story(
        ...ready,
        as(adminPermissions),
        modes(),
        allowance(),
        Story.when(request(1, 6_000)),
        Story.then(boost(1), requested(request(1, 6_000), 6_000)),
        Story.then(ceiling, committed(1, 6_000)),
        Story.replied({
          committed: 6_000,
          months: [month("2026-12")],
          status: "Requested" as const,
        }),
        ...holdPutOff(),
      ),
  );

  it.effect(
    "two boosts that each fit, but not together, are counted one after the other: the second is refused",
    () =>
      story(
        ...ready,
        as(adminPermissions),
        modes(),
        allowance(),
        Story.when(request(1, 6_000)),
        Story.then(boost(1), requested(request(1, 6_000), 6_000)),
        Story.then(ceiling, committed(1, 6_000)),
        ...holdPutOff(1),
        Story.when(request(2, 6_000)),
        Story.rejected(
          CeilingExceeded.make({
            ceiling: euros(10000),
            month: month("2026-12"),
            committed: 6000,
            requested: 6000,
          }),
        ),
        Story.then(boost(2)),
        Story.then(ceiling),
      ),
  );

  it.effect("a boost exactly at the ceiling fits; one minor unit more does not", () =>
    story(
      ...ready,
      as(adminPermissions),
      modes(),
      allowance(),
      Story.when(request(1, 10_001)),
      Story.rejected(
        CeilingExceeded.make({
          ceiling: euros(10000),
          month: month("2026-12"),
          committed: 0,
          requested: 10001,
        }),
      ),
      Story.when(request(1, 10_000)),
      Story.then(boost(1), requested(request(1, 10_000), 10_000)),
      Story.then(ceiling, committed(1, 10_000)),
      ...holdPutOff(),
    ),
  );

  it.effect("a run across two months counts whole in each: the fuller month decides", () =>
    story(
      ...ready,
      Story.given(ceiling, committed(9, 5_000, ["2027-01"])),
      as(adminPermissions),
      modes(),
      allowance(),
      // 28 December to 3 January: December and January, in Paris.
      Story.when(request(1, 6_000, "2026-12-28T09:00:00Z", "2027-01-03T09:00:00Z")),
      Story.rejected(
        CeilingExceeded.make({
          ceiling: euros(10000),
          month: month("2027-01"),
          committed: 5000,
          requested: 6000,
        }),
      ),
      Story.when(request(1, 5_000, "2026-12-28T09:00:00Z", "2027-01-03T09:00:00Z")),
      Story.then(
        boost(1),
        requested(request(1, 5_000, "2026-12-28T09:00:00Z", "2027-01-03T09:00:00Z"), 5_000, [
          "2026-12",
          "2027-01",
        ]),
      ),
      Story.then(ceiling, committed(1, 5_000, ["2026-12", "2027-01"])),
      ...holdPutOff(),
    ),
  );

  it.effect(
    "the month is the account's: a run ending at 23:30 UTC on 31 December ends in January in Paris",
    () =>
      story(
        ...ready,
        Story.given(ceiling, committed(9, 8_000, ["2027-01"])),
        as(adminPermissions),
        modes(),
        allowance(),
        Story.when(request(1, 5_000, "2026-12-24T09:00:00Z", "2026-12-31T23:30:00Z")),
        Story.rejected(
          CeilingExceeded.make({
            ceiling: euros(10000),
            month: month("2027-01"),
            committed: 8000,
            requested: 5000,
          }),
        ),
      ),
  );

  it.effect("a daily budget commits 175% of each day, never more than seven days a week", () =>
    story(
      ...ready,
      as(adminPermissions),
      modes(),
      allowance(),
      // Tuesday 1 to Tuesday 8 December, Paris: 5 days in one week (875%, held to 700%), 3 in the next (525%).
      Story.when(
        request(1, 500, "2026-12-01T09:00:00Z", "2026-12-08T09:00:00Z", {
          _tag: "Daily",
          amount: 500,
        }),
      ),
      Story.then(
        boost(1),
        requested(
          request(1, 500, "2026-12-01T09:00:00Z", "2026-12-08T09:00:00Z", {
            _tag: "Daily",
            amount: 500,
          }),
          6_125,
        ),
      ),
      Story.then(ceiling, committed(1, 6_125)),
      Story.replied({ committed: 6_125, months: [month("2026-12")], status: "Requested" as const }),
      ...holdPutOff(),
    ),
  );

  it.effect(
    "what failed boosts committed is let go; what completed boosts committed still counts",
    () =>
      story(
        ...ready,
        Story.given(
          ceiling,
          committed(8, 4_000),
          committed(9, 4_000),
          CommitmentAdjusted.make({ boostId: boostId(8), committed: 0, standing: "closed" }),
          CommitmentAdjusted.make({ boostId: boostId(9), committed: 4000, standing: "closed" }),
        ),
        as(adminPermissions),
        modes(),
        allowance(),
        Story.when(request(1, 6_001)),
        Story.rejected(
          CeilingExceeded.make({
            ceiling: euros(10000),
            month: month("2026-12"),
            committed: 4000,
            requested: 6001,
          }),
        ),
        Story.when(request(1, 6_000)),
        Story.then(boost(1), requested(request(1, 6_000), 6_000)),
        Story.then(ceiling, committed(1, 6_000)),
        ...holdPutOff(),
      ),
  );

  it.effect(
    "a disconnection and a reconnection reset nothing: the ceiling counts by the network's account",
    () =>
      story(
        ...ready,
        Story.given(ceiling, committed(9, 6_125)),
        Story.given(adAccount, AdAccountDisconnected.make({ workspaceId: ws }), connected()),
        as(adminPermissions),
        modes(),
        allowance(),
        Story.when(request(1, 4_000)),
        Story.rejected(
          CeilingExceeded.make({
            ceiling: euros(10000),
            month: month("2026-12"),
            committed: 6125,
            requested: 4000,
          }),
        ),
      ),
  );

  it.effect(
    "the same boost asked again records nothing; the same id with another ask is refused",
    () =>
      story(
        ...ready,
        as(adminPermissions),
        modes(),
        allowance(),
        Story.when(request(1, 6_000)),
        Story.then(boost(1), requested(request(1, 6_000), 6_000)),
        Story.then(ceiling, committed(1, 6_000)),
        ...holdPutOff(),
        Story.when(request(1, 6_000)),
        Story.replied({
          committed: 6_000,
          months: [month("2026-12")],
          status: "Requested" as const,
        }),
        Story.when(request(1, 3_000)),
        Story.rejected(BoostExists.make({ boostId: boostId(1) })),
        Story.then(boost(1)),
        Story.then(ceiling),
      ),
  );

  it.effect(
    "a ceiling that already counts the id never counts it again, even with no boost recorded under it",
    () =>
      story(
        ...ready,
        Story.given(ceiling, committed(1, 2_000)),
        as(adminPermissions),
        modes(),
        allowance(),
        Story.when(request(1, 6_000)),
        Story.rejected(BoostExists.make({ boostId: boostId(1) })),
        Story.then(boost(1)),
        Story.then(ceiling),
      ),
  );
});

describe("a boost is refused before anything is counted", () => {
  it.effect(
    "while billing has the workspace's managed ads paused this month: nothing is reserved, and room again lets it through",
    () =>
      story(
        ...ready,
        as(adminPermissions),
        modes(),
        allowance({
          paused: {
            reason: "paymentMethodRequired",
            resetsAt: DateTime.makeUnsafe("2026-12-01T00:00:00Z"),
          },
        }),
        Story.when(request(1, 6_000)),
        Story.rejected(
          LimitReached.make({
            reason: "paymentMethodRequired",
            resetsAt: DateTime.makeUnsafe("2026-12-01T00:00:00Z"),
          }),
        ),
        Story.then(boost(1)),
        Story.then(ceiling),
        allowance(),
        Story.when(request(1, 6_000)),
        Story.then(boost(1), requested(request(1, 6_000), 6_000)),
        Story.then(ceiling, committed(1, 6_000)),
        ...holdPutOff(),
      ),
  );

  it.effect("in another currency than the account's: never converted", () =>
    story(
      ...ready,
      as(adminPermissions),
      modes(),
      allowance(),
      Story.when(RequestBoost.make({ ...request(1, 6000), currency: usd })),
      Story.rejected(CurrencyMismatch.make({ expected: eur, given: usd })),
      Story.then(ceiling),
    ),
  );

  it.effect("a ceiling in another currency than the boost refuses it", () =>
    story(
      Story.clock(now),
      Story.given(adAccount, connected()),
      Story.given(
        ceiling,
        SpendingAllowed.make({
          workspaceId: ws,
          ceiling: { amount: 10000, currency: usd },
          by: owner,
        }),
      ),
      as(adminPermissions),
      modes(),
      allowance(),
      Story.when(request(1, 6_000)),
      Story.rejected(CurrencyMismatch.make({ expected: usd, given: eur })),
    ),
  );

  it.effect("while no owner allowed the account to spend", () =>
    story(
      Story.clock(now),
      Story.given(adAccount, connected()),
      as(adminPermissions),
      modes(),
      allowance(),
      Story.when(request(1, 6_000)),
      Story.rejected(SpendingOff.make()),
    ),
  );

  it.effect("when another workspace holds the network account's spending", () =>
    story(
      Story.clock(now),
      Story.given(adAccount, connected()),
      Story.given(ceiling, allowed(10_000, otherWs)),
      as(adminPermissions),
      modes(),
      allowance(),
      Story.when(request(1, 6_000)),
      Story.rejected(HeldElsewhere.make()),
    ),
  );

  it.effect("when the server does not spend on the network", () =>
    story(
      ...ready,
      as(adminPermissions),
      modes({ meta: "read", google: "read" }),
      allowance(),
      Story.when(request(1, 6_000)),
      Story.rejected(SpendingUnavailable.make({ network: "meta" })),
    ),
  );

  it.effect("when the network does not let the account run ads", () =>
    story(
      ...ready,
      Story.given(
        adAccount,
        AccountFactsRecorded.make({ name: "Synthetic ads", status: "unsettled" }),
      ),
      as(adminPermissions),
      modes(),
      allowance(),
      Story.when(request(1, 6_000)),
      Story.rejected(AccountUnusable.make({ status: "unsettled" })),
    ),
  );

  it.effect("on an account the workspace has not connected", () =>
    story(
      Story.clock(now),
      as(adminPermissions),
      modes(),
      allowance(),
      Story.when(request(1, 6_000)),
      Story.rejected(AdAccountNotFound.make({ adAccountId })),
    ),
  );

  it.effect("by a member without ads:spend, and by staff acting as a member", () =>
    story(
      ...ready,
      as(editorPermissions),
      modes(),
      allowance(),
      Story.when(request(1, 6_000)),
      Story.rejected(MissingPermission.make({ permission: "ads:spend" })),
      as(adminPermissions, {
        _tag: "Session",
        secondFactor: false,
        impersonatedBy: UserId.make("staff-1"),
      }),
      modes(),
      allowance(),
      Story.when(request(1, 6_000)),
      Story.rejected(MissingPermission.make({ permission: "ads:spend" })),
      as(adminPermissions, { _tag: "Session", secondFactor: false }, otherWs),
      modes(),
      allowance(),
      Story.when(request(1, 6_000)),
      Story.rejected(MissingPermission.make({ permission: "ads:spend" })),
    ),
  );

  it.effect("when it breaks Peal's rules, each named", () =>
    story(
      ...ready,
      as(adminPermissions),
      modes(),
      allowance(),
      Story.when(request(1, 0, "2026-12-01T09:00:00Z", "2026-12-01T20:00:00Z")),
      Story.rejected(InvalidBoost.make({ violations: ["budgetEmpty", "runTooShort"] })),
      Story.when(request(1, 6_000, "2026-12-01T09:00:00Z", "2027-04-01T09:00:00Z")),
      Story.rejected(InvalidBoost.make({ violations: ["runTooLong"] })),
      Story.when(request(1, 6_000, "2027-02-01T09:00:00Z", "2027-02-08T09:00:00Z")),
      Story.rejected(InvalidBoost.make({ violations: ["startsTooFarAhead"] })),
      Story.when(toFrance(request(1, 6_000), null, null)),
      Story.rejected(InvalidBoost.make({ violations: ["beneficiaryRequired"] })),
      Story.when(RequestBoost.make({ ...request(1, 6000), specialAdCategory: "housing" })),
      Story.rejected(InvalidBoost.make({ violations: ["specialCategory"] })),
      Story.when(request(1, 6_000, "2026-11-01T09:00:00Z", "2026-11-20T09:00:00Z")),
      Story.rejected(InvalidBoost.make({ violations: ["endsBeforeStart"] })),
      Story.then(ceiling),
    ),
  );

  it.effect("an audience in the EU is boosted once it names who benefits and who pays", () =>
    story(
      ...ready,
      as(adminPermissions),
      modes(),
      allowance(),
      Story.when(toFrance(request(1, 6_000), "Synthetic beneficiary", "Synthetic payer")),
      Story.then(
        boost(1),
        requested(toFrance(request(1, 6_000), "Synthetic beneficiary", "Synthetic payer"), 6_000),
      ),
      Story.then(ceiling, committed(1, 6_000)),
      ...holdPutOff(),
    ),
  );
});
