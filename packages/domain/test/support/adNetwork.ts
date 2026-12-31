import * as InMemory from "@alchemy.run/domain/InMemory";
import type { Delivery, PolicyStore } from "@alchemy.run/domain/Platform";
import { Platform } from "@alchemy.run/domain/Platform";
import type { AdChangeKind } from "@peal/shared/Ads";
import { AdAccountId, AdChangeProposalId, ApiKeyId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import {
  AdAccount,
  ConfigureAdAccountWrites,
  ConnectAdAccount,
  SyncAdAccountMonthSpend,
  totalDailyBudget,
} from "../../src/ads/AdAccount.aggregate.ts";
import {
  AdChangeProposal,
  ApproveAdChange,
  ApproveAdChangeDecision,
  ProposeAdChange,
  ResolveAdChangeOutcome,
  RollbackAdChange,
  RollbackAdChangeDecision,
} from "../../src/ads/AdChangeProposal.aggregate.ts";
import {
  AdExecutionError,
  AdExecutor,
  Ads,
  AdsHandlers,
  WorkspaceAds,
} from "../../src/ads/Ads.model.ts";
import { PublishDispatcher } from "../../src/publishing/PublishDispatcher.external.ts";
import type { Actor, MemberEntitlements } from "../../src/shared/Actor.ts";
import { apiKeyMember, humanMember, system } from "../../src/shared/Actor.ts";
import { CurrentActor } from "../../src/shared/CurrentActor.context.ts";

export const HOUR_MS = 3_600_000;
export const workspaceId = WorkspaceId.make("ws_ads_approval");
export const ownerId = UserId.make("usr_ads_owner");
export const agentKeyId = ApiKeyId.make("key_ads_agent");
export const adAccountId = AdAccountId.make("ad_acct_1");

const paidPlan: MemberEntitlements = {
  activeSocialAccountCount: 0,
  maxSocialAccounts: null,
};

const freePlan: MemberEntitlements = { ...paidPlan, maxSocialAccounts: 3 };

/** A whole month is left for an owner's decision, unless a test says otherwise. */
export const owner = humanMember(workspaceId, ownerId, "owner", true, {
  entitlements: paidPlan,
  remainingDaysInMonth: 31,
});

export const ownerOnFreePlan = humanMember(workspaceId, ownerId, "owner", true, {
  entitlements: freePlan,
  remainingDaysInMonth: 31,
});

export const ownerOnLastDayOfMonth = humanMember(workspaceId, ownerId, "owner", true, {
  entitlements: paidPlan,
  remainingDaysInMonth: 1,
});

export const agent = apiKeyMember(workspaceId, ownerId, "owner", agentKeyId, [
  "ads:read",
  "ads:propose",
]);

interface FakeCampaign {
  active: boolean;
  budgetRef?: string;
  dailyBudgetCents: number;
}

/**
 * Runs the ads model in memory against a pretend ad network, so a test can assert what the network
 * ends up with instead of which events were recorded.
 */
export const makeAdsWorld = (campaigns: Record<string, FakeCampaign> = {}) => {
  const network = new Map<string, FakeCampaign>(Object.entries(campaigns));
  const applied: string[] = [];
  /** The details each change ran with, where it had some. */
  const specs: string[] = [];
  /**
   * `interrupt` stops the server right after a write, before anything records it, and
   * `interruptBefore` right before one. `refusals` is how many runs fail with nothing written, and
   * `refuseRetries` does so for every later attempt at the same rollback. `interruptCommand` stops
   * the server when it is about to send that command to an ad account or a proposal.
   */
  const hooks = {
    /** Runs once, right before that command reaches an ad account or a proposal. */
    before: { command: "", run: Effect.void },
    failAfterWrite: false,
    failReads: false,
    interrupt: false,
    interruptBefore: false,
    interruptCommand: "",
    refusals: 0,
    refuseRetries: false,
  };
  const refuse = Effect.suspend(() => {
    hooks.refusals = Math.max(0, hooks.refusals - 1);

    return Effect.fail(
      new AdExecutionError({ nothingWritten: true, reason: "Could not check the workspace plan." }),
    );
  });
  let nowMs = Date.UTC(2026, 11, 21, 9);
  let created = 0;
  let rollbackAttempts = 0;

  const executor = AdExecutor.toLayer(
    Effect.succeed({
      applyAndVerify: (args) =>
        Effect.gen(function* () {
          applied.push(args.proposalId);
          if (args.specJson !== undefined) {
            specs.push(args.specJson);
          }
          if (hooks.interruptBefore) {
            return yield* Effect.die("the server restarted");
          }
          if (hooks.refusals > 0) {
            return yield* refuse;
          }
          const interruptAfterWrite = Effect.suspend(() =>
            hooks.interrupt ? Effect.die("the server restarted") : Effect.void,
          );

          if (args.kind === "createPausedCampaign" || args.kind === "boostOrganicPost") {
            created += 1;
            const id = `created_${String(created)}`;
            network.set(id, { active: false, dailyBudgetCents: args.proposedDailyBudgetCents });

            return { liveVerifiedValue: `${id}:PAUSED`, previousValueSnapshot: `delete:${id}` };
          }

          const campaign = network.get(args.targetRef);
          if (campaign === undefined) {
            return yield* new AdExecutionError({ reason: "Campaign not found" });
          }

          if (args.kind === "updateBudget") {
            // The adapters answer the same way when a change they already made is delivered again.
            const live = campaign.dailyBudgetCents;
            const previous =
              live === args.proposedDailyBudgetCents
                ? (args.currentDailyBudgetCents ?? live)
                : live;
            if (
              args.currentDailyBudgetCents !== undefined &&
              args.currentDailyBudgetCents !== previous
            ) {
              return yield* new AdExecutionError({
                nothingWritten: true,
                reason: "The live budget changed",
              });
            }
            campaign.dailyBudgetCents = args.proposedDailyBudgetCents;
            yield* interruptAfterWrite;
            if (hooks.failAfterWrite) {
              return yield* new AdExecutionError({ reason: "The network did not answer" });
            }

            return {
              liveVerifiedValue: String(args.proposedDailyBudgetCents),
              previousValueSnapshot: String(previous),
            };
          }

          if (
            args.kind === "resumeCampaign" &&
            campaign.dailyBudgetCents > args.proposedDailyBudgetCents
          ) {
            return yield* new AdExecutionError({
              nothingWritten: true,
              reason: "The live budget is above the approved one",
            });
          }

          // As the real executor: what an earlier run set is not what the campaign was before.
          const wasActive =
            args.mayHaveRunBefore === true ? args.kind === "pauseCampaign" : campaign.active;
          campaign.active = args.kind === "resumeCampaign";
          yield* interruptAfterWrite;

          return {
            liveVerifiedValue: campaign.active ? "ACTIVE" : "PAUSED",
            previousValueSnapshot: wasActive ? "ACTIVE" : "PAUSED",
          };
        }),
      readCampaignBudget: (args) =>
        Effect.gen(function* () {
          const campaign = network.get(args.targetRef);
          if (campaign === undefined || hooks.failReads) {
            return yield* new AdExecutionError({ reason: "Campaign not readable" });
          }

          return {
            active: campaign.active,
            budgetLevel: "campaign" as const,
            budgetRef: campaign.budgetRef ?? args.targetRef,
            dailyBudgetCents: campaign.dailyBudgetCents,
            targetName: `Campaign ${args.targetRef}`,
          };
        }),
      rollbackChange: (args) =>
        Effect.gen(function* () {
          rollbackAttempts += 1;
          if (hooks.refusals > 0 || (hooks.refuseRetries && rollbackAttempts > 1)) {
            return yield* refuse;
          }
          const campaign = network.get(args.targetRef);
          if (args.previousValueSnapshot.startsWith("delete:")) {
            network.delete(args.previousValueSnapshot.slice("delete:".length));

            return { liveVerifiedValue: "DELETED", reverted: true };
          }
          if (campaign === undefined) {
            return { reverted: true };
          }
          const allowed = args.maxDailyBudgetCents ?? Number.POSITIVE_INFINITY;
          const restored = Number(args.previousValueSnapshot);
          if (
            (args.previousValueSnapshot === "ACTIVE" && campaign.dailyBudgetCents > allowed) ||
            restored > allowed
          ) {
            return yield* new AdExecutionError({ reason: "Above the budget allowed" });
          }
          if (args.previousValueSnapshot === "ACTIVE" || args.previousValueSnapshot === "PAUSED") {
            campaign.active = args.previousValueSnapshot === "ACTIVE";
          } else {
            campaign.dailyBudgetCents = restored;
          }
          if (hooks.interrupt) {
            return yield* Effect.die("the server restarted");
          }
          if (hooks.failAfterWrite) {
            return yield* new AdExecutionError({ reason: "The network did not answer" });
          }

          return { reverted: true };
        }),
    }),
  );
  const dispatcher = PublishDispatcher.toLayer(
    Effect.succeed({
      cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
      emitWebhook: () => Effect.succeed({ queued: true }),
      emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
      enqueueLiveVerification: () => Effect.succeed({ queued: true }),
      enqueueScheduledPublish: () => Effect.succeed({ queued: true }),
    }),
  );
  const memory = InMemory.make({ manual: true, now: () => nowMs });
  const deliveries = new Map<string, { readonly delivery: Delivery; readonly to: PolicyStore }[]>();
  /** Keeps what the ads policy was given, so a test can deliver it again like a real host does. */
  const remembering = Layer.effect(
    Platform,
    Effect.gen(function* () {
      const platform = yield* Platform;

      return Platform.of({
        ...platform,
        model: (model) =>
          platform.model(model).pipe(
            Effect.map((host) => ({
              ...host,
              aggregate: (aggregate, kit) =>
                host.aggregate(aggregate, kit).pipe(
                  Effect.map((store) => ({
                    ...store,
                    send: (id, command, meta) =>
                      Effect.suspend(() => {
                        const isSent = (name: string) =>
                          name !== "" && JSON.stringify(command).includes(`"${name}"`);
                        if (isSent(hooks.interruptCommand)) {
                          return Effect.die("the server restarted");
                        }
                        if (!isSent(hooks.before.command)) {
                          return store.send(id, command, meta);
                        }
                        const { run } = hooks.before;
                        hooks.before = { command: "", run: Effect.void };

                        return run.pipe(Effect.andThen(store.send(id, command, meta)));
                      }),
                  })),
                ),
              policy: (policy, kit) =>
                host.policy(policy, kit).pipe(
                  Effect.map((store) => ({
                    receive: (delivery: Delivery) =>
                      Effect.suspend(() => {
                        const known = deliveries.get(delivery.source) ?? [];
                        if (
                          kit.name === "AdChangeExecution" &&
                          !known.some((earlier) => earlier.delivery.seq === delivery.seq)
                        ) {
                          deliveries.set(delivery.source, [...known, { delivery, to: store }]);
                        }

                        return store.receive(delivery);
                      }),
                  })),
                ),
            })),
          ),
      });
    }),
  ).pipe(Layer.provideMerge(memory.layer));
  const layer = Ads.layer(AdsHandlers).pipe(
    Layer.provide(Layer.mergeAll(executor, dispatcher, remembering)),
  );

  const as =
    (actor: Actor) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.provideService(CurrentActor, actor));

  const settle = memory.control.drain;

  /** Delivers the last approval or rollback of a proposal again, or one before it, a moment later. */
  const deliverAgain = (proposalId: AdChangeProposalId, before = 0) =>
    Effect.gen(function* () {
      const last = deliveries.get(`AdChangeProposal/${proposalId}`)?.at(-1 - before);
      if (last === undefined) {
        return yield* Effect.die(`Nothing was delivered for ${proposalId}`);
      }
      yield* Effect.promise(
        () =>
          new Promise((resolve) => {
            setTimeout(resolve, 2);
          }),
      );
      yield* last.to.receive(last.delivery);
      yield* settle;
    });

  /** Connects the account before any sync read what runs in it. */
  const connectUnread = Effect.gen(function* () {
    const accounts = yield* AdAccount;
    yield* accounts
      .send(
        new ConnectAdAccount({
          adAccountId,
          currency: "USD",
          defaultAttributionWindow: "7d_click",
          displayName: "Synthetic ads",
          externalAccountId: "act_1",
          network: "meta",
          vaultRef: "vault:ads:1",
          workspaceId,
        }),
      )
      .pipe(as(owner));
    yield* settle;
  });

  const configure = (input: {
    readonly dailyBudgetCapCents?: number;
    readonly enableWrites?: boolean;
    readonly max24hBudgetDeltaPct?: number;
    readonly maxCampaignsCreatedPer24h?: number;
    readonly monthlySpendCeilingCents?: number;
  }) =>
    Effect.gen(function* () {
      const accounts = yield* AdAccount;
      const { dailyBudgetCapCents, enableWrites, monthlySpendCeilingCents, ...limits } = input;
      yield* accounts
        .send(
          new ConfigureAdAccountWrites({
            adAccountId,
            dailyBudgetCapCents: dailyBudgetCapCents ?? 100_000,
            enableWrites: enableWrites ?? true,
            monthlySpendCeilingCents: monthlySpendCeilingCents ?? 10_000_000,
            workspaceId,
            ...limits,
          }),
        )
        .pipe(as(owner));
      yield* settle;
    });

  /** Every budget the pretend network spends now, a shared one once. */
  const readRunning = () => {
    const running = [...network].filter(
      ([, campaign]) => campaign.active && campaign.dailyBudgetCents > 0,
    );
    const budgets = new Map(
      running.map(([id, { budgetRef = id, dailyBudgetCents }]) => {
        const shared = running.filter(([, other]) => other.budgetRef === budgetRef).length > 1;

        return [budgetRef, { dailyBudgetCents, targetRef: shared ? budgetRef : id }] as const;
      }),
    );

    return { budgets: [...budgets.values()], readAtMs: nowMs };
  };

  /** One metrics sync, a minute after whatever happened before it. */
  const sync = (options?: {
    readonly currentMonthSpendCents?: number;
    /** What an earlier `readRunning` saw, for a sync that was slow to arrive. */
    readonly running?: ReturnType<typeof readRunning>;
  }) =>
    Effect.gen(function* () {
      nowMs += 60_000;
      const accounts = yield* AdAccount;
      yield* accounts
        .send(
          new SyncAdAccountMonthSpend({
            adAccountId,
            currentMonthSpendCents: options?.currentMonthSpendCents ?? 0,
            running: options?.running ?? readRunning(),
            workspaceId,
          }),
        )
        .pipe(as(system("metrics-sync")));
      yield* settle;
    });

  /** Changes a campaign on the network without Peal knowing. */
  const outsidePeal = (id: string, campaign: Partial<FakeCampaign>) =>
    Effect.sync(() => {
      const known = network.get(id) ?? { active: false, dailyBudgetCents: 0 };
      network.set(id, { ...known, ...campaign });
    });

  /** Connects the account and lets the first sync read it. */
  const connect = connectUnread.pipe(Effect.andThen(Effect.suspend(() => sync())));

  const propose = (input: {
    readonly actor?: Actor;
    readonly currentValue?: string;
    readonly dailyBudgetCents: number;
    /** What the proposer claims the change adds a day. */
    readonly estimatedDailySpendDeltaCents?: number;
    readonly id: string;
    readonly kind: AdChangeKind;
    readonly proposedValue?: string;
    readonly specJson?: string;
    readonly targetRef: string;
  }) =>
    Effect.gen(function* () {
      const proposals = yield* AdChangeProposal;
      const proposalId = AdChangeProposalId.make(input.id);
      yield* proposals
        .send(
          new ProposeAdChange({
            adAccountId,
            campaignId: null,
            currentValue: input.currentValue ?? "unspecified",
            estimatedDailySpendDeltaCents: input.estimatedDailySpendDeltaCents ?? 0,
            field: "campaign",
            kind: input.kind,
            linkedPostId: null,
            network: "meta",
            proposalId,
            proposedDailyBudgetCents: input.dailyBudgetCents,
            proposedValue: input.proposedValue ?? "Synthetic change",
            rationale: "Synthetic rationale",
            ...(input.specJson !== undefined ? { specJson: input.specJson } : {}),
            targetRef: input.targetRef,
            workspaceId,
          }),
        )
        .pipe(as(input.actor ?? agent));
      yield* settle;

      return proposalId;
    });

  /** Approves and waits for the change to run. Returns the rejection's tag, or `null`. */
  const approve = (
    proposalId: AdChangeProposalId,
    options: { readonly actor?: Actor; readonly seenDailyBudgetCents: number },
  ) =>
    Effect.gen(function* () {
      const decision = yield* ApproveAdChangeDecision;
      const outcome = yield* decision
        .send(
          new ApproveAdChange({
            adAccountId,
            expectedDailyBudgetCents: options.seenDailyBudgetCents,
            proposalId,
            workspaceId,
          }),
        )
        .pipe(as(options.actor ?? owner), Effect.result);

      return Result.isFailure(outcome) ? outcome.failure._tag : null;
    });

  const rollback = (proposalId: AdChangeProposalId, actor: Actor = owner) =>
    Effect.gen(function* () {
      const decision = yield* RollbackAdChangeDecision;
      const outcome = yield* decision
        .send(new RollbackAdChange({ adAccountId, proposalId, workspaceId }))
        .pipe(as(actor), Effect.result);

      return Result.isFailure(outcome) ? outcome.failure._tag : null;
    });

  /** Says how a change ended. Returns the rejection's tag, or `null`. */
  const resolve = (
    proposalId: AdChangeProposalId,
    answer: {
      readonly actor?: Actor;
      readonly outcome: "applied" | "notApplied";
      readonly workspaceId?: WorkspaceId;
    },
  ) =>
    Effect.gen(function* () {
      const proposals = yield* AdChangeProposal;
      const result = yield* proposals
        .send(
          new ResolveAdChangeOutcome({
            outcome: answer.outcome,
            proposalId,
            workspaceId: answer.workspaceId ?? workspaceId,
          }),
        )
        .pipe(as(answer.actor ?? owner), Effect.result);
      yield* settle;

      return Result.isFailure(result) ? result.failure._tag : null;
    });

  /** Proposes, approves with the proposed amount, and runs a change that must succeed. */
  const change = (input: Parameters<typeof propose>[0], approver: Actor = owner) =>
    Effect.gen(function* () {
      const proposalId = yield* propose(input);
      const rejected = yield* approve(proposalId, {
        actor: approver,
        seenDailyBudgetCents: input.dailyBudgetCents,
      });
      yield* settle;

      return { proposalId, rejected };
    });

  const view = Effect.gen(function* () {
    const ads = yield* WorkspaceAds;
    const state = yield* ads.get(workspaceId);

    return Option.getOrThrow(state);
  });

  /** What the next approval or rollback measures the monthly ceiling from. */
  const counted = Effect.gen(function* () {
    const accounts = yield* AdAccount;
    const account = yield* accounts.get(AdAccount.ref(adAccountId));

    return account._tag === "Connected" ? totalDailyBudget(account) : 0;
  });

  return {
    advance: (ms: number) =>
      Effect.sync(() => {
        nowMs += ms;
      }),
    applied,
    approve,
    change,
    configure,
    connect,
    connectUnread,
    counted,
    deliverAgain,
    hooks,
    layer,
    network,
    outsidePeal,
    propose,
    readRunning,
    resolve,
    rollback,
    settle,
    specs,
    sync,
    view,
  };
};
