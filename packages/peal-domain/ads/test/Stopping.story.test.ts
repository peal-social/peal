import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { UserId } from "peal-domain-shared/User.id";
import { BoostNotFound } from "../src/Boost/BoostNotFound.rejection.ts";
import { BoostPaused, PauseAsked, PauseBoost } from "../src/Boost/PauseBoost.command.ts";
import { BoostResumed, ResumeAsked, ResumeBoost } from "../src/Boost/ResumeBoost.command.ts";
import {
  BoostStopped,
  CallInFlight,
  StopAsked,
  StopBoost,
  StopNotConfirmed,
} from "../src/Boost/StopBoost.command.ts";
import { CommitmentAdjusted } from "../src/Ceiling/CommitmentAdjusted.event.ts";
import { BoostStarted, BoostUnconfirmed, EndCall } from "../src/Placement/EndCall.command.ts";
import { Network } from "../src/Placement/Network.external.ts";
import { OutcomeUnknown } from "../src/Placement/NetworkErrors.ts";
import { Posts } from "../src/Placement/Posts.external.ts";
import { StartCall } from "../src/Placement/StartCall.command.ts";
import { StopId, Stopping } from "../src/Placement/Stopping.saga.ts";
import {
  adAccount,
  adminPermissions,
  allowed,
  as,
  boostId,
  ceiling,
  committed,
  connected,
  editorPermissions,
  metaAccount,
  otherWs,
  request,
  requested,
  story,
} from "./fixtures.ts";
import { builtHistory, done, ended, noCap, one, started, stepCommandId } from "./placing.ts";

const stop = StopBoost.make({ boostId: boostId(1) });
const lifetime = request(1, 6_000);
const daily = request(1, 500, "2026-12-01T09:00:00Z", "2026-12-08T09:00:00Z", {
  _tag: "Daily",
  amount: 500,
});

// Boost 1 asked, then placed and running since 1 December, 09:00.
const running = (asked = lifetime, amount = 6_000) =>
  [
    Story.clock("2026-11-30T09:00:00Z"),
    Story.given(adAccount, connected()),
    Story.given(ceiling, allowed(10_000), committed(1, amount)),
    Story.given(one, requested(asked, amount), ...builtHistory, started(6, "activateCampaign")),
    Story.clock("2026-12-01T09:00:00Z"),
    Story.given(one, ended(6, done("campaign-1")), BoostStarted.make()),
  ] as const;

const letGo = (amount: number) =>
  [
    Story.then(
      ceiling,
      CommitmentAdjusted.make({ boostId: boostId(1), committed: amount, standing: "closed" }),
    ),
    Story.call(Posts.release, { boostId: boostId(1) }),
    Story.succeed(Posts.release, undefined),
  ] as const;

const paused = () =>
  [
    Story.call(Network.setRunning, {
      networkAccountId: metaAccount,
      objectId: "campaign-1",
      running: false,
    }),
    Story.succeed(Network.setRunning, undefined),
  ] as const;

