import { describe, expect, it } from "bun:test";
import { checkProperty, gen } from "@anomaly/tear/pbt";
import type { AdChangeProposalId } from "@peal/shared/Ids";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import { pipe } from "effect/Function";
import { adAccountId, HOUR_MS, makeAdsWorld } from "./support/adNetwork.ts";

const DAYS_LEFT = 31;
const MONTHLY_CEILING = 930_000;
const MAX_DELTA_PCT = 25;
/** The last one only exists once Peal created it. */
const CAMPAIGNS = ["camp_1", "camp_2", "created_1"] as const;

const step = gen.record({
  /** Which verified change a rollback undoes. */
  age: gen.int({ max: 3, min: 0 }),
  campaign: gen.constantFrom(...CAMPAIGNS),
  // Close to the limits, so most changes run and any two campaigns can pass the ceiling together.
  dailyBudgetCents: gen.constantFrom(0, 4000, 9000, 12_000, 15_000, 18_000, 20_000, 24_000),
  // How the server or the ad network lets go of a change after it was written.
  ending: gen.constantFrom(
    "ran",
    "ran",
    "ran",
    "interrupted",
    "interruptedBefore",
    "interruptedBeforeRecording",
    "interruptedBeforeSettling",
    "noAnswer",
    "refused",
  ),
  hours: gen.int({ max: 30, min: 0 }),
  kind: gen.constantFrom(
    "updateBudget",
    "pauseCampaign",
    "resumeCampaign",
    "rollback",
    "deliverAgain",
    "createPausedCampaign",
    "lowerCap",
    "raiseCap",
    "sync",
    "proposeForLater",
    "approveOldest",
    "freeThenSpend",
    "pausedOutsidePeal",
    "loweredOutsidePeal",
    "raisedOutsidePeal",
    "raisedOutsidePeal",
  ),
});

/** The command the server stops at: the one that records how a change ended, or the one after it. */
const commandStoppedAt = (ending: string, recordsTheEnd: string): string => {
  if (ending === "interruptedBeforeRecording") {
    return recordsTheEnd;
  }

  return ending === "interruptedBeforeSettling" ? "SettleAdAccountChange" : "";
};

