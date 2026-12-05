import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { AdAccountConnected } from "../src/AdAccount/ConnectAdAccount.command.ts";
import { LimitReached } from "../src/Boost/LimitReached.rejection.ts";
import {
  AccountUnusable,
  BoostExists,
  CeilingExceeded,
  InvalidBoost,
  SpendCommitted,
  SpendingOff,
} from "../src/Boost/RequestBoost.command.ts";
import { AdjustCommitment } from "../src/Ceiling/AdjustCommitment.command.ts";
import { CommitmentAdjusted } from "../src/Ceiling/CommitmentAdjusted.event.ts";
import { ReserveSpend } from "../src/Ceiling/ReserveSpend.command.ts";
import { CurrencyMismatch } from "../src/CurrencyMismatch.rejection.ts";
import {
  adAccount,
  adAccountId,
  adminPermissions,
  allowance,
  allowed,
  as,
  at,
  boostId,
  ceiling,
  connected,
  editorPermissions,
  eur,
  euros,
  metaAccount,
  modes,
  month,
  now,
  story,
  usd,
  ws,
} from "./fixtures.ts";

const ready = [
  Story.clock(now),
  Story.given(adAccount, connected()),
  Story.given(ceiling, allowed(10_000)),
] as const;

const franceTargeting = { countries: ["FR"], ageMin: 18, ageMax: 65 };
const threeDaysLater = DateTime.add(at(now), { days: 3 });
const touchedMonths = [month("2026-11"), month("2026-12")];

const reserve = (n: number, amount: number, overrides: Partial<ReserveSpend> = {}) =>
  ReserveSpend.make({
    commitmentId: boostId(n),
    adAccountId,
    budget: { _tag: "Lifetime", amount },
    currency: eur,
    startsAt: null,
    endsAt: threeDaysLater,
    targeting: franceTargeting,
    specialAdCategory: "none",
    beneficiary: "Synthetic Co",
    payer: "Synthetic Co",
    ...overrides,
  });

describe("standalone spending reservations share the ceiling's atomic invariants", () => {
  it.effect("reserves spend atomically against the ceiling and rejects when exceeded", () =>
    story(
      ...ready,
      as(adminPermissions),
      modes(),
      allowance(),
      Story.when(reserve(1, 6_000)),
      Story.then(
        ceiling,
        SpendCommitted.make({
          boostId: boostId(1),
          workspaceId: ws,
          months: touchedMonths,
          committed: 6_000,
        }),
      ),
      Story.replied({
        committed: 6_000,
        months: touchedMonths,
      }),
      Story.when(reserve(2, 4_001)),
      Story.rejected(
        CeilingExceeded.make({
          ceiling: euros(10_000),
          month: month("2026-11"),
          committed: 6_000,
          requested: 4_001,
        }),
      ),
      Story.when(reserve(1, 1_000)),
      Story.rejected(BoostExists.make({ boostId: boostId(1) })),
    ),
  );

  it.effect(
    "rejects currency mismatch, missing permission, spending off, and paused managedAds",
    () =>
      story(
        ...ready,
        modes(),
        allowance(),
        as(editorPermissions),
        Story.when(reserve(1, 1_000)),
        Story.rejected(MissingPermission.make({ permission: "ads:spend" })),
        as(adminPermissions),
        Story.when(reserve(1, 1_000, { currency: usd })),
        Story.rejected(CurrencyMismatch.make({ expected: eur, given: usd })),
        allowance({
          paused: {
            reason: "planAllowanceReached",
            resetsAt: DateTime.makeUnsafe("2027-01-01T00:00:00Z"),
          },
        }),
        Story.when(reserve(1, 1_000)),
        Story.rejected(
          LimitReached.make({
            reason: "planAllowanceReached",
            resetsAt: DateTime.makeUnsafe("2027-01-01T00:00:00Z"),
          }),
        ),
      ),
  );

  it.effect(
    "refuses when spending is off, account is unusable, or DSA/special category rules fail",
    () =>
      story(
        Story.clock(now),
        Story.given(adAccount, connected(ws, eur)),
        as(adminPermissions),
        modes(),
        allowance(),
        Story.when(reserve(1, 1_000)),
        Story.rejected(SpendingOff.make()),
        Story.given(ceiling, allowed(10_000)),
        Story.when(reserve(2, 1_000, { beneficiary: null, payer: null })),
        Story.rejected(InvalidBoost.make({ violations: ["beneficiaryRequired"] })),
        Story.when(reserve(3, 1_000, { specialAdCategory: "housing" })),
        Story.rejected(InvalidBoost.make({ violations: ["specialCategory"] })),
      ),
  );

  it.effect(
    "releases a reservation monotonically through AdjustCommitment when pre-spend fails",
    () =>
      story(
        ...ready,
        as(adminPermissions),
        modes(),
        allowance(),
        Story.when(reserve(1, 8_000)),
        Story.then(
          ceiling,
          SpendCommitted.make({
            boostId: boostId(1),
            workspaceId: ws,
            months: touchedMonths,
            committed: 8_000,
          }),
        ),
        Story.when(
          AdjustCommitment.make({
            networkAccountId: metaAccount,
            boostId: boostId(1),
            committed: 0,
            standing: "closed",
          }),
        ),
        Story.then(
          ceiling,
          CommitmentAdjusted.make({
            boostId: boostId(1),
            committed: 0,
            standing: "closed",
          }),
        ),
        // Once released, a new 10_000 reservation fits under the 10_000 ceiling.
        Story.when(reserve(2, 10_000)),
        Story.then(
          ceiling,
          SpendCommitted.make({
            boostId: boostId(2),
            workspaceId: ws,
            months: touchedMonths,
            committed: 10_000,
          }),
        ),
      ),
  );

  it.effect("refuses disabled accounts", () => {
    const base = connected();
    return story(
      Story.clock(now),
      Story.given(
        adAccount,
        AdAccountConnected.make({
          workspaceId: base.workspaceId,
          connectionId: base.connectionId,
          connectedBy: base.connectedBy,
          name: base.name,
          currency: base.currency,
          timeZone: base.timeZone,
          status: "disabled",
        }),
      ),
      Story.given(ceiling, allowed(10_000)),
      as(adminPermissions),
      modes(),
      allowance(),
      Story.when(reserve(1, 1_000)),
      Story.rejected(AccountUnusable.make({ status: "disabled" })),
    );
  });
});