describe("a member stops a boost", () => {
  it.effect(
    "one still being placed, with nothing under way, stops at once and commits nothing",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(adAccount, connected()),
        Story.given(ceiling, allowed(10_000), committed(1, 6_000)),
        Story.given(one, requested(lifetime, 6_000), noCap),
        as(adminPermissions),
        Story.when(stop),
        Story.then(one, BoostStopped.make({ committed: 0 })),
        Story.replied({ status: "Stopped" as const, stopping: false }),
        ...letGo(0),
      ),
  );

  it.effect(
    "one with a request under way is refused for a moment: whether it landed is not known yet",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(adAccount, connected()),
        Story.given(ceiling, allowed(10_000), committed(1, 6_000)),
        Story.given(one, requested(lifetime, 6_000), noCap, started(1, "createCampaign")),
        as(adminPermissions),
        Story.when(stop),
        Story.rejected(CallInFlight.make()),
      ),
  );

  it.effect(
    "one with a pause or resume already asked is refused until it settles, so Stopping never races Pausing",
    () =>
      story(
        ...running(),
        Story.given(one, PauseAsked.make()),
        as(adminPermissions),
        Story.when(stop),
        Story.rejected(CallInFlight.make()),
      ),
  );

  it.effect("a stop while a resume is pending is refused until it settles", () =>
    story(
      ...running(),
      Story.given(
        one,
        PauseAsked.make(),
        started(7, "pause"),
        ended(7, done("campaign-1")),
        BoostPaused.make(),
        ResumeAsked.make(),
      ),
      as(adminPermissions),
      Story.when(stop),
      Story.rejected(CallInFlight.make()),
    ),
  );

  it.effect("a pause while a stop is pending is refused until the stop settles", () =>
    story(
      ...running(),
      Story.given(one, StopAsked.make()),
      as(adminPermissions),
      Story.when(PauseBoost.make({ boostId: boostId(1) })),
      Story.rejected(CallInFlight.make()),
    ),
  );

  it.effect("a resume while a stop is pending is refused until the stop settles", () =>
    story(
      ...running(),
      Story.given(
        one,
        PauseAsked.make(),
        started(7, "pause"),
        ended(7, done("campaign-1")),
        BoostPaused.make(),
        StopAsked.make(),
      ),
      as(adminPermissions),
      Story.when(ResumeBoost.make({ boostId: boostId(1) })),
      Story.rejected(CallInFlight.make()),
    ),
  );

  it.effect("a placement pause call cannot claim a stop's StartCall slot", () =>
    story(
      Story.clock("2026-11-30T09:00:00Z"),
      Story.given(adAccount, connected()),
      Story.given(ceiling, allowed(10_000), committed(1, 6_000)),
      Story.given(
        one,
        requested(lifetime, 6_000),
        ...builtHistory,
        started(6, "activateCampaign"),
        ended(6, { _tag: "Absent" }),
        StopAsked.make(),
      ),
      Story.when(StartCall.make({ boostId: boostId(1), step: "pause", purpose: "place" })),
      Story.then(one),
      Story.replied({ call: { _tag: "Stop" as const } }),
    ),
  );

  it.effect(
    "a running boost is stopped once the network confirms its campaign paused; a lifetime budget stays counted whole",
    () =>
      story(
        ...running(),
        Story.clock("2026-12-03T09:00:00Z"),
        as(adminPermissions),
        Story.when(stop),
        Story.then(one, StopAsked.make()),
        Story.replied({ status: "Active" as const, stopping: true }),
        ...paused(),
        Story.then(
          one,
          started(7, "pause"),
          ended(7, done("campaign-1")),
          BoostStopped.make({ committed: 6000 }),
        ),
        ...letGo(6_000),
      ),
  );

  it.effect(
    "a daily budget stopped after three days counts those days only, with what the network may add on each",
    () =>
      story(
        ...running(daily, 6_125),
        Story.clock("2026-12-03T09:00:00Z"),
        as(adminPermissions),
        Story.when(stop),
        Story.then(one, StopAsked.make()),
        ...paused(),
        // Tuesday to Thursday: three days at 175% of 500.
        Story.then(
          one,
          started(7, "pause"),
          ended(7, done("campaign-1")),
          BoostStopped.make({ committed: 2625 }),
        ),
        ...letGo(2_625),
      ),
  );

  it.effect("asked twice, done once", () =>
    story(
      ...running(),
      as(adminPermissions),
      Story.when(stop),
      Story.then(one, StopAsked.make()),
      Story.call(Network.setRunning, { running: false }),
      Story.then(one, started(7, "pause")),
      Story.when(stop),
      Story.then(one),
      Story.replied({ status: "Active" as const, stopping: true }),
      Story.succeed(Network.setRunning, undefined),
      Story.then(one, ended(7, done("campaign-1")), BoostStopped.make({ committed: 6000 })),
      ...letGo(6_000),
      Story.when(stop),
      Story.then(one),
      Story.replied({ status: "Stopped" as const, stopping: false }),
    ),
  );

  it.effect(
    "an unconfirmed boost is settled by a person: the stop the network cannot confirm leaves it counted, and asking again tries again",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(adAccount, connected()),
        Story.given(ceiling, allowed(10_000), committed(1, 6_000)),
        Story.given(
          one,
          requested(lifetime, 6_000),
          ...builtHistory,
          started(6, "activateCampaign"),
          ended(6, { _tag: "Unknown" }),
          BoostUnconfirmed.make(),
        ),
        as(adminPermissions),
        Story.when(stop),
        Story.then(one, StopAsked.make()),
        Story.call(Network.setRunning, { running: false }),
        Story.fail(Network.setRunning, OutcomeUnknown.make()),
        Story.call(Network.isRunning, { objectId: "campaign-1" }),
        Story.succeed(Network.isRunning, { _tag: "Unknown" }),
        Story.then(
          one,
          started(7, "pause"),
          ended(7, { _tag: "Unknown" }),
          StopNotConfirmed.make(),
        ),
        Story.then(ceiling),
        Story.when(stop),
        Story.then(one, StopAsked.make()),
        ...paused(),
        Story.then(
          one,
          started(8, "pause"),
          ended(8, done("campaign-1")),
          BoostStopped.make({ committed: 6000 }),
        ),
        ...letGo(6_000),
      ),
  );

  it.effect(
    "a stop cut short after its request left reads the campaign back rather than assume",
    () =>
      story(
        ...running(),
        Story.given(one, StopAsked.make(), started(7, "pause")),
        Story.start(Stopping, StopId.make("boost-1@99"), { boostId: boostId(1) }),
        Story.call(Network.isRunning, { objectId: "campaign-1" }),
        Story.succeed(Network.isRunning, { _tag: "Found", running: false }),
        Story.then(
          one,
          ended(7, { _tag: "Found", objectId: "campaign-1" }),
          BoostStopped.make({ committed: 6000 }),
        ),
        ...letGo(6_000),
      ),
  );

  it.effect(
    "a stop whose step runs again after its request was recorded settles that request, under an id of its own",
    () =>
      story(
        ...running(),
        Story.given(one, StopAsked.make()),
        // The first run's request, recorded under the id the step's first command gets.
        Story.when(StartCall.make({ boostId: boostId(1), step: "pause" }), {
          commandId: stepCommandId("Stopping", "boost-1@99", "pause", 1),
        }),
        Story.then(one, started(7, "pause")),
        Story.start(Stopping, StopId.make("boost-1@99"), { boostId: boostId(1) }),
        Story.call(Network.isRunning, { objectId: "campaign-1" }),
        Story.succeed(Network.isRunning, { _tag: "Found", running: false }),
        Story.then(
          one,
          ended(7, { _tag: "Found", objectId: "campaign-1" }),
          BoostStopped.make({ committed: 6000 }),
        ),
        ...letGo(6_000),
        Story.saga(Stopping, StopId.make("boost-1@99"), { _tag: "Completed", result: undefined }),
      ),
  );

  it.effect(
    "a stop the network cannot confirm drops a pause asked before it: the member may ask to pause again",
    () =>
      story(
        ...running(),
        Story.given(one, PauseAsked.make(), StopAsked.make(), started(7, "pause")),
        Story.when(EndCall.make({ boostId: boostId(1), seq: 7, outcome: { _tag: "Unknown" } })),
        Story.then(one, ended(7, { _tag: "Unknown" }), StopNotConfirmed.make()),
        as(adminPermissions),
        Story.when(PauseBoost.make({ boostId: boostId(1) })),
        Story.then(one, PauseAsked.make()),
        ...paused(),
        Story.then(one, started(8, "pause"), ended(8, done("campaign-1")), BoostPaused.make()),
        Story.then(
          ceiling,
          CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "paused" }),
        ),
      ),
  );

  it.effect(
    "a stop the network cannot confirm drops a resume asked before it: the member may ask to resume again",
    () =>
      story(
        ...running(),
        Story.given(
          one,
          PauseAsked.make(),
          started(7, "pause"),
          ended(7, done("campaign-1")),
          BoostPaused.make(),
        ),
        Story.given(
          ceiling,
          CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "paused" }),
        ),
        Story.given(one, ResumeAsked.make(), StopAsked.make(), started(8, "pause")),
        Story.when(EndCall.make({ boostId: boostId(1), seq: 8, outcome: { _tag: "Unknown" } })),
        Story.then(one, ended(8, { _tag: "Unknown" }), StopNotConfirmed.make()),
        as(adminPermissions),
        Story.when(ResumeBoost.make({ boostId: boostId(1) })),
        Story.then(one, ResumeAsked.make()),
        Story.call(Network.setRunning, { objectId: "campaign-1", running: true }),
        Story.succeed(Network.setRunning, undefined),
        Story.then(one, started(9, "resume"), ended(9, done("campaign-1")), BoostResumed.make()),
        Story.then(
          ceiling,
          CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "open" }),
        ),
      ),
  );

  it.effect(
    "one still being placed whose stop the network cannot confirm is unconfirmed, for a person, and may be stopped again",
    () =>
      story(
        Story.clock("2026-11-30T09:00:00Z"),
        Story.given(adAccount, connected()),
        Story.given(ceiling, allowed(10_000), committed(1, 6_000)),
        // Its start was sent, and found not done: it may run, and the placement tries again later.
        Story.given(
          one,
          requested(lifetime, 6_000),
          ...builtHistory,
          started(6, "activateCampaign"),
          ended(6, { _tag: "Absent" }),
        ),
        Story.given(one, StopAsked.make(), started(7, "pause")),
        // The placement ends on the stop; the stop cannot say whether the campaign is held.
        Story.when(EndCall.make({ boostId: boostId(1), seq: 7, outcome: { _tag: "Unknown" } })),
        Story.then(
          one,
          ended(7, { _tag: "Unknown" }),
          StopNotConfirmed.make(),
          BoostUnconfirmed.make(),
        ),
        Story.then(ceiling),
        Story.state(
          one,
          (s) => s._tag === "Asked" && s.status._tag === "Unconfirmed" && s.stopAsked === null,
        ),
        as(adminPermissions),
        Story.when(stop),
        Story.then(one, StopAsked.make()),
        ...paused(),
        Story.then(
          one,
          started(8, "pause"),
          ended(8, done("campaign-1")),
          BoostStopped.make({ committed: 6000 }),
        ),
        ...letGo(6_000),
      ),
  );

  it.effect(
    "needs ads:spend or ads:manage in the boost's workspace; staff acting as a member only read",
    () =>
      story(
        ...running(),
        as(editorPermissions),
        Story.when(stop),
        Story.rejected(MissingPermission.make({ permission: "ads:spend" })),
        as(["ads:read", "ads:manage"]),
        Story.when(stop),
        Story.then(one, StopAsked.make()),
        ...paused(),
        Story.then(
          one,
          started(7, "pause"),
          ended(7, done("campaign-1")),
          BoostStopped.make({ committed: 6000 }),
        ),
        ...letGo(6_000),
      ),
  );

  it.effect("another workspace sees no such boost; staff acting as a member are refused", () =>
    story(
      ...running(),
      as(adminPermissions, { _tag: "Session", secondFactor: false }, otherWs),
      Story.when(stop),
      Story.rejected(BoostNotFound.make({ boostId: boostId(1) })),
      as(adminPermissions, {
        _tag: "Session",
        secondFactor: false,
        impersonatedBy: UserId.make("staff-1"),
      }),
      Story.when(stop),
      Story.rejected(MissingPermission.make({ permission: "ads:spend" })),
    ),
  );
});
