import * as Domain from "@alchemy.run/domain";
import { Internals } from "@alchemy.run/domain/Model";
import { assert, describe, it } from "@effect/vitest";
import { AiError, LanguageModel } from "effect/ai";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schedule from "effect/Schedule";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import { Assistant, AssistantHandlers } from "peal-domain-assistant/Assistant.model";
import { InternalApi as AssistantInternalApi } from "peal-domain-assistant/InternalApi.api";
import { Keys } from "peal-domain-assistant/Provider/Keys.external";
import { Request } from "peal-domain-assistant/Request/Request.aggregate";
import { RequestId } from "peal-domain-assistant/Request/Request.id";
import { Terms } from "peal-domain-assistant/Request/Terms.middleware";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { MemberApi as BillingMemberApi } from "peal-domain-billing/MemberApi.api";
import { monthOf, periodId } from "peal-domain-billing/Period/Period.id";
import { member } from "peal-domain-shared/Actor";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { calendarDayOf } from "peal-domain-shared/CalendarDay";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AllowanceLive, StandingLive } from "../../src/Assistant/BillingPorts.ts";
import { ChoicesReaderSlot, fillChoices } from "../../src/Assistant/ChoicesReader.ts";
import { FakeGeneratorsLive } from "../../src/Assistant/FakeGenerators.ts";
import { MemoryNotices } from "../../src/Assistant/MemoryNotices.ts";
import { ProviderKeys } from "../../src/Assistant/ProviderKeys.ts";
import {
  AssistantHost,
  type AssistantHostServices,
  Owners,
  OwnersLive,
  RoundsLive,
  ServerWriter,
} from "../../src/Assistant/Rounds.ts";
import { ServerModels } from "../../src/Assistant/ServerModels.ts";
import { TermsLive } from "../../src/Assistant/TermsLive.ts";
import { hostBilling } from "../../src/Billing/BillingLive.ts";
import { contractsInMemory } from "../../src/Billing/ContractPorts.ts";
import { MemoryPayments } from "../../src/Billing/MemoryPayments.ts";
import { Partners } from "../../src/Billing/Partners.ts";
import { pricingWith } from "../../src/Billing/PricingLive.ts";
import { metered } from "../Billing/support.ts";
import { rpcMiddlewareOptions } from "../stubs.ts";
import { actingAs } from "../support.ts";

// Metered assistant requests whose first `OpenRequest` is rejected (e.g.
// `Outdated` for a partner-pooled workspace or a UTC day rollover) and
// retried must still bill one unit when produced, never drift negative when
// forgiven, still return when closed as unreachable, and neither leak nor
// revoke a unit on a duplicate `RequestExists`. Synthetic ids only.

const partnerId = WorkspaceId.make("ws-partner-terms-retry");
const workspaceId = WorkspaceId.make("ws-pooled-terms-retry");
const requester = member(workspaceId, ["assistant:use"]);
const payerMember = member(partnerId, ["billing:read"]);

const serverEndpoint = {
  provider: "openai" as const,
  address: "https://api.openai.com/v1",
  model: "synthetic-text",
  key: Redacted.make("synthetic-server-key"),
};

const testServerModels = Layer.succeed(ServerModels, {
  text: Option.some(serverEndpoint),
  image: Option.some(serverEndpoint),
  dailyRequests: 100,
  imageCost: 5,
});

const partnerLayer = Layer.succeed(Partners, {
  partnerOf: (ws) => Effect.succeed(ws === workspaceId ? partnerId : null),
});

const noKeys = Keys.toLayer(Effect.succeed({ discard: () => Effect.succeed({}) }));
const noProviderKeys = Layer.succeed(ProviderKeys, {
  seal: () => Effect.die(new Error("not sealed here")),
  open: () => Effect.succeedNone,
  discard: () => Effect.void,
});

const eventually = <A, E, R>(read: Effect.Effect<A, E, R>, done: (a: A) => boolean) =>
  read.pipe(Effect.repeat({ schedule: Schedule.spaced("10 millis"), until: done, times: 200 }));

class AssistantInternalsKey extends Context.Service<AssistantInternalsKey, Internals["Service"]>()(
  `alchemy/Domain/ModelInternals/${Assistant.modelName}`,
) {}

