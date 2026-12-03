import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import type { Outcome } from "../src/Boost/BoostState.ts";
import { BoostCompleted, CompleteBoost } from "../src/Boost/CompleteBoost.command.ts";
import { CommitmentAdjusted } from "../src/Ceiling/CommitmentAdjusted.event.ts";
import { SpendingStopped } from "../src/Ceiling/SpendingStopped.event.ts";
import { AccountChecked } from "../src/Placement/CheckAccount.command.ts";
import { BoostStarted, BoostUnconfirmed, EndCall } from "../src/Placement/EndCall.command.ts";
import { Network } from "../src/Placement/Network.external.ts";
import { OutcomeUnknown } from "../src/Placement/NetworkErrors.ts";
import {
  NetworkRefused,
  NetworkUnavailable,
  TokenRejected,
} from "../src/Placement/NetworkErrors.ts";
import { Placement } from "../src/Placement/Placement.saga.ts";
import { NotPromotable, Posts } from "../src/Placement/Posts.external.ts";
import {
  adAccount,
  adminPermissions,
  allowed,
  as,
  boostId,
  ceiling,
  committed,
  connected,
  holdPutOff,
  metaAccount,
  allowance,
  modes,
  now,
  requested,
  story,
  storyWith,
  usd,
} from "./fixtures.ts";
import {
  asked,
  askedBoost,
  boostFailed,
  builtFrom,
  builtHistory,
  described,
  done,
  ended,
  facts,
  found,
  held,
  letGo,
  noCap,
  one,
  opened,
  place,
  started,
} from "./placing.ts";

const unavailableCheck = [
  Story.call(Network.describe, {}),
  Story.fail(Network.describe, NetworkUnavailable.make({ code: null, retryAfterMillis: null })),
] as const;

const refusedForNow: Outcome = { _tag: "Refused", kind: "unavailable", code: null };

/** Six attempts the network turns away at the check, two hours in all. */
const exhausted = [
  ...held,
  ...unavailableCheck,
  ...(["1 minute", "5 minutes", "15 minutes", "30 minutes", "60 minutes"] as const).flatMap(
    (wait) => [Story.advance(wait), ...held, ...unavailableCheck],
  ),
] as const;

const completed = Story.saga(Placement, boostId(1), { _tag: "Completed", result: undefined });

describe("a boost is placed: made paused, then turned on from the innermost out", () => {
  it.effect(
    "each request is recorded before it leaves and when it ends; the campaign turned on last starts the boost",
    () =>
      story(
        ...askedBoost,
        place,
        ...opened(),
        ...builtFrom(1),
        Story.call(Network.setRunning, {
          networkAccountId: metaAccount,
          objectId: "campaign-1",
          running: true,
        }),
        Story.succeed(Network.setRunning, undefined),
        Story.then(
          one,
          started(6, "activateCampaign"),
          ended(6, { _tag: "Done", objectId: "campaign-1" }),
          BoostStarted.make(),
        ),
        Story.then(ceiling),
        completed,
      ),
  );

  it.effect(
    "a lost answer on the request that spends, which the network cannot settle, leaves the boost unconfirmed and still counted: nothing is sent again",
    () =>
      story(
        ...askedBoost,
        place,
        ...opened(),
        ...builtFrom(1),
        Story.call(Network.setRunning, { objectId: "campaign-1", running: true }),
        Story.fail(Network.setRunning, OutcomeUnknown.make()),
        Story.call(Network.isRunning, { objectId: "campaign-1" }),
        Story.succeed(Network.isRunning, { _tag: "Unknown" }),
        Story.then(
          one,
          started(6, "activateCampaign"),
          ended(6, { _tag: "Unknown" }),
          BoostUnconfirmed.make(),
        ),
        Story.then(ceiling),
        Story.state(
          ceiling,
          (s) => s.commitments[0]?.committed === 6_000 && s.commitments[0]?.standing === "open",
        ),
        completed,
      ),
  );

  it.effect(
    "a lost answer on the request that spends, read back as running, starts the boost",
    () =>
      story(
        ...askedBoost,
        place,
        ...opened(),
        ...builtFrom(1),
        Story.call(Network.setRunning, { objectId: "campaign-1", running: true }),
        Story.fail(Network.setRunning, OutcomeUnknown.make()),
        Story.call(Network.isRunning, { objectId: "campaign-1" }),
        Story.succeed(Network.isRunning, { _tag: "Found", running: true }),
        Story.then(
          one,
          started(6, "activateCampaign"),
          ended(6, found("campaign-1")),
          BoostStarted.make(),
        ),
        completed,
      ),
  );
});

