import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { CurrentTerms } from "../src/CurrentTerms.context.ts";
import { ClaimUsage, NotCurrentPeriod, PeriodOpened, UsageClaimed } from "../src/Period/ClaimUsage.command.ts";
import { LimitReached } from "../src/Period/LimitReached.rejection.ts";
import { endOf } from "../src/Period/Period.id.ts";
import { ReturnUsage, UsageReturned } from "../src/Period/ReturnUsage.command.ts";
import type { Terms } from "../src/RateCard.ts";
import { CustomerOpened, WorkspaceAdded, WorkspaceBilled } from "../src/Workspace/AddWorkspace.command.ts";
import { book, card, customer, december, metered, november, payer, payerWorkspace, story, subscription } from "./fixtures.ts";
import { Period } from "../src/Period/Period.aggregate.ts";
import { CalendarMonth, periodId } from "../src/Period/Period.id.ts";

// The posts a workspace gives a time in a month: counted on the book, bounded
// by the plan's posts a month, never priced and never reported.

const enrolled = [
  Story.given(customer, new CustomerOpened(), new WorkspaceAdded({ workspaceId: payer })),
  Story.given(payerWorkspace, new WorkspaceBilled({ customerId: payer })),
] as const;

const post = (units = 1) => new ClaimUsage({ workspaceId: payer, customerId: payer, month: november, meter: "posts", units });

const counted = (usedAfter: number) =>
  new UsageClaimed({ workspaceId: payer, meter: "posts", units: 1, usedAfter, billedAfter: 0, chargeAfter: 0, report: null });

/** A rate card whose starter plan allows one post a month. */
const onePostAMonth: Terms = {
  _tag: "Metered",
  card: { ...card, legacyPlans: { ...card.legacyPlans, starter: { ...card.legacyPlans.starter, scheduledPosts: 1 } } },
};

describe("the posts of a month", () => {
  it.effect("a post is counted on the book without a payment method, with nothing billed", () =>
    story(
      ...enrolled,
      Story.clock("2026-11-20T09:00:00Z"),
      Story.provide(CurrentTerms, metered),
      Story.when(post()),
      Story.then(book, new PeriodOpened(), counted(1)),
      Story.replied({ metered: true, used: 1 }),
    ),
  );

  it.effect("per-social-account pricing counts posts and reports none to the provider", () =>
    story(
      ...enrolled,
      Story.given(customer, subscription("active")),
      Story.clock("2026-11-20T09:00:00Z"),
      Story.provide(CurrentTerms, metered),
      Story.when(post()),
      Story.then(book, new PeriodOpened(), counted(1)),
      Story.when(post()),
      Story.then(book, counted(2)),
    ),
  );

  it.effect("a plan's posts a month bound them: past it, refused as the plan's", () =>
    story(
      ...enrolled,
      Story.given(customer, subscription("active", "starter")),
      Story.clock("2026-11-20T09:00:00Z"),
      Story.provide(CurrentTerms, onePostAMonth),
      Story.when(post()),
      Story.then(book, new PeriodOpened(), counted(1)),
      Story.when(post()),
      Story.rejected(
        new LimitReached({ meter: "posts", allowed: 1, used: 1, reason: "planIncluded", resetsAt: endOf(november) }),
      ),
    ),
  );

  it.effect("a post given back comes off the book, with nothing reported", () =>
    story(
      ...enrolled,
      Story.given(book, new PeriodOpened(), counted(1)),
      Story.clock("2026-11-20T09:00:00Z"),
      Story.provide(CurrentTerms, metered),
      Story.when(new ReturnUsage({ workspaceId: payer, customerId: payer, month: november, meter: "posts", units: 1 })),
      Story.then(
        book,
        new UsageReturned({ workspaceId: payer, meter: "posts", units: 1, usedAfter: 0, billedAfter: 0, chargeAfter: 0, report: null }),
      ),
    ),
  );

  it.effect("a post counts in the month it goes out, a later one included, never an earlier one", () =>
    story(
      ...enrolled,
      Story.clock("2026-11-20T09:00:00Z"),
      Story.provide(CurrentTerms, metered),
      Story.when(new ClaimUsage({ workspaceId: payer, customerId: payer, month: december, meter: "posts", units: 1 })),
      Story.then(Period.ref(periodId(payer, december)), new PeriodOpened(), counted(1)),
      Story.when(new ClaimUsage({ workspaceId: payer, customerId: payer, month: CalendarMonth.make("2026-10"), meter: "posts", units: 1 })),
      Story.rejected(new NotCurrentPeriod({ month: november })),
      Story.when(new ClaimUsage({ workspaceId: payer, customerId: payer, month: december, meter: "xApi", units: 1 })),
      Story.rejected(new NotCurrentPeriod({ month: november })),
    ),
  );
});
