import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { BoostCompleted } from "../src/Boost/CompleteBoost.command.ts";
import {
  BoostPaused,
  PauseAsked,
  PauseBoost,
  PauseNotConfirmed,
} from "../src/Boost/PauseBoost.command.ts";
import {
  BoostResumed,
  ResumeAsked,
  ResumeBoost,
  ResumeNotConfirmed,
  ResumeRefused,
} from "../src/Boost/ResumeBoost.command.ts";
import { BoostsRunning } from "../src/Ceiling/BoostsRunning.rejection.ts";
import { CommitmentAdjusted } from "../src/Ceiling/CommitmentAdjusted.event.ts";
import { FollowBoost } from "../src/Ceiling/FollowBoost.command.ts";
import { SpendingStopped } from "../src/Ceiling/SpendingStopped.event.ts";
import { StopSpending } from "../src/Ceiling/StopSpending.command.ts";
import { BoostStarted, BoostUnconfirmed, EndCall } from "../src/Placement/EndCall.command.ts";
import { Gate, NotTaken } from "../src/Placement/Gate.ts";
import { Network } from "../src/Placement/Network.external.ts";
import { NetworkRefused, OutcomeUnknown } from "../src/Placement/NetworkErrors.ts";
import { PauseId, Pausing } from "../src/Placement/Pausing.saga.ts";
import { StartCall } from "../src/Placement/StartCall.command.ts";
import {
  adAccount,
  adAccountId,
  adminPermissions,
  allowed,
  as,
  boostId,
  ceiling,
  committed,
  connected,
  editorPermissions,
  metaAccount,
  ownerPermissions,
  request,
  requested,
  story,
  storyWith,
} from "./fixtures.ts";
import { builtHistory, done, ended, one, started, stepCommandId } from "./placing.ts";

// A member pauses a running boost and resumes it: its campaign held and
// turned back on at the network, each request recorded before it leaves
// and when it ends, the boost counted whole all along, and a resume decided
// with the ceiling as it is then. Synthetic ids and amounts only.

const lifetime = request(1, 6_000);

// Boost 1 asked, then placed and running since 1 December, 09:00.
const running = [
  Story.clock("2026-11-30T09:00:00Z"),
  Story.given(adAccount, connected()),
  Story.given(ceiling, allowed(10_000), committed(1, 6_000)),
  Story.given(one, requested(lifetime, 6_000), ...builtHistory, started(6, "activateCampaign")),
  Story.clock("2026-12-01T09:00:00Z"),
  Story.given(one, ended(6, done("campaign-1")), BoostStarted.make()),
] as const;

// The same, paused since 2 December.
const pausedBoost = [
  ...running,
  Story.clock("2026-12-02T09:00:00Z"),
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
] as const;

const turned = (running: boolean) =>
  [
    Story.call(Network.setRunning, { objectId: "campaign-1", running }),
    Story.succeed(Network.setRunning, undefined),
  ] as const;

const pause = PauseBoost.make({ boostId: boostId(1) });
const resume = ResumeBoost.make({ boostId: boostId(1) });

describe("a member pauses a boost", () => {
  it.effect(
    "its campaign is held once the network confirms; it stays counted whole, paused on the ceiling",
    () =>
      story(
        ...running,
        Story.clock("2026-12-02T09:00:00Z"),
        as(adminPermissions),
        Story.when(pause),
        Story.then(one, PauseAsked.make()),
        Story.replied({ status: "Active" as const, pausing: true }),
        ...turned(false),
        Story.then(one, started(7, "pause"), ended(7, done("campaign-1")), BoostPaused.make()),
        Story.then(
          ceiling,
          CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "paused" }),
        ),
      ),
  );

  it.effect(
    "a pause the network refuses leaves the boost running, and asking again tries again",
    () =>
      story(
        ...running,
        as(adminPermissions),
        Story.when(pause),
        Story.then(one, PauseAsked.make()),
        Story.call(Network.setRunning, { running: false }),
        Story.fail(Network.setRunning, NetworkRefused.make({ kind: "other", code: "100" })),
        Story.then(
          one,
          started(7, "pause"),
          ended(7, { _tag: "Refused", kind: "other", code: "100" }),
          PauseNotConfirmed.make(),
        ),
        Story.when(pause),
        Story.then(one, PauseAsked.make()),
        ...turned(false),
        Story.then(one, started(8, "pause"), ended(8, done("campaign-1")), BoostPaused.make()),
        Story.then(
          ceiling,
          CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "paused" }),
        ),
      ),
  );

  it.effect("asked twice, done once; a member who may only read pauses nothing", () =>
    story(
      ...running,
      as(adminPermissions),
      Story.when(pause),
      Story.then(one, PauseAsked.make()),
      Story.call(Network.setRunning, { running: false }),
      Story.then(one, started(7, "pause")),
      Story.when(pause),
      Story.then(one),
      Story.replied({ status: "Active" as const, pausing: true }),
      Story.succeed(Network.setRunning, undefined),
      Story.then(one, ended(7, done("campaign-1")), BoostPaused.make()),
      Story.then(
        ceiling,
        CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "paused" }),
      ),
      as(editorPermissions),
      Story.when(pause),
      Story.rejected(MissingPermission.make({ permission: "ads:spend" })),
    ),
  );
});

