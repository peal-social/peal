import { Story } from "@alchemy.run/domain/Story";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { Fact } from "../src/Announcements.ts";
import {
  BoostStarted,
  BoostUnconfirmed,
  type CallEnded,
} from "../src/Placement/EndCall.command.ts";
import { Network } from "../src/Placement/Network.external.ts";
import { OutcomeUnknown } from "../src/Placement/NetworkErrors.ts";
import { Placement } from "../src/Placement/Placement.saga.ts";
import { StartCall } from "../src/Placement/StartCall.command.ts";
import { allowed, boostId, ceiling, metaAccount, story, storyWith } from "./fixtures.ts";
import {
  askedBoost,
  boostFailed,
  builtHistory,
  letGo,
  done,
  ended,
  found,
  made,
  noCap,
  one,
  opened,
  place,
  started,
  stepCommandId,
  turnedOn,
} from "./placing.ts";

// A crash is the placement's run stopping at some point; the engine runs it
// again from its last finished step, and a step cut short runs again whole.
// Each story gives the history the crash left and runs the placement again.

const completed = Story.saga(Placement, boostId(1), { _tag: "Completed", result: undefined });

const startCampaign = (seq: number, before: ReadonlyArray<CallEnded> = []) =>
  [
    Story.call(Network.setRunning, { objectId: "campaign-1", running: true }),
    Story.succeed(Network.setRunning, undefined),
    Story.then(
      one,
      ...before,
      started(seq, "activateCampaign"),
      ended(seq, done("campaign-1")),
      BoostStarted.make(),
    ),
  ] as const;

const restOf = (seq: number) =>
  [
    ...made(seq, "createAdSet", "adSet", "adset-1", "campaign-1"),
    ...made(seq + 1, "createAd", "ad", "ad-1", "adset-1"),
    ...turnedOn(seq + 2, "activateAd", "ad-1"),
    ...turnedOn(seq + 3, "activateAdSet", "adset-1"),
    ...startCampaign(seq + 4),
  ] as const;