const world = (
  writer: LanguageModel.LanguageModel,
  options?: { readonly shouldTimeoutApplied?: () => boolean },
) => {
  const billingShared = Layer.mergeAll(Domain.InMemory, MemoryPayments);
  const billingHost = hostBilling(
    Layer.succeed(Audited, (effect) => effect),
    billingShared,
    pricingWith(metered),
    undefined,
    contractsInMemory,
  );
  const billing = Layer.mergeAll(
    billingHost,
    BillingInternalApi.layerClientInProcess.pipe(Layer.provide(billingHost)),
    partnerLayer,
  );
  const memberMiddleware = Layer.mergeAll(
    actingAs(requester),
    Layer.succeed(Audited, (effect) => effect),
  );
  const assistantBase = Layer.mergeAll(memberMiddleware, TermsLive, StandingLive).pipe(
    Layer.provideMerge(Assistant.layer(AssistantHandlers)),
    Layer.provide(AllowanceLive),
    Layer.provide(noKeys),
    Layer.provide(FakeGeneratorsLive),
    Layer.provide(MemoryNotices),
    Layer.provide(ChoicesReaderSlot),
    Layer.provide(billing),
    Layer.provide(testServerModels),
    Layer.provide(Domain.InMemory),
  );
  const assistantCore =
    options?.shouldTimeoutApplied === undefined
      ? assistantBase
      : Layer.effectContext(
          Effect.gen(function* () {
            const ctx = yield* Effect.context<Internals>();

            const internals = Option.getOrElse(Context.getOption(ctx, AssistantInternalsKey), () =>
              Context.get(ctx, Internals),
            );
            const overridden: typeof Internals.Service = {
              ...internals,
              applied: (receipt, opts) =>
                options.shouldTimeoutApplied?.()
                  ? Effect.fail(
                      Domain.ConsistencyTimeout.make({
                        view: "Usage",
                        key: receipt.stream,
                        stream: receipt.stream,
                        version: receipt.version,
                      }),
                    )
                  : internals.applied(receipt, opts),
            };
            return ctx.pipe(
              Context.add(Internals, overridden),
              Context.add(AssistantInternalsKey, overridden),
            );
          }),
        ).pipe(Layer.provideMerge(assistantBase));
  const assistant = Layer.mergeAll(
    assistantCore,
    fillChoices.pipe(
      Layer.provide(AssistantInternalApi.layerClientInProcess.pipe(Layer.provide(assistantCore))),
      Layer.provide(ChoicesReaderSlot),
    ),
  );
  const assistantClient = AssistantInternalApi.layerClientInProcess.pipe(Layer.provide(assistant));
  const assistantHost = Layer.effect(AssistantHost, Effect.context<AssistantHostServices>()).pipe(
    Layer.provide(assistant),
  );
  const accessStub = Layer.succeed(AccessInternalApi.Client, {} as never);
  const rounds = RoundsLive.pipe(
    Layer.provide(OwnersLive),
    Layer.provide(noProviderKeys),
    Layer.provide(Layer.succeed(ServerWriter, Option.some(writer))),
    Layer.provide(assistantHost),
    Layer.provide(accessStub),
  );
  const billingUsageClient = Layer.effect(
    BillingMemberApi.Client,
    BillingMemberApi.pipe(
      Domain.protocolInProcess,
      Layer.build,
      Effect.flatMap((protocol) => Effect.provide(BillingMemberApi.client, protocol)),
      Effect.provide(actingAs(payerMember)),
    ),
  ).pipe(Layer.provide(billingHost));

  return Layer.mergeAll(
    billing,
    assistant,
    assistantClient,
    billingUsageClient,
    OwnersLive,
    rounds,
  );
};

const fakeWriter = (succeeds: boolean): LanguageModel.LanguageModel => ({
  [LanguageModel.TypeId]: LanguageModel.TypeId,
  generateText: (): Effect.Effect<any, AiError.AiError> =>
    succeeds
      ? Effect.succeed({ text: "ok" })
      : Effect.fail(
          AiError.make({
            module: "Peal",
            method: "test",
            reason: AiError.UnknownError.make({ description: "provider failed" }),
          }),
        ),
  generateObject: () => Effect.die(new Error("unused")),
  streamText: () => Effect.die(new Error("unused")) as never,
});