describe("a pause whose step runs again after its request was recorded", () => {
  it.effect("settles that request, under an id of its own, and the boost is paused", () =>
    story(
      ...running,
      Story.clock("2026-12-02T09:00:00Z"),
      Story.given(one, PauseAsked.make()),
      // The first run's request, recorded under the id the step's first command gets.
      Story.when(StartCall.make({ boostId: boostId(1), step: "pause" }), {
        commandId: stepCommandId("Pausing", "boost-1@99", "pause", 1),
      }),
      Story.then(one, started(7, "pause")),
      Story.start(Pausing, PauseId.make("boost-1@99"), { boostId: boostId(1) }),
      Story.call(Network.isRunning, { objectId: "campaign-1" }),
      Story.succeed(Network.isRunning, { _tag: "Found", running: false }),
      Story.then(one, ended(7, { _tag: "Found", objectId: "campaign-1" }), BoostPaused.make()),
      Story.then(
        ceiling,
        CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "paused" }),
      ),
      Story.saga(Pausing, PauseId.make("boost-1@99"), { _tag: "Completed", result: undefined }),
    ),
  );
});

describe("a member resumes a paused boost", () => {
  it.effect("the ceiling decides again, then its campaign runs once the network confirms", () =>
    story(
      ...pausedBoost,
      Story.clock("2026-12-03T09:00:00Z"),
      as(adminPermissions),
      Story.when(resume),
      Story.then(one, ResumeAsked.make()),
      Story.replied({ status: "Paused" as const, resuming: true }),
      ...turned(true),
      Story.then(one, started(8, "resume"), ended(8, done("campaign-1")), BoostResumed.make()),
      Story.then(
        ceiling,
        CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "open" }),
      ),
    ),
  );

  it.effect(
    "stopping spending while a resume is in flight is refused: the ceiling opens with the resume",
    () =>
      story(
        ...pausedBoost,
        Story.clock("2026-12-03T09:00:00Z"),
        as(adminPermissions),
        Story.when(resume),
        Story.then(one, ResumeAsked.make()),
        Story.call(Network.setRunning, { objectId: "campaign-1", running: true }),
        // Even a delayed Commitments follow-up while the resume call is in flight keeps the ceiling open.
        Story.when(FollowBoost.make({ networkAccountId: metaAccount, boostId: boostId(1) })),
        as(ownerPermissions),
        Story.when(StopSpending.make({ adAccountId })),
        Story.rejected(BoostsRunning.make()),
        Story.succeed(Network.setRunning, undefined),
        Story.then(one, started(8, "resume"), ended(8, done("campaign-1")), BoostResumed.make()),
        Story.then(
          ceiling,
          CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "open" }),
        ),
        Story.state(ceiling, (s) => s.spending._tag === "On"),
      ),
  );

  it.effect(
    "spending stopped by the owner while it was paused: nothing is sent, and it stays paused, counted",
    () =>
      story(
        ...pausedBoost,
        Story.given(ceiling, SpendingStopped.make({ cause: "owner" })),
        as(adminPermissions),
        Story.when(resume),
        Story.then(one, ResumeAsked.make(), ResumeRefused.make({ reason: "spendingOff" })),
      ),
  );

  it.effect(
    "a lost answer the network cannot settle leaves it unconfirmed, counted, for a person; never sent again",
    () =>
      story(
        ...pausedBoost,
        as(adminPermissions),
        Story.when(resume),
        Story.then(one, ResumeAsked.make()),
        Story.call(Network.setRunning, { running: true }),
        Story.fail(Network.setRunning, OutcomeUnknown.make()),
        Story.call(Network.isRunning, { objectId: "campaign-1" }),
        Story.succeed(Network.isRunning, { _tag: "Unknown" }),
        Story.then(
          one,
          started(8, "resume"),
          ended(8, { _tag: "Unknown" }),
          BoostUnconfirmed.make(),
        ),
        // It may be spending: open again on the ceiling, still counted whole.
        Story.then(
          ceiling,
          CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "open" }),
        ),
      ),
  );

  it.effect(
    "a resume the network refuses leaves it paused; one who may only manage ads resumes nothing",
    () =>
      story(
        ...pausedBoost,
        as(adminPermissions),
        Story.when(resume),
        Story.then(one, ResumeAsked.make()),
        Story.call(Network.setRunning, { running: true }),
        Story.fail(Network.setRunning, NetworkRefused.make({ kind: "other", code: "100" })),
        Story.then(
          one,
          started(8, "resume"),
          ended(8, { _tag: "Refused", kind: "other", code: "100" }),
          ResumeNotConfirmed.make(),
        ),
        Story.then(
          ceiling,
          CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "open" }),
          CommitmentAdjusted.make({ boostId: boostId(1), committed: 6000, standing: "paused" }),
        ),
        as(["ads:read", "ads:manage"]),
        Story.when(resume),
        Story.rejected(MissingPermission.make({ permission: "ads:spend" })),
        as(ownerPermissions),
        Story.when(StopSpending.make({ adAccountId })),
        Story.then(ceiling, SpendingStopped.make({ cause: "owner" })),
      ),
  );
});