describe("a crash while making an object never makes it twice", () => {
  it.effect(
    "stopped after the call was recorded, before it left: looked up, found absent, then made",
    () =>
      story(
        ...askedBoost,
        Story.given(one, noCap, started(1, "createCampaign")),
        place,
        ...opened(false),
        Story.call(Network.find, {
          networkAccountId: metaAccount,
          boostId: boostId(1),
          object: "campaign",
        }),
        Story.succeed(Network.find, { _tag: "Absent" }),
        Story.then(one, ended(1, { _tag: "Absent" })),
        ...made(2, "createCampaign", "campaign", "campaign-1", null),
        ...restOf(3),
        completed,
      ),
  );

  it.effect(
    "stopped after the call was recorded by the step that runs again: its end goes under an id of its own",
    () =>
      story(
        ...askedBoost,
        Story.given(one, noCap),
        // The first run's request, recorded under the id the step's first command gets.
        Story.when(StartCall.make({ boostId: boostId(1), step: "createCampaign" }), {
          commandId: stepCommandId("Placement", "boost-1", "createCampaign/1", 1),
        }),
        Story.then(one, started(1, "createCampaign")),
        place,
        ...opened(false),
        Story.call(Network.find, {
          networkAccountId: metaAccount,
          boostId: boostId(1),
          object: "campaign",
        }),
        Story.succeed(Network.find, { _tag: "Absent" }),
        Story.then(one, ended(1, { _tag: "Absent" })),
        ...made(2, "createCampaign", "campaign", "campaign-1", null),
        ...restOf(3),
        completed,
      ),
  );

  it.effect(
    "stopped after the network made it, before its answer was recorded: found by its name, never made again",
    () =>
      story(
        ...askedBoost,
        Story.given(one, noCap, started(1, "createCampaign")),
        place,
        ...opened(false),
        Story.call(Network.find, { object: "campaign" }),
        Story.succeed(Network.find, { _tag: "Found", objectId: "campaign-1" }),
        Story.then(one, ended(1, found("campaign-1"))),
        ...restOf(2),
        completed,
      ),
  );

  it.effect(
    "stopped after the end was recorded: the object is kept, and nothing is sent for it",
    () =>
      story(
        ...askedBoost,
        Story.given(one, noCap, started(1, "createCampaign"), ended(1, done("campaign-1"))),
        place,
        ...opened(false),
        ...restOf(2),
        completed,
      ),
  );

  it.effect(
    "an answer lost that the network cannot settle waits for the next attempt, which looks again before making",
    () =>
      story(
        ...askedBoost,
        place,
        ...opened(),
        Story.call(Network.create, { object: "campaign" }),
        Story.fail(Network.create, OutcomeUnknown.make()),
        Story.call(Network.find, { object: "campaign" }),
        Story.succeed(Network.find, { _tag: "Unknown" }),
        Story.then(one, started(1, "createCampaign"), ended(1, { _tag: "Unknown" })),
        Story.advance("59 seconds"),
        Story.then(one),
        Story.advance("1 second"),
        ...opened(false),
        Story.call(Network.find, { object: "campaign" }),
        Story.succeed(Network.find, { _tag: "Found", objectId: "campaign-1" }),
        Story.then(one, started(2, "createCampaign"), ended(2, found("campaign-1"))),
        ...restOf(3),
        completed,
      ),
  );

  it.effect(
    "an adapter that breaks during the call counts as a lost answer: looked up, never sent again blindly",
    () =>
      story(
        ...askedBoost,
        place,
        ...opened(),
        Story.call(Network.create, { object: "campaign" }),
        Story.die(Network.create, new Error("socket closed")),
        Story.call(Network.find, { object: "campaign" }),
        Story.succeed(Network.find, { _tag: "Found", objectId: "campaign-1" }),
        Story.then(one, started(1, "createCampaign"), ended(1, found("campaign-1"))),
        ...restOf(2),
        completed,
      ),
  );
});