describe("ad spend safety over any sequence of approvals, rollbacks, restarts and syncs", () => {
  it("never raises a budget past the caps or the 24-hour limit", async () => {
    await checkProperty(
      { maxRuns: 600 },
      gen.array(step, { maxLength: 12, minLength: 1 }),
      (steps) => {
        const world = makeAdsWorld({
          camp_1: { active: true, dailyBudgetCents: 14_000 },
          camp_2: { active: false, dailyBudgetCents: 17_000 },
        });

        return Effect.runPromise(
          Effect.gen(function* () {
            let cap = 20_000;
            let hoursPassed = 0;
            const verified: AdChangeProposalId[] = [];
            const interrupted: AdChangeProposalId[] = [];
            const waiting: {
              readonly dailyBudgetCents: number;
              readonly proposalId: AdChangeProposalId;
            }[] = [];
            const history = CAMPAIGNS.map((campaign) => ({
              at: Number.NEGATIVE_INFINITY,
              budget: world.network.get(campaign)?.dailyBudgetCents ?? 0,
              campaign: campaign as string,
            }));
            const raisedOutside: { at: number; budget: number; campaign: string }[] = [];
            const running = () =>
              CAMPAIGNS.reduce((total, campaign) => {
                const live = world.network.get(campaign);

                return total + (live?.active === true ? live.dailyBudgetCents : 0);
              }, 0);

            yield* world.connect;
            yield* world.configure({
              dailyBudgetCapCents: cap,
              max24hBudgetDeltaPct: MAX_DELTA_PCT,
              monthlySpendCeilingCents: MONTHLY_CEILING,
            });
            yield* world.sync();

            for (const [index, next] of steps.entries()) {
              yield* world.advance(next.hours * HOUR_MS);
              hoursPassed += next.hours;
              if (world.network.has(next.campaign)) {
                if (next.kind === "pausedOutsidePeal") {
                  yield* world.outsidePeal(next.campaign, { active: false });
                } else if (next.kind === "loweredOutsidePeal") {
                  const live = world.network.get(next.campaign)?.dailyBudgetCents ?? 0;
                  yield* world.outsidePeal(next.campaign, {
                    dailyBudgetCents: Math.floor(live / 4),
                  });
                  history.push({
                    at: hoursPassed,
                    budget: Math.floor(live / 4),
                    campaign: next.campaign,
                  });
                } else if (next.kind === "raisedOutsidePeal") {
                  // Peal only knows about it from the next sync on.
                  const raised = {
                    at: hoursPassed,
                    budget: (world.network.get(next.campaign)?.dailyBudgetCents ?? 0) + 6000,
                    campaign: next.campaign,
                  };
                  yield* world.outsidePeal(next.campaign, { dailyBudgetCents: raised.budget });
                  yield* world.sync();
                  history.push(raised);
                  raisedOutside.push(raised);
                }
              }
              const before = CAMPAIGNS.map((id) => ({ ...world.network.get(id) }));

              if (next.kind === "lowerCap" || next.kind === "raiseCap") {
                cap = next.kind === "lowerCap" ? 9000 : 20_000;
                yield* world.configure({
                  dailyBudgetCapCents: cap,
                  monthlySpendCeilingCents: MONTHLY_CEILING,
                });
              } else if (next.kind === "rollback") {
                const [undone] = verified.splice(next.age % Math.max(verified.length, 1), 1);
                if (undone !== undefined) {
                  world.hooks.interrupt = next.ending === "interrupted";
                  world.hooks.interruptCommand = commandStoppedAt(
                    next.ending,
                    "MarkAdChangeRolledBack",
                  );
                  world.hooks.refusals = next.ending === "refused" ? Number.POSITIVE_INFINITY : 0;
                  yield* world.rollback(undone);
                  yield* world.settle;
                  world.hooks.interrupt = false;
                  world.hooks.interruptCommand = "";
                  world.hooks.refusals = 0;
                  if (
                    next.ending === "interrupted" ||
                    next.ending === "interruptedBeforeRecording" ||
                    next.ending === "interruptedBeforeSettling"
                  ) {
                    interrupted.push(undone);
                  }
                }
              } else if (next.kind === "deliverAgain") {
                const again = interrupted.shift();
                if (again !== undefined) {
                  yield* world.deliverAgain(again);
                  verified.push(again);
                }
              } else if (next.kind === "sync") {
                yield* world.sync();
              } else if (next.kind === "proposeForLater") {
                if (world.network.has(next.campaign)) {
                  const proposalId = yield* world.propose({
                    dailyBudgetCents: next.dailyBudgetCents,
                    id: `prop_${String(index)}`,
                    kind: "updateBudget",
                    targetRef: next.campaign,
                  });
                  waiting.push({ dailyBudgetCents: next.dailyBudgetCents, proposalId });
                }
              } else if (next.kind === "freeThenSpend") {
                // One campaign makes room and another takes it, approved before either of them ran.
                const both = [
                  {
                    dailyBudgetCents: next.dailyBudgetCents > 9000 ? 0 : next.dailyBudgetCents,
                    kind: next.dailyBudgetCents > 9000 ? "pauseCampaign" : "updateBudget",
                    targetRef: next.age < 2 ? "camp_1" : "camp_2",
                  },
                  {
                    dailyBudgetCents: next.dailyBudgetCents > 9000 ? next.dailyBudgetCents : 18_000,
                    kind: "resumeCampaign",
                    targetRef: next.age < 2 ? "camp_2" : "camp_1",
                  },
                ] as const;
                const proposed = yield* Effect.forEach(
                  both,
                  (change) =>
                    world
                      .propose({ ...change, id: `prop_${String(index)}_${change.targetRef}` })
                      .pipe(Effect.map((proposalId) => ({ change, proposalId }))),
                  { concurrency: 1 },
                );
                world.hooks.refusals = next.ending === "refused" ? 1 : 0;
                for (const { change, proposalId } of proposed) {
                  yield* world.approve(proposalId, {
                    seenDailyBudgetCents: change.dailyBudgetCents,
                  });
                }
                yield* world.settle;
                world.hooks.refusals = 0;
              } else if (next.kind === "approveOldest") {
                const oldest = waiting.shift();
                if (oldest !== undefined) {
                  yield* world.approve(oldest.proposalId, {
                    seenDailyBudgetCents: oldest.dailyBudgetCents,
                  });
                  yield* world.settle;
                }
              } else if (
                next.kind !== "pausedOutsidePeal" &&
                next.kind !== "loweredOutsidePeal" &&
                next.kind !== "raisedOutsidePeal" &&
                (next.kind === "createPausedCampaign" || world.network.has(next.campaign))
              ) {
                world.hooks.interrupt = next.ending === "interrupted";
                world.hooks.interruptBefore = next.ending === "interruptedBefore";
                world.hooks.interruptCommand = commandStoppedAt(
                  next.ending,
                  "MarkAdChangeVerified",
                );
                world.hooks.failAfterWrite = next.ending === "noAnswer";
                world.hooks.refusals = next.ending === "refused" ? 1 : 0;
                const done = yield* world.change({
                  dailyBudgetCents: next.dailyBudgetCents,
                  id: `prop_${String(index)}`,
                  kind: next.kind,
                  targetRef: next.campaign,
                });
                world.hooks.interrupt = false;
                world.hooks.interruptBefore = false;
                world.hooks.interruptCommand = "";
                world.hooks.failAfterWrite = false;
                world.hooks.refusals = 0;
                if (done.rejected === null) {
                  (next.ending.startsWith("interrupted") ? interrupted : verified).push(
                    done.proposalId,
                  );
                }
              }

              // A sync reads every budget raised outside Peal here, so what runs is never more than what
              // counts, and people are never shown less than that.
              const { accounts } = yield* world.view;
              const counted = yield* world.counted;
              expect(counted).toBeGreaterThanOrEqual(running());
              expect(accounts[adAccountId]?.committedDailyBudgetCents ?? 0).toBeGreaterThanOrEqual(
                counted,
              );

              for (const [position, campaign] of CAMPAIGNS.entries()) {
                const was = before[position];
                const now = world.network.get(campaign);
                if (was?.dailyBudgetCents === undefined || now === undefined) {
                  // A new campaign starts on the budget it was created with.
                  if (now !== undefined) {
                    history.push({
                      at: Number.NEGATIVE_INFINITY,
                      budget: now.dailyBudgetCents,
                      campaign,
                    });
                  }
                  continue;
                }
                const spentBefore = was.active === true ? (was.dailyBudgetCents ?? 0) : 0;
                const spendsNow = now.active ? now.dailyBudgetCents : 0;
                if (spendsNow > spentBefore) {
                  expect(spendsNow).toBeLessThanOrEqual(cap);
                  expect(running() * DAYS_LEFT).toBeLessThanOrEqual(MONTHLY_CEILING);
                }
                if (now.dailyBudgetCents !== was.dailyBudgetCents) {
                  const dayAgo = history.findLast(
                    (entry) => entry.campaign === campaign && entry.at <= hoursPassed - 24,
                  );
                  // A budget someone raised in the ad network is where the next change starts from.
                  const start = Math.max(
                    dayAgo?.budget ?? 0,
                    ...pipe(
                      raisedOutside,
                      Array.filter(
                        (raise) => raise.campaign === campaign && raise.at > hoursPassed - 24,
                      ),
                      Array.map((raise) => raise.budget),
                    ),
                  );
                  const limit = (start * (100 + MAX_DELTA_PCT)) / 100;
                  if (now.dailyBudgetCents > (was.dailyBudgetCents ?? 0)) {
                    expect(now.dailyBudgetCents).toBeLessThanOrEqual(limit);
                  }
                  history.push({ at: hoursPassed, budget: now.dailyBudgetCents, campaign });
                }
              }
            }
          }).pipe(Effect.provide(world.layer)),
        );
      },
    );
  }, 60_000);
});