/** Enrols `workspaceId` under `partnerId` and seeds 1 unrelated prior billed unit. */
const seedPriorUnit = () =>
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const now = yield* DateTime.now;
    const month = monthOf(now);
    yield* billing
      .AddWorkspace({ workspaceId: partnerId, customerId: partnerId }, { consistency: "strong" })
      .pipe(Effect.orDie);
    yield* billing
      .RecordSubscription(
        {
          customerId: partnerId,
          subscriptionId: "sub-synthetic-partner",
          plan: "payAsYouGo",
          status: "active",
          occurredAt: now,
          providerCustomerId: "cus-synthetic-partner",
          startedAt: now,
        },
        { consistency: "strong" },
      )
      .pipe(Effect.orDie);
    yield* billing
      .AddWorkspace({ workspaceId, customerId: partnerId }, { consistency: "strong" })
      .pipe(Effect.orDie);
    yield* billing
      .ClaimUsage(
        {
          workspaceId,
          customerId: partnerId,
          month,
          meter: "assistantRequests",
          units: 1,
        },
        { commandId: "prior-unrelated-request", consistency: "strong" },
      )
      .pipe(Effect.orDie);

    return { now, month, today: calendarDayOf(now) };
  });

const readUsed = (month: ReturnType<typeof monthOf>) =>
  Effect.gen(function* () {
    const billingMember = yield* BillingMemberApi.Client;
    const usage = yield* billingMember.Usage.get(periodId(partnerId, month)).pipe(Effect.orDie);

    return usage?.meters.assistantRequests.used ?? 0;
  });

const readForgiven = (month: ReturnType<typeof monthOf>) =>
  Effect.gen(function* () {
    const billingMember = yield* BillingMemberApi.Client;
    const usage = yield* billingMember.Usage.get(periodId(partnerId, month)).pipe(Effect.orDie);

    return usage?.meters.assistantRequests.forgiven ?? 0;
  });