describe("the account and the post are checked as they are now, before anything is made", () => {
  it.effect(
    "an account whose currency changed at the network fails the boost: never converted",
    () =>
      story(
        ...askedBoost,
        place,
        ...held,
        ...described(facts({ currency: usd })),
        Story.then(one, boostFailed("currencyMismatch")),
        ...letGo(),
        completed,
      ),
  );

  it.effect("an account the network no longer lets run ads fails the boost", () =>
    story(
      ...askedBoost,
      place,
      ...held,
      ...described(facts({ status: "disabled" })),
      Story.then(one, boostFailed("accountUnusable")),
      ...letGo(),
      completed,
    ),
  );

  it.effect("a post publishing cannot hold for the boost fails it, nothing made", () =>
    story(
      ...askedBoost,
      place,
      Story.call(Posts.hold, { boostId: boostId(1) }),
      Story.fail(Posts.hold, NotPromotable.make({ reason: "notFeedPost" })),
      Story.then(one, boostFailed("postNotPromotable")),
      ...letGo(),
      completed,
    ),
  );

  it.effect("a token the network refuses fails the boost: the person signs in again", () =>
    story(
      ...askedBoost,
      place,
      ...held,
      Story.call(Network.describe, {}),
      Story.fail(Network.describe, TokenRejected.make()),
      Story.then(one, boostFailed("reconnectNeeded")),
      ...letGo(),
      completed,
    ),
  );

  it.effect(
    "the account's own spend cap, as the network gives it, must leave room for every boost that may still spend",
    () =>
      story(
        ...askedBoost,
        Story.given(ceiling, committed(2, 1_500)),
        place,
        ...held,
        // 10,000 capped, 3,000 spent: 7,000 left, less boost 2's 1,500, is less than 6,000.
        ...described(facts({ spendCap: 10_000, amountSpent: 3_000 })),
        Story.then(one, AccountChecked.make({ cap: { spendCap: 10000, amountSpent: 3000 } })),
        ...builtFrom(1),
        Story.then(one, boostFailed("accountSpendCap")),
        ...letGo(),
        completed,
      ),
  );

  it.effect(
    "a server whose operator turned spending off since the boost was asked fails it before it runs",
    () =>
      storyWith({ meta: "read", google: "read" })(
        ...askedBoost,
        place,
        ...opened(),
        ...builtFrom(1),
        Story.then(one, boostFailed("spendingUnavailable")),
        ...letGo(),
        completed,
      ),
  );

  it.effect("spending stopped by the owner since the boost was asked fails it before it runs", () =>
    story(
      ...askedBoost,
      Story.given(ceiling, SpendingStopped.make({ cause: "owner" })),
      place,
      ...opened(),
      ...builtFrom(1),
      Story.then(one, boostFailed("spendingOff")),
      ...letGo(),
      completed,
    ),
  );
});

describe("the network refuses", () => {
  it.effect(
    "a refusal of its own fails the boost with the network's code, never its message; what was made stays paused",
    () =>
      story(
        ...askedBoost,
        place,
        ...opened(),
        Story.call(Network.create, { object: "campaign" }),
        Story.fail(
          Network.create,
          NetworkRefused.make({ kind: "budgetTooLow", code: "graph100.1885272" }),
        ),
        Story.then(
          one,
          started(1, "createCampaign"),
          ended(1, { _tag: "Refused", kind: "budgetTooLow", code: "graph100.1885272" }),
          boostFailed("budgetTooLow", "graph100.1885272"),
        ),
        ...letGo(),
        completed,
      ),
  );

  it.effect(
    "a refusal for now is tried again after 1, 5, 15, 30 and 60 minutes; then the boost fails, nothing having run",
    () =>
      story(
        ...askedBoost,
        place,
        ...held,
        ...unavailableCheck,
        Story.advance("1 minute"),
        ...held,
        ...unavailableCheck,
        Story.advance("5 minutes"),
        ...held,
        ...unavailableCheck,
        Story.advance("15 minutes"),
        ...held,
        ...unavailableCheck,
        Story.advance("30 minutes"),
        ...held,
        ...unavailableCheck,
        Story.advance("59 minutes"),
        Story.then(one),
        Story.advance("1 minute"),
        ...held,
        ...unavailableCheck,
        Story.then(one, boostFailed("networkUnavailable")),
        ...letGo(),
        completed,
      ),
  );

  it.effect(
    "giving up after the campaign was told to run holds it paused first, then fails the boost",
    () =>
      story(
        ...askedBoost,
        Story.given(one, ...builtHistory, started(6, "activateCampaign"), ended(6, refusedForNow)),
        place,
        ...exhausted,
        Story.call(Network.setRunning, { objectId: "campaign-1", running: false }),
        Story.succeed(Network.setRunning, undefined),
        Story.then(
          one,
          started(7, "pause"),
          ended(7, done("campaign-1")),
          boostFailed("networkUnavailable"),
        ),
        ...letGo(),
        completed,
      ),
  );

  it.effect(
    "giving up when the network cannot confirm the pause leaves the boost unconfirmed and counted, for a person",
    () =>
      story(
        ...askedBoost,
        Story.given(one, ...builtHistory, started(6, "activateCampaign"), ended(6, refusedForNow)),
        place,
        ...exhausted,
        Story.call(Network.setRunning, { objectId: "campaign-1", running: false }),
        Story.fail(Network.setRunning, OutcomeUnknown.make()),
        Story.call(Network.isRunning, { objectId: "campaign-1" }),
        Story.succeed(Network.isRunning, { _tag: "Unknown" }),
        Story.then(
          one,
          started(7, "pause"),
          ended(7, { _tag: "Unknown" }),
          BoostUnconfirmed.make(),
        ),
        Story.then(ceiling),
        Story.state(ceiling, (s) => s.commitments[0]?.committed === 6_000),
        completed,
      ),
  );
});

