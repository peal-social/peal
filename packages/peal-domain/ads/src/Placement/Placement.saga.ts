import * as Domain from "@alchemy.run/domain";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { Activity, DurableClock } from "effect/workflow";
import { networkAccountOf } from "../AdAccount/AdAccount.id.ts";
import { Boost } from "../Boost/Boost.aggregate.ts";
import { BoostId } from "../Boost/Boost.id.ts";
import { type Asked, type BoostState, lastCallOf } from "../Boost/BoostState.ts";
import { CurrentModes } from "../CurrentModes.context.ts";
import { Activation } from "./Activation.decision.ts";
import { callsOf, creates } from "./Calls.ts";
import { CheckAccount } from "./CheckAccount.command.ts";
import { Next } from "./EndCall.command.ts";
import { FailBoost } from "./FailBoost.command.ts";
import { Gate } from "./Gate.ts";
import { Network } from "./Network.external.ts";
import { Posts } from "./Posts.external.ts";
import { Settings } from "./Settings.ts";
import { StartSpending } from "./StartSpending.command.ts";

/**
 * How long the placement waits before each new attempt, when the network
 * refused for now or could not say what it holds: about two hours in all,
 * six attempts. Few and far apart on purpose: networks hold an account
 * that is written to in bursts. Past the last, the boost fails, with
 * nothing running.
 */
export const retryDelays: ReadonlyArray<Duration.Duration> = [
  Duration.minutes(1),
  Duration.minutes(5),
  Duration.minutes(15),
  Duration.minutes(30),
  Duration.minutes(60),
];

// The boost while it is being placed: asked, not settled, and no member asked to stop it.
const asked = (s: BoostState): Asked | undefined =>
  s._tag === "Asked" && s.status._tag === "Requested" && s.stopAsked === null ? s : undefined;

/**
 * Places one boost at its network, started by `Dispatch` when the boost is
 * asked, keyed by the boost so it runs once. Each attempt:
 *
 * 1. `hold/<n>` holds the post for the boost (publishing then refuses to
 *    delete or change it) and learns what the ad shows.
 * 2. `check/<n>` reads the account from the network now (`CheckAccount`).
 * 3. `createCampaign/<n>`, `createAdSet/<n>`, `createAd/<n>` make each
 *    object, paused; `activateAd/<n>`, `activateAdSet/<n>` turn on what
 *    sits under the paused campaign; `activateCampaign/<n>` is the one
 *    request that spends, after the ceiling's last check (`StartSpending`).
 *
 * Every request is recorded before it leaves (`StartCall`) and when it ends
 * (`EndCall`). A step that finds a call recorded and never ended (the run
 * stopped during it, or the answer was lost) looks it up and records what
 * it found, never sending it again as it was; an object made by a call that
 * may have landed is looked up by its name before it is made again. A lost
 * answer on the request that spends that the network cannot settle leaves
 * the boost unconfirmed, for a person. A refusal for now waits `retry/<n>`
 * and makes the next attempt; past the last, `give-up` holds the campaign
 * paused if it was ever told to run, then fails the boost, or leaves it
 * unconfirmed when the network cannot confirm the pause. Every call to the
 * network goes through the account's `Gate`.
 */
export class Placement extends Domain.Saga(
  "Placement",
  { key: BoostId, input: {} },
  {
    description:
      "Makes a boost's campaign, ad set and ad at its network, paused, then turns them on, each request once.",
  },
) {}