describe("the account's gate does not take a call", () => {
  // No runner holds the account's turn: nothing is sent.
  const closedGate = Layer.succeed(Gate, Gate.of({ serial: () => Effect.fail(NotTaken.make()) }));

  it.effect(
    "a pause it does not take is never sent: refused for now, the boost runs on, and the member asks again",
    () =>
      storyWith(undefined, [], closedGate)(
        ...running,
        as(adminPermissions),
        Story.when(pause),
        Story.then(one, PauseAsked.make()),
        Story.then(
          one,
          started(7, "pause"),
          ended(7, { _tag: "Refused", kind: "unavailable", code: null }),
          PauseNotConfirmed.make(),
        ),
      ),
  );
});

describe("a boost that ends while a pause or a resume is under way", () => {
  // The run's end (8 December) came while the call was out: the boost is over.
  it.effect(
    "a pause that lands after the end records the call's end alone: the boost stays completed",
    () =>
      story(
        ...running,
        Story.clock("2026-12-07T09:00:00Z"),
        Story.given(one, PauseAsked.make(), started(7, "pause")),
        Story.clock("2026-12-08T09:00:00Z"),
        Story.given(one, BoostCompleted.make()),
        Story.when(EndCall.make({ boostId: boostId(1), seq: 7, outcome: done("campaign-1") })),
        Story.then(one, ended(7, done("campaign-1"))),
        Story.state(one, (s) => s._tag === "Asked" && s.status._tag === "Completed"),
      ),
  );

  it.effect(
    "a resume that lands after the end, confirmed or not, records the call's end alone",
    () =>
      story(
        ...pausedBoost,
        Story.clock("2026-12-07T09:00:00Z"),
        Story.given(one, ResumeAsked.make(), started(8, "resume")),
        Story.clock("2026-12-08T09:00:00Z"),
        Story.given(one, BoostCompleted.make()),
        Story.when(EndCall.make({ boostId: boostId(1), seq: 8, outcome: { _tag: "Unknown" } })),
        Story.then(one, ended(8, { _tag: "Unknown" })),
        Story.state(one, (s) => s._tag === "Asked" && s.status._tag === "Completed"),
      ),
  );
});