describe("a boost's end", () => {
  it.effect(
    "a running boost completes at its end; its commitment stays counted, closed, and its post is let go",
    () =>
      story(
        ...askedBoost,
        Story.given(
          one,
          ...builtHistory,
          started(6, "activateCampaign"),
          ended(6, done("campaign-1")),
          BoostStarted.make(),
        ),
        Story.when(CompleteBoost.make({ boostId: boostId(1) })),
        Story.then(one),
        Story.clock("2026-12-08T09:00:00Z"),
        Story.when(CompleteBoost.make({ boostId: boostId(1) })),
        Story.then(one, BoostCompleted.make()),
        Story.then(
          ceiling,
          CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "closed" }),
        ),
        Story.call(Posts.release, { boostId: boostId(1) }),
        Story.succeed(Posts.release, undefined),
      ),
  );

  it.effect(
    "a start under way at its end completes the boost once it lands: it ran, and its end passed",
    () =>
      story(
        ...askedBoost,
        Story.given(one, ...builtHistory, started(6, "activateCampaign")),
        Story.clock("2026-12-08T09:00:00Z"),
        // The end finds the start under way, which the placement settles.
        Story.when(CompleteBoost.make({ boostId: boostId(1) })),
        Story.then(one),
        Story.when(EndCall.make({ boostId: boostId(1), seq: 6, outcome: done("campaign-1") })),
        Story.then(one, ended(6, done("campaign-1")), BoostStarted.make(), BoostCompleted.make()),
        Story.then(
          ceiling,
          CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "closed" }),
        ),
        Story.call(Posts.release, { boostId: boostId(1) }),
        Story.succeed(Posts.release, undefined),
        Story.state(one, (s) => s._tag === "Asked" && s.status._tag === "Completed"),
      ),
  );

  it.effect(
    "a start under way at its end that the network cannot confirm completes the boost too, counted",
    () =>
      story(
        ...askedBoost,
        Story.given(one, ...builtHistory, started(6, "activateCampaign")),
        Story.clock("2026-12-08T09:00:00Z"),
        Story.when(CompleteBoost.make({ boostId: boostId(1) })),
        Story.then(one),
        Story.when(EndCall.make({ boostId: boostId(1), seq: 6, outcome: { _tag: "Unknown" } })),
        Story.then(
          one,
          ended(6, { _tag: "Unknown" }),
          BoostUnconfirmed.make(),
          BoostCompleted.make(),
        ),
        Story.then(
          ceiling,
          CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "closed" }),
        ),
        Story.call(Posts.release, { boostId: boostId(1) }),
        Story.succeed(Posts.release, undefined),
      ),
  );

  it.effect("a boost still being placed at its end fails, nothing having run", () =>
    story(
      ...askedBoost,
      Story.given(one, noCap),
      Story.clock("2026-12-08T09:00:00Z"),
      Story.when(CompleteBoost.make({ boostId: boostId(1) })),
      Story.then(one, boostFailed("runOver")),
      ...letGo(),
    ),
  );

  it.effect("the end is armed when the boost is asked, and fires on its own", () =>
    story(
      Story.clock(now),
      Story.given(adAccount, connected()),
      Story.given(ceiling, allowed(10_000)),
      as(adminPermissions),
      modes(),
      allowance(),
      Story.when(asked),
      Story.then(one, requested(asked, 6_000)),
      Story.then(ceiling, committed(1, 6_000)),
      ...holdPutOff(),
      Story.clock("2026-12-08T09:00:00Z"),
      Story.then(one, boostFailed("runOver")),
      ...letGo(),
      // Its wait over, the placement finds the boost settled and sends nothing.
      completed,
    ),
  );
});
