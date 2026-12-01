import * as Effect from "effect/Effect";
import { networkAccountOf } from "../AdAccount/AdAccount.id.ts";
import type { Boost } from "../Boost/Boost.aggregate.ts";
import type { BoostId } from "../Boost/Boost.id.ts";
import { type Asked, type Call, callInFlight, type Outcome } from "../Boost/BoostState.ts";
import type { NetworkAccountId } from "../Network.ts";
import { EndCall } from "./EndCall.command.ts";
import type { Gate } from "./Gate.ts";
import type { Network, ObjectKind } from "./Network.external.ts";
import type { NetworkRefused, NetworkUnavailable, OutcomeUnknown, TokenRejected } from "./NetworkErrors.ts";

/** The steps that make an object, and the object each makes. */
export const creates = [
  { step: "createCampaign", object: "campaign" },
  { step: "createAdSet", object: "adSet" },
  { step: "createAd", object: "ad" },
] as const satisfies ReadonlyArray<{ readonly step: Call["step"]; readonly object: ObjectKind }>;

type WriteError = OutcomeUnknown | NetworkRefused | NetworkUnavailable | TokenRejected;

// A refusal, in the journal's words: its kind, and the network's code.
const refusedOf = (error: Exclude<WriteError, OutcomeUnknown>): Outcome =>
  error._tag === "NetworkRefused"
    ? { _tag: "Refused", kind: error.kind, code: error.code }
    : error._tag === "TokenRejected"
      ? { _tag: "Refused", kind: "tokenRejected", code: null }
      : { _tag: "Refused", kind: "unavailable", code: error.code };

/**
 * How a saga step makes one boost's requests: each recorded before it
 * leaves (by the caller, with `StartCall` or `StartSpending`) and its end
 * recorded after (`end`), every one through the account's gate.
 */
export const callsOf = (
  boostId: BoostId,
  services: {
    readonly boosts: Boost["Service"];
    readonly network: Network["Service"];
    readonly gate: Gate["Service"];
  },
) => {
  const { boosts, network, gate } = services;

  const end = (seq: number, outcome: Outcome) =>
    boosts.send(new EndCall({ boostId, seq, outcome })).pipe(Effect.map(({ reply }) => reply.next));

  // A network write, its refusals in the model's words. A defect of the
  // adapter is a lost answer: the request may have left.
  const write = <A, R>(account: NetworkAccountId, call: Effect.Effect<A, WriteError, R>) =>
    gate.serial(account, call).pipe(
      Effect.map((value) => ({ _tag: "Done" as const, value })),
      Effect.catch((error) =>
        Effect.succeed(
          error._tag === "OutcomeUnknown" || error._tag === "Lost"
            ? ({ _tag: "Lost" } as const)
            : error._tag === "NotTaken"
              ? // Never sent: refused for now, tried again later.
                ({ _tag: "Refused" as const, outcome: { _tag: "Refused" as const, kind: "unavailable", code: null } })
              : ({ _tag: "Refused" as const, outcome: refusedOf(error) }),
        ),
      ),
      Effect.catchDefect(() => Effect.succeed({ _tag: "Lost" } as const)),
    );

  // What a lookup of a step's object says: found, absent, or unknown. A
  // lookup that fails or breaks can tell nothing.
  const lookUp = (s: Asked, call: Pick<Call, "step">) => {
    const account = networkAccountOf(s.order.adAccountId);
    const made = creates.find((each) => each.step === call.step);
    if (made !== undefined) {
      return gate.serial(account, network.find({ networkAccountId: account, adAccountId: s.order.adAccountId, boostId, object: made.object })).pipe(
        Effect.map((looked): Outcome => (looked._tag === "Found" ? { _tag: "Found", objectId: looked.objectId } : looked)),
        Effect.orElseSucceed((): Outcome => ({ _tag: "Unknown" })),
        Effect.catchDefect(() => Effect.succeed<Outcome>({ _tag: "Unknown" })),
      );
    }
    const objectId =
      call.step === "activateAd" ? s.objects.adId : call.step === "activateAdSet" ? s.objects.adSetId : s.objects.campaignId;
    if (objectId === null) return Effect.succeed<Outcome>({ _tag: "Unknown" });
    const wanted = call.step !== "pause";
    return gate.serial(account, network.isRunning({ networkAccountId: account, adAccountId: s.order.adAccountId, objectId })).pipe(
      Effect.map((looked): Outcome =>
        looked._tag === "Unknown"
          ? { _tag: "Unknown" }
          : looked.running === wanted
            ? { _tag: "Found", objectId }
            : { _tag: "Absent" },
      ),
      Effect.orElseSucceed((): Outcome => ({ _tag: "Unknown" })),
      Effect.catchDefect(() => Effect.succeed<Outcome>({ _tag: "Unknown" })),
    );
  };

  // A call recorded and never ended: looked up, and its end recorded.
  const settlePending = (s: Asked) =>
    Effect.gen(function* () {
      const pending = callInFlight(s);
      if (pending === undefined) return undefined;
      const outcome = yield* lookUp(s, pending);
      return { step: pending.step, outcome, next: yield* end(pending.seq, outcome) };
    });

  // Send a write recorded as call `seq`, and record how it ended.
  const sent = <A, R>(s: Asked, seq: number, step: Call["step"], call: Effect.Effect<A, WriteError, R>, objectOf: (value: A) => string | null) =>
    Effect.gen(function* () {
      const result = yield* write(networkAccountOf(s.order.adAccountId), call);
      if (result._tag === "Done") return yield* end(seq, { _tag: "Done", objectId: objectOf(result.value) });
      if (result._tag === "Refused") return yield* end(seq, result.outcome);
      return yield* end(seq, yield* lookUp(s, { step }));
    });

  return { end, lookUp, settlePending, sent };
};
