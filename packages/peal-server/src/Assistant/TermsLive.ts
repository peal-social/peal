import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { Use } from "peal-domain-assistant/Provider/Catalogue";
import { claimIdOf } from "peal-domain-assistant/Request/Allowance.external";
import {
  CurrentTerms,
  type Terms as TermsValue,
} from "peal-domain-assistant/Request/CurrentTerms.context";
import { Request } from "peal-domain-assistant/Request/Request.aggregate";
import { RequestId } from "peal-domain-assistant/Request/Request.id";
import { Terms } from "peal-domain-assistant/Request/Terms.middleware";
import { InternalApi as BillingInternalApi } from "peal-domain-billing/InternalApi.api";
import { monthOf } from "peal-domain-billing/Period/Period.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { type PayerClients, payerOf } from "../Billing/Payers.ts";
import { randomUuid } from "../RandomIds.ts";
import { ChoicesReader } from "./ChoicesReader.ts";
import { ServerModels } from "./ServerModels.ts";

const Asked = Schema.Struct({
  input: Schema.Struct({ requestId: RequestId, workspaceId: WorkspaceId, use: Use }),
});
const askedOf = Schema.decodeUnknownOption(Asked);

const isConsistencyTimeout = (cause: unknown): boolean =>
  Predicate.isTagged(cause, "ConsistencyTimeout");

/** The meter a use spends on billing's book: images apart, every other request one of text. */
const meterOf = (use: Use) =>
  use === "image" ? ("assistantImages" as const) : ("assistantRequests" as const);

/**
 * The assistant's `Terms` middleware, as the model documents it: which
 * regime a request is asked under, read before the decision.
 *
 * 1. A use the workspace answers with its own provider (its `Choices`):
 *    `Own`, in the workspace's pool, and nothing of Peal's is read.
 * 2. A use the server has no model for: `Off`.
 * 3. A server that does not bill (billing's `Limits` names no customer and
 *    no plan): `Daily`, the workspace alone, with `PEAL_AI_DAILY_REQUESTS`.
 * 4. A customer on a legacy plan: `Daily`, pooled across its workspaces,
 *    with the plan's `assistantRequests` a day.
 * 5. Every other customer (no payment method, per-account pricing, a
 *    payment failing): `Metered`. One unit of the use's meter is claimed
 *    with `ClaimUsage` under a fresh per-attempt id
 *    (`request:<requestId>:<attemptId>`) before the decision, and given
 *    back with `ReturnUsage` under `<claimId>:return` whenever the attempt
 *    fails pre-commit (including `Outdated`, `Busy`, `ProviderChanged`, and
 *    `RequestExists`), so a retry never replays a returned claim receipt
 *    and never collides with `Settling`'s `request:<requestId>:return` or
 *    `request:<requestId>:forgive`. Post-commit failures (`ConsistencyTimeout`
 *    or a defect/interruption after `Request` has already opened) keep the
 *    claim so `Settling.policy` settles it once without double-decrementing.
 *
 * It never refuses: what it found is the decision's to judge.
 */
export const TermsLive = Layer.effect(
  Terms,
  Effect.gen(function* () {
    const billing = yield* BillingInternalApi.Client;
    const choices = yield* ChoicesReader;
    const models = yield* ServerModels;
    const requests = yield* Request;
    const context = yield* Effect.context<PayerClients>();

    const termsOf = (requestId: string, workspaceId: WorkspaceId, use: Use) =>
      Effect.gen(function* () {
        if ((yield* choices.own(workspaceId)).includes(use)) {
          return {
            terms: { _tag: "Own", poolId: workspaceId } satisfies TermsValue,
            claim: Option.none(),
          };
        }
        const servedOf = (kind: Use) => {
          if (kind === "text") return models.text;
          if (kind === "image") return models.image;
          return Option.none();
        };
        const served = servedOf(use);
        if (Option.isNone(served)) {
          return {
            terms: { _tag: "Off", poolId: workspaceId } satisfies TermsValue,
            claim: Option.none(),
          };
        }
        const limits = yield* billing.Limits({ workspaceId, socialAccounts: 0 }).pipe(Effect.orDie);
        if (limits.customerId === null && limits.plan === null) {
          const daily: TermsValue = {
            _tag: "Daily",
            poolId: workspaceId,
            limit: models.dailyRequests,
            imageLimit: models.dailyRequests,
            imageCost: models.imageCost,
          };
          return { terms: daily, claim: Option.none() };
        }
        const customerId = yield* payerOf(workspaceId);
        if (limits.standing === "legacy") {
          const daily: TermsValue = {
            _tag: "Daily",
            poolId: customerId,
            limit: limits.limits.assistantRequests,
            imageLimit: limits.limits.assistantRequests,
            imageCost: models.imageCost,
          };
          return { terms: daily, claim: Option.none() };
        }
        const now = yield* DateTime.now;
        const book = {
          workspaceId,
          customerId,
          month: monthOf(now),
          meter: meterOf(use),
          units: 1,
        };
        const claimId = `${claimIdOf(requestId)}:${yield* randomUuid}`;
        const claim = yield* billing.ClaimUsage(book, { commandId: claimId }).pipe(
          Effect.as({ _tag: "Granted" as const, fresh: true }),
          Effect.catchTag("LimitReached", ({ reason }) =>
            Effect.succeed({ _tag: "Refused" as const, reason }),
          ),
          Effect.orDie,
        );

        const metered: TermsValue = { _tag: "Metered", poolId: customerId, claim };
        return {
          terms: metered,
          claim: claim._tag === "Granted" ? Option.some({ book, claimId }) : Option.none(),
        };
      }).pipe(Effect.provide(context));

    return (effect, { payload }) => {
      const asked = askedOf(payload);
      if (Option.isNone(asked))
        return Effect.die(new Error("Terms needs the request's id, workspace and use"));
      const { requestId, workspaceId, use } = asked.value.input;
      return Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const { terms, claim } = yield* termsOf(requestId, workspaceId, use);
          const exit = yield* Effect.exit(
            restore(Effect.provideService(effect, CurrentTerms, terms)),
          );
          if (Exit.isFailure(exit) && Option.isSome(claim)) {
            const failure = Cause.findErrorOption(exit.cause);
            // `ConsistencyTimeout` is raised post-commit after `OpenRequest`
            // has already committed `RequestOpened`: `Settling.policy` (via
            // `CloseRequest` or `RequestDeadline`) will settle the unit, so
            // returning it here would double-decrement. Every other typed
            // rejection (`Outdated`, `Busy`, `ProviderChanged`, `RequestExists`,
            // etc.) is pre-commit and must return this attempt's claim. For
            // defects/interruptions, check authoritative `Request` state.
            const shouldReturn = Option.isSome(failure)
              ? !isConsistencyTimeout(failure.value)
              : (yield* requests.get(Request.ref(requestId)))._tag === "Unopened";
            if (shouldReturn) {
              yield* billing
                .ReturnUsage(claim.value.book, { commandId: `${claim.value.claimId}:return` })
                .pipe(Effect.orDie, Effect.provide(context));
            }
          }
          return yield* exit;
        }),
      );
    };
  }),
);