export const PlacementLive = Placement.toLayer(
  Effect.gen(function* () {
    const boosts = yield* Boost;
    const activation = yield* Activation;
    const network = yield* Network;
    const posts = yield* Posts;
    const gate = yield* Gate;
    const settings = yield* Settings;

    return Effect.fn(function* ({ key: boostId }) {
      const read = boosts.get(boostId);
      const { ids, end, start, lookUp, settlePending, sent } = callsOf(
        boostId,
        `Placement/${boostId}`,
        { boosts, network, gate },
      );
      // Sent at most once by the step named, so its id is the step's.
      const fail = (step: string, reason: FailBoost["reason"], code: string | null = null) =>
        boosts
          .send(FailBoost.make({ boostId, reason, code }), { commandId: ids.once(step, "fail") })
          .pipe(Effect.as<Next>("Stop"));

      // Make one object, paused, unless it is made already.
      const make = (step: (typeof creates)[number]) =>
        Effect.gen(function* () {
          let s = asked(yield* read);
          if (s === undefined) return "Stop" as Next;
          const pending = yield* settlePending(s);
          s = asked(yield* read);
          if (s === undefined) return "Stop" as Next;
          const current =
            step.step === "createCampaign"
              ? s.objects.campaignId
              : step.step === "createAdSet"
                ? s.objects.adSetId
                : s.objects.adId;
          if (current !== null) return "Continue" as Next;
          // A call of this step just settled: unknown waits for the next attempt, absent is made now.
          if (pending !== undefined && pending.outcome._tag === "Unknown") return "Retry" as Next;
          // An earlier attempt's call that may have landed: look before making again.
          const prior = lastCallOf(s, step.step);
          const mayExist =
            pending === undefined &&
            prior?.outcome !== undefined &&
            prior.outcome !== null &&
            (prior.outcome._tag === "Unknown" || prior.outcome._tag === "Absent");
          const call = yield* start(s, step.step, "place");
          if (call._tag === "Stop") return "Stop" as Next;
          const seq = call.seq;
          if (mayExist) {
            const looked = yield* lookUp(s, step);
            if (looked._tag !== "Absent") return yield* end(seq, looked);
          }
          const account = networkAccountOf(s.order.adAccountId);
          const parentId =
            step.step === "createAdSet"
              ? s.objects.campaignId
              : step.step === "createAd"
                ? s.objects.adSetId
                : null;
          const create = network.create({
            networkAccountId: account,
            adAccountId: s.order.adAccountId,
            boostId,
            object: step.object,
            parentId,
          });
          return yield* sent(s, seq, step.step, create, (made) => made.objectId);
        });

      // Turn on an object under the paused campaign: a state, so it may be sent again.
      const turnOn = (step: "activateAd" | "activateAdSet") =>
        Effect.gen(function* () {
          let s = asked(yield* read);
          if (s === undefined) return "Stop" as Next;
          const pending = yield* settlePending(s);
          s = asked(yield* read);
          if (s === undefined) return "Stop" as Next;
          if (pending !== undefined && pending.outcome._tag === "Unknown") return "Retry" as Next;
          const last = lastCallOf(s, step)?.outcome;
          if (
            last !== undefined &&
            last !== null &&
            (last._tag === "Done" || last._tag === "Found")
          )
            return "Continue" as Next;
          const objectId = step === "activateAd" ? s.objects.adId : s.objects.adSetId;
          if (objectId === null) return "Retry" as Next;
          const call = yield* start(s, step, "place");
          if (call._tag === "Stop") return "Stop" as Next;
          const account = networkAccountOf(s.order.adAccountId);
          const turn = network.setRunning({
            networkAccountId: account,
            adAccountId: s.order.adAccountId,
            objectId,
            running: true,
          });
          return yield* sent(s, call.seq, step, turn, () => objectId);
        });

      // The one request that spends, after the ceiling's last check.
      const spend = Effect.gen(function* () {
        let s = asked(yield* read);
        if (s === undefined) return "Stop" as Next;
        const pending = yield* settlePending(s);
        // A start cut short is settled by what the network says, never sent again in this attempt.
        if (pending !== undefined)
          return pending.next === "Continue" ? ("Stop" as Next) : pending.next;
        s = asked(yield* read);
        if (s === undefined || s.objects.campaignId === null) return "Stop" as Next;
        const account = networkAccountOf(s.order.adAccountId);
        const modes = yield* settings.modes;
        const { reply } = yield* activation
          .send(StartSpending.make({ boostId, networkAccountId: account }), {
            commandId: ids.start(s),
          })
          .pipe(Effect.provideService(CurrentModes, modes));
        if (reply.call._tag === "Stop") return "Stop" as Next;
        const objectId = s.objects.campaignId;
        const turn = network.setRunning({
          networkAccountId: account,
          adAccountId: s.order.adAccountId,
          objectId,
          running: true,
        });
        return yield* sent(s, reply.call.seq, "activateCampaign", turn, () => objectId);
      });

      // Hold the post for the boost: publishing then keeps it as it is.
      const hold = (name: string) =>
        Effect.gen(function* () {
          const s = asked(yield* read);
          if (s === undefined) return "Stop" as Next;
          const held = yield* posts
            .hold({
              boostId,
              workspaceId: s.order.workspaceId,
              postId: s.order.postId,
              targetId: s.order.targetId,
            })
            .pipe(
              Effect.as<Next>("Continue"),
              Effect.catchTags({
                NotPromotable: () => fail(name, "postNotPromotable"),
                PostsUnavailable: () => Effect.succeed<Next>("Retry"),
              }),
            );

          return held;
        });

      // Read the account from the network now.
      const check = (name: string) =>
        Effect.gen(function* () {
          const s = asked(yield* read);
          if (s === undefined) return "Stop" as Next;
          const account = networkAccountOf(s.order.adAccountId);
          return yield* gate
            .serial(
              account,
              network.describe({ networkAccountId: account, adAccountId: s.order.adAccountId }),
            )
            .pipe(
              Effect.flatMap((facts) =>
                boosts
                  .send(CheckAccount.make({ boostId, facts }), {
                    commandId: ids.once(name, "check"),
                  })
                  .pipe(
                    Effect.map(({ reply }) => reply.next),
                    // An earlier run checked, reading other facts: the boost answers as its reply did,
                    // still asked (the account passed) or settled (it failed it).
                    Effect.catchTag("CommandIdReused", () =>
                      Effect.map(
                        read,
                        (now) => (asked(now) === undefined ? "Stop" : "Continue") as Next,
                      ),
                    ),
                  ),
              ),
              Effect.catchTags({
                TokenRejected: () => fail(name, "reconnectNeeded"),
                NetworkUnavailable: () => Effect.succeed<Next>("Retry"),
                // A read the gate did not take, or lost, changed nothing: tried again later.
                NotTaken: () => Effect.succeed<Next>("Retry"),
                Lost: () => Effect.succeed<Next>("Retry"),
                NetworkRefused: (refused) =>
                  refused.kind === "unavailable"
                    ? Effect.succeed<Next>("Retry")
                    : refused.kind === "tokenRejected"
                      ? fail(name, "reconnectNeeded")
                      : fail(
                          name,
                          refused.kind === "accountUnusable" ? "accountUnusable" : "refused",
                          refused.code,
                        ),
              }),
            );
        });

      // Past the last attempt: hold the campaign paused if it was ever told to run, then fail.
      const giveUp = Effect.gen(function* () {
        let s = asked(yield* read);
        if (s === undefined) return;
        const pending = yield* settlePending(s);
        if (pending !== undefined && pending.next === "Stop") return;
        s = asked(yield* read);
        if (s === undefined) return;
        const tried = s.calls.some((call) => call.step === "activateCampaign");
        const campaignId = s.objects.campaignId;
        if (!tried || campaignId === null) {
          yield* fail("give-up", "networkUnavailable");
          return;
        }
        const call = yield* start(s, "pause", "place");
        if (call._tag === "Stop") return;
        const account = networkAccountOf(s.order.adAccountId);
        const pause = network.setRunning({
          networkAccountId: account,
          adAccountId: s.order.adAccountId,
          objectId: campaignId,
          running: false,
        });
        yield* sent(s, call.seq, "pause", pause, () => campaignId);
      });

      // A command id used before with another input (an activity run again
      // after a crash, which read something else) was applied the first
      // time: the step runs again at once, reading the boost as that left
      // it; a second reuse waits for the next attempt.
      const step = <R>(name: string, execute: Effect.Effect<Next, Domain.CommandIdReused, R>) =>
        Activity.make({
          name,
          success: Next,
          execute: execute.pipe(
            Effect.catchTag("CommandIdReused", () =>
              execute.pipe(Effect.catchTag("CommandIdReused", () => Effect.succeed<Next>("Retry"))),
            ),
          ),
        });

      const attempt = (n: number) =>
        Effect.gen(function* () {
          for (const [name, run] of [
            ["hold", hold(`hold/${n}`)],
            ["check", check(`check/${n}`)],
            ...creates.map((each) => [each.step, make(each)] as const),
            ["activateAd", turnOn("activateAd")],
            ["activateAdSet", turnOn("activateAdSet")],
            ["activateCampaign", spend],
          ] as const) {
            const next = yield* step(`${name}/${n}`, run);
            if (next !== "Continue") return next;
          }

          return "Stop" as Next;
        });

      for (let n = 1; ; n += 1) {
        const next = yield* attempt(n);
        if (next === "Stop") return;
        const delay = retryDelays[n - 1];
        if (delay === undefined) break;
        yield* DurableClock.sleep({
          name: `retry/${n}`,
          duration: delay,
          inMemoryThreshold: Duration.zero,
        });
      }
      yield* Activity.make({
        name: "give-up",
        // A command applied before under its id: the boost is where that left it.
        execute: giveUp.pipe(Effect.catchTag("CommandIdReused", () => Effect.void)),
      });
    });
  }),
);