describe("metered assistant Terms retries", () => {
  it.live(
    "bills 1 unit when an Outdated OpenRequest is retried with the same requestId and produced",
    () =>
      Effect.gen(function* () {
        const { month, today } = yield* seedPriorUnit();
        const assistant = yield* AssistantInternalApi.Client;
        const requestId = RequestId.make("req-outdated-produced");

        // Attempt 1 with workspaceId as poolId -> rejected with Outdated({ poolId: partnerId, day }).
        const first = yield* assistant
          .OpenRequest(
            { requestId, workspaceId, poolId: workspaceId, day: today, use: "text" },
            { consistency: "strong" },
          )
          .pipe(Effect.result);
        assert.strictEqual(first._tag, "Failure");
        if (first._tag === "Failure") {
          assert.strictEqual(first.failure._tag, "Outdated");
        }

        // Attempt 2 with the same requestId and corrected poolId -> succeeds and must claim a fresh unit.
        const second = yield* assistant
          .OpenRequest(
            { requestId, workspaceId, poolId: partnerId, day: today, use: "text" },
            { consistency: "strong" },
          )
          .pipe(Effect.orDie);
        assert.strictEqual(second.reply.regime, "metered");

        yield* assistant
          .CloseRequest(
            { requestId, outcome: "produced" },
            { commandId: `close:${requestId}`, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        const used = yield* eventually(readUsed(month), (n) => n === 2);
        assert.strictEqual(used, 2);
      }).pipe(Effect.scoped, Effect.provide(world(fakeWriter(true)))),
    30_000,
  );

  it.live(
    "does not drift below prior billed usage when an Outdated-retried request fails and is forgiven",
    () =>
      Effect.gen(function* () {
        const { month, today } = yield* seedPriorUnit();
        const assistant = yield* AssistantInternalApi.Client;
        const requestId = RequestId.make("req-outdated-failed");

        const first = yield* assistant
          .OpenRequest(
            { requestId, workspaceId, poolId: workspaceId, day: today, use: "text" },
            { consistency: "strong" },
          )
          .pipe(Effect.result);
        assert.strictEqual(first._tag, "Failure");

        const second = yield* assistant
          .OpenRequest(
            { requestId, workspaceId, poolId: partnerId, day: today, use: "text" },
            { consistency: "strong" },
          )
          .pipe(Effect.orDie);
        assert.strictEqual(second.reply.regime, "metered");

        yield* assistant
          .CloseRequest(
            { requestId, outcome: "failed" },
            { commandId: `close:${requestId}`, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        // Wait for Settling.policy to apply ForgiveUsage.
        const forgiven = yield* eventually(readForgiven(month), (n) => n === 1);
        assert.strictEqual(forgiven, 1);

        const usedAfterForgive = yield* readUsed(month);
        assert.strictEqual(usedAfterForgive, 1);
      }).pipe(Effect.scoped, Effect.provide(world(fakeWriter(true)))),
    30_000,
  );

  it.live(
    "still releases the unit on unreachable after an Outdated retry with the same requestId",
    () =>
      Effect.gen(function* () {
        const { month, today } = yield* seedPriorUnit();
        const assistant = yield* AssistantInternalApi.Client;
        const requestId = RequestId.make("req-outdated-unreachable");

        const first = yield* assistant
          .OpenRequest(
            { requestId, workspaceId, poolId: workspaceId, day: today, use: "text" },
            { consistency: "strong" },
          )
          .pipe(Effect.result);
        assert.strictEqual(first._tag, "Failure");

        yield* assistant
          .OpenRequest(
            { requestId, workspaceId, poolId: partnerId, day: today, use: "text" },
            { consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const usedAfterOpen = yield* readUsed(month);
        assert.strictEqual(usedAfterOpen, 2);

        yield* assistant
          .CloseRequest(
            { requestId, outcome: "unreachable" },
            { commandId: `close:${requestId}`, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        const usedAfterRelease = yield* eventually(readUsed(month), (n) => n === 1);
        assert.strictEqual(usedAfterRelease, 1);
      }).pipe(Effect.scoped, Effect.provide(world(fakeWriter(true)))),
    30_000,
  );

  it.live(
    "duplicate OpenRequest (RequestExists) neither leaks an extra unit nor releases the active claim",
    () =>
      Effect.gen(function* () {
        const { month, today } = yield* seedPriorUnit();
        const assistant = yield* AssistantInternalApi.Client;
        const requestId = RequestId.make("req-duplicate-exists");

        yield* assistant
          .OpenRequest(
            { requestId, workspaceId, poolId: partnerId, day: today, use: "text" },
            { consistency: "strong" },
          )
          .pipe(Effect.orDie);
        const usedAfterFirst = yield* readUsed(month);
        assert.strictEqual(usedAfterFirst, 2);

        const duplicate = yield* assistant
          .OpenRequest(
            { requestId, workspaceId, poolId: partnerId, day: today, use: "text" },
            { consistency: "strong" },
          )
          .pipe(Effect.result);
        assert.strictEqual(duplicate._tag, "Failure");
        if (duplicate._tag === "Failure") {
          assert.strictEqual(duplicate.failure._tag, "RequestExists");
        }

        const usedAfterDuplicate = yield* readUsed(month);
        assert.strictEqual(usedAfterDuplicate, 2);
      }).pipe(Effect.scoped, Effect.provide(world(fakeWriter(true)))),
    30_000,
  );

  it.live(
    "RoundsLive bills 1 unit on a partner-pooled workspace after Outdated retry",
    () =>
      Effect.gen(function* () {
        const { month } = yield* seedPriorUnit();
        const owners = yield* Owners;
        const model = yield* LanguageModel.LanguageModel;
        const reqKey = "round-pooled-1";
        yield* owners.put(`request:${reqKey}`, { _tag: "Member", actor: requester });

        yield* model
          .generateText({ prompt: JSON.stringify({ requestId: reqKey }) })
          .pipe(Effect.orDie);

        const used = yield* readUsed(month);
        assert.strictEqual(used, 2);
      }).pipe(Effect.scoped, Effect.provide(world(fakeWriter(true)))),
    30_000,
  );

  it.live(
    "RoundsLive leaves prior usage intact when a partner-pooled round fails and is forgiven",
    () =>
      Effect.gen(function* () {
        const { month } = yield* seedPriorUnit();
        const owners = yield* Owners;
        const model = yield* LanguageModel.LanguageModel;
        const reqKey = "round-pooled-fail-1";
        yield* owners.put(`request:${reqKey}`, { _tag: "Member", actor: requester });

        const result = yield* model
          .generateText({ prompt: JSON.stringify({ requestId: reqKey }) })
          .pipe(Effect.result);
        assert.strictEqual(result._tag, "Failure");

        const forgiven = yield* eventually(readForgiven(month), (n) => n === 1);
        assert.strictEqual(forgiven, 1);
        const used = yield* readUsed(month);
        assert.strictEqual(used, 1);
      }).pipe(Effect.scoped, Effect.provide(world(fakeWriter(false)))),
    30_000,
  );

  it.live(
    "post-commit ConsistencyTimeout on OpenRequest does not double-return usage when the committed request later closes or expires",
    () => {
      let timeoutOpen = false;
      return Effect.gen(function* () {
        const { month, today } = yield* seedPriorUnit();
        const assistant = yield* AssistantInternalApi.Client;
        const requestId = RequestId.make("req-post-commit-timeout");

        // OpenRequest commits RequestOpened(regime: "metered"), then fails post-commit ConsistencyTimeout.
        timeoutOpen = true;
        const opened = yield* assistant
          .OpenRequest(
            { requestId, workspaceId, poolId: partnerId, day: today, use: "text" },
            { consistency: "strong" },
          )
          .pipe(Effect.result);
        timeoutOpen = false;

        assert.strictEqual(opened._tag, "Failure");
        if (opened._tag === "Failure") {
          assert.strictEqual(opened.failure._tag, "ConsistencyTimeout");
        }

        // TermsLive must NOT have returned the unit: baseline (1) + committed request (1) = 2.
        const usedAfterTimeout = yield* eventually(readUsed(month), (n) => n === 2);
        assert.strictEqual(usedAfterTimeout, 2);

        // When the committed request later closes as failed (or expires via RequestDeadline),
        // Settling.policy forgives it ONCE -> returns cleanly to prior baseline (1), NEVER 0!
        yield* assistant
          .CloseRequest(
            { requestId, outcome: "failed" },
            { commandId: `close:${requestId}`, consistency: "strong" },
          )
          .pipe(Effect.orDie);

        const forgiven = yield* eventually(readForgiven(month), (n) => n === 1);
        assert.strictEqual(forgiven, 1);
        const usedAfterClose = yield* readUsed(month);
        assert.strictEqual(usedAfterClose, 1);
      }).pipe(
        Effect.scoped,
        Effect.provide(world(fakeWriter(true), { shouldTimeoutApplied: () => timeoutOpen })),
      );
    },
    30_000,
  );

  it.live(
    "TermsLive keeps the claim on post-commit defect/interruption when Request is Open and returns it uninterruptibly on pre-commit interruption when Request is Unopened",
    () =>
      Effect.gen(function* () {
        const { month, today } = yield* seedPriorUnit();
        const assistant = yield* AssistantInternalApi.Client;
        const terms = yield* Terms;
        const requests = yield* Request;

        // 1. Pre-commit interruption on an Unopened request: TermsLive returns the unused claim uninterruptibly.
        const preId = RequestId.make("req-pre-commit-interrupt");
        const preOpts = rpcMiddlewareOptions({
          input: { requestId: preId, workspaceId, use: "text" },
        });
        const preExit = yield* terms(Effect.interrupt as never, preOpts).pipe(
          Effect.provideService(CurrentActor, requester),
          Effect.scoped,
          Effect.exit,
        );
        assert.isTrue(Exit.isFailure(preExit));
        assert.strictEqual((yield* requests.get(Request.ref(preId)))._tag, "Unopened");
        const usedAfterPre = yield* eventually(readUsed(month), (n) => n === 1);
        assert.strictEqual(usedAfterPre, 1);

        // 2. Post-commit defect/interruption after Request opened: TermsLive checks Request and keeps the unit.
        const postId = RequestId.make("req-post-commit-defect");
        const postOpts = rpcMiddlewareOptions({
          input: { requestId: postId, workspaceId, use: "text" },
        });
        const postExit = yield* terms(
          Effect.gen(function* () {
            // Commit RequestOpened directly on the assistant model, then die post-commit.
            yield* assistant
              .OpenRequest(
                { requestId: postId, workspaceId, poolId: partnerId, day: today, use: "text" },
                { consistency: "strong" },
              )
              .pipe(Effect.orDie);
            return yield* Effect.die(new Error("post-commit defect"));
          }) as never,
          postOpts,
        ).pipe(Effect.provideService(CurrentActor, requester), Effect.scoped, Effect.exit);
        assert.isTrue(Exit.isFailure(postExit));
        assert.strictEqual((yield* requests.get(Request.ref(postId)))._tag, "Open");
        // Note: outer TermsLive claimed +1, inner OpenRequest also ran TermsLive (+1), so 1 + 2 = 3.
        // Crucially, outer TermsLive did NOT return its unit after observing Request = Open.
        const usedAfterPost = yield* eventually(readUsed(month), (n) => n === 3);
        assert.strictEqual(usedAfterPost, 3);
      }).pipe(Effect.scoped, Effect.provide(world(fakeWriter(true)))),
    30_000,
  );
});