describe("a crash around the request that spends never runs it twice, nor unchecked", () => {
  it.effect(
    "stopped after the start was recorded, before it left: read back as paused, it is checked against the ceiling again, then started",
    () =>
      story(
        ...askedBoost,
        Story.given(one, ...builtHistory, started(6, "activateCampaign")),
        place,
        ...opened(false),
        Story.call(Network.isRunning, { networkAccountId: metaAccount, objectId: "campaign-1" }),
        Story.succeed(Network.isRunning, { _tag: "Found", running: false }),
        ...startCampaign(7, [ended(6, { _tag: "Absent" })]),
        completed,
      ),
  );

  it.effect(
    "stopped before the start left, and the owner lowered the ceiling meanwhile: the boost fails, nothing having run",
    () =>
      story(
        ...askedBoost,
        Story.given(one, ...builtHistory, started(6, "activateCampaign")),
        Story.given(ceiling, allowed(5_000)),
        place,
        ...opened(false),
        Story.call(Network.isRunning, { objectId: "campaign-1" }),
        Story.succeed(Network.isRunning, { _tag: "Found", running: false }),
        Story.then(one, ended(6, { _tag: "Absent" }), boostFailed("ceilingExceeded")),
        ...letGo(),
        completed,
      ),
  );

  it.effect(
    "stopped after the network turned it on, before the answer was recorded: read back as running, the boost starts",
    () =>
      story(
        ...askedBoost,
        Story.given(one, ...builtHistory, started(6, "activateCampaign")),
        place,
        ...opened(false),
        Story.call(Network.isRunning, { objectId: "campaign-1" }),
        Story.succeed(Network.isRunning, { _tag: "Found", running: true }),
        Story.then(one, ended(6, found("campaign-1")), BoostStarted.make()),
        completed,
      ),
  );

  it.effect(
    "stopped with the start in flight, and the network cannot say: unconfirmed, for a person, never sent again",
    () =>
      story(
        ...askedBoost,
        Story.given(one, ...builtHistory, started(6, "activateCampaign")),
        place,
        ...opened(false),
        Story.call(Network.isRunning, { objectId: "campaign-1" }),
        Story.succeed(Network.isRunning, { _tag: "Unknown" }),
        Story.then(one, ended(6, { _tag: "Unknown" }), BoostUnconfirmed.make()),
        completed,
      ),
  );

  it.effect("stopped after the boost started: nothing is sent, and nothing recorded", () =>
    story(
      ...askedBoost,
      Story.given(
        one,
        ...builtHistory,
        started(6, "activateCampaign"),
        ended(6, done("campaign-1")),
        BoostStarted.make(),
      ),
      place,
      Story.then(one),
      completed,
    ),
  );

  it.effect(
    "stopped while turning on the ad: read back and sent again, as turning on sets a state",
    () =>
      story(
        ...askedBoost,
        Story.given(
          one,
          noCap,
          started(1, "createCampaign"),
          ended(1, done("campaign-1")),
          started(2, "createAdSet"),
          ended(2, done("adset-1")),
          started(3, "createAd"),
          ended(3, done("ad-1")),
          started(4, "activateAd"),
        ),
        place,
        ...opened(false),
        Story.call(Network.isRunning, { objectId: "ad-1" }),
        Story.succeed(Network.isRunning, { _tag: "Found", running: false }),
        Story.then(one, ended(4, { _tag: "Absent" })),
        ...turnedOn(5, "activateAd", "ad-1"),
        ...turnedOn(6, "activateAdSet", "adset-1"),
        ...startCampaign(7),
        completed,
      ),
  );

  it.effect(
    "waiting between attempts survives a restart: the wait is durable, and the next attempt comes on time",
    () =>
      story(
        ...askedBoost,
        place,
        ...opened(),
        Story.call(Network.create, { object: "campaign" }),
        Story.fail(Network.create, OutcomeUnknown.make()),
        Story.call(Network.find, { object: "campaign" }),
        Story.succeed(Network.find, { _tag: "Unknown" }),
        Story.then(one, started(1, "createCampaign"), ended(1, { _tag: "Unknown" })),
        Story.saga(Placement, boostId(1), { _tag: "Running" }),
        Story.advance("1 minute"),
        ...opened(false),
        Story.call(Network.find, { object: "campaign" }),
        Story.succeed(Network.find, { _tag: "Absent" }),
        ...made(2, "createCampaign", "campaign", "campaign-1", null),
        ...restOf(3),
        completed,
      ),
  );
});

describe("a boost that starts is told once", () => {
  it.effect(
    "placed after a crash, it is told started once, with its budget and who asked, keyed by its event",
    () => {
      const told: Array<Fact> = [];
      return storyWith(undefined, told)(
        ...askedBoost,
        Story.given(one, noCap, started(1, "createCampaign")),
        place,
        ...opened(false),
        Story.call(Network.find, {
          networkAccountId: metaAccount,
          boostId: boostId(1),
          object: "campaign",
        }),
        Story.succeed(Network.find, { _tag: "Absent" }),
        Story.then(one, ended(1, { _tag: "Absent" })),
        ...made(2, "createCampaign", "campaign", "campaign-1", null),
        ...restOf(3),
        completed,
      ).pipe(
        Effect.andThen(
          Effect.sync(() => {
            assert.deepStrictEqual(
              told.map((fact) => (fact._tag === "BoostChanged" ? fact.change : fact._tag)),
              ["started"],
            );
            const [started] = told;
            assert.strictEqual(started?._tag === "BoostChanged" && started.boostId, boostId(1));
            assert.ok(started?.eventId.startsWith(`Boost/${boostId(1)}:`));
          }),
        ),
      );
    },
  );
});
