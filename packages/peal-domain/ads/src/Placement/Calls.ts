import * as Effect from "effect/Effect";
import { networkAccountOf } from "../AdAccount/AdAccount.id.ts";
import type { Boost } from "../Boost/Boost.aggregate.ts";
import type { BoostId } from "../Boost/Boost.id.ts";
import { type Asked, type Call, callInFlight, type Outcome } from "../Boost/BoostState.ts";
import type { NetworkAccountId } from "../Network.ts";
import { EndCall } from "./EndCall.command.ts";
import type { Gate } from "./Gate.ts";
import type { Network, ObjectKind } from "./Network.external.ts";
import type {
  NetworkRefused,
  NetworkUnavailable,
  OutcomeUnknown,
  TokenRejected,
} from "./NetworkErrors.ts";
import { type CallPurpose, type QuietStep, StartCall } from "./StartCall.command.ts";

/** The steps that make an object, and the object each makes. */
export const creates = [
  { step: "createCampaign", object: "campaign" },
  { step: "createAdSet", object: "adSet" },
  { step: "createAd", object: "ad" },
] as const satisfies ReadonlyArray<{ readonly step: Call["step"]; readonly object: ObjectKind }>;

type WriteError = OutcomeUnknown | NetworkRefused | NetworkUnavailable | TokenRejected;

// A refusal, in the journal's words: its kind, and the network's code.
const refusedOf = (error: Exclude<WriteError, OutcomeUnknown>): Outcome => {
  if (error._tag === "NetworkRefused") {
    return { _tag: "Refused", kind: error.kind, code: error.code };
  }
  if (error._tag === "TokenRejected") {
    return { _tag: "Refused", kind: "tokenRejected", code: null };
  }
  return { _tag: "Refused", kind: "unavailable", code: error.code };
};

/**
 * The command ids a saga run gives what it sends a boost. A step that runs
 * again (the engine re-runs one cut short) may send other commands than its
 * first run did, so no command takes the id of its position in the step,
 * which an earlier run may have given another command: an aggregate answers
 * a known id with that command's receipt. Each id names what it records
 * instead. A call's end is the call's (`<boost>/end/<seq>`), whoever ends
 * it, as a call ends once. A call's start is the run's, with the call it
 * would be (`<run>/start/<seq>`), so a run that starts it again gets its
 * own answer back, and two runs never share one. `run` is the saga and its
 * key.
 */
export const commandIdsOf = (boostId: BoostId, run: string) => ({
  end: (seq: number) => `${boostId}/end/${seq}`,
  start: (s: Asked) => `${run}/start/${s.calls.length + 1}`,
  /** What the run sends once in a step: `<run>/<step>/<what>`. */
  once: (step: string, what: string) => `${run}/${step}/${what}`,
});

/**
 * How a saga step makes one boost's requests: each recorded before it
 * leaves (by the caller, with `start`, or `StartSpending` under `ids.start`)
 * and its end recorded after (`end`), every one through the account's gate.
 * `run` is the saga's name and key, which the command ids name.
 */
export const callsOf = (
  boostId: BoostId,
  run: string,
  services: {
    readonly boosts: Boost["Service"];
    readonly network: Network["Service"];
    readonly gate: Gate["Service"];
  },
) => {
  const { boosts, network, gate } = services;
  const ids = commandIdsOf(boostId, run);

  const end = (seq: number, outcome: Outcome) =>
    boosts
      .send(EndCall.make({ boostId, seq, outcome }), { commandId: ids.end(seq) })
      .pipe(Effect.map(({ reply }) => reply.next));

  // Record a request that spends nothing, before it leaves.
  const start = (s: Asked, step: QuietStep, purpose?: CallPurpose) =>
    boosts
      .send(
        StartCall.make(purpose === undefined ? { boostId, step } : { boostId, step, purpose }),
        { commandId: ids.start(s) },
      )
      .pipe(Effect.map(({ reply }) => reply.call));

  // A network write, its refusals in the model's words. A defect of the
  // adapter is a lost answer: the request may have left.
  const write = <A, R>(account: NetworkAccountId, call: Effect.Effect<A, WriteError, R>) =>
    gate.serial(account, call).pipe(
      Effect.map((value) => ({ _tag: "Done" as const, value })),
      Effect.catch((error) => {
        let result:
          | { readonly _tag: "Lost" }
          | { readonly _tag: "Refused"; readonly outcome: Outcome };
        if (error._tag === "OutcomeUnknown" || error._tag === "Lost") {
          result = { _tag: "Lost" };
        } else if (error._tag === "NotTaken") {
          // Never sent: refused for now, tried again later.
          result = {
            _tag: "Refused",
            outcome: { _tag: "Refused", kind: "unavailable", code: null },
          };
        } else {
          result = { _tag: "Refused", outcome: refusedOf(error) };
        }
        return Effect.succeed(result);
      }),
      Effect.catchDefect(() => Effect.succeed({ _tag: "Lost" } as const)),
    );

  // What a lookup of a step's object says: found, absent, or unknown. A
  // lookup that fails or breaks can tell nothing.
  const lookUp = (s: Asked, call: Pick<Call, "step">) => {
    const account = networkAccountOf(s.order.adAccountId);
    const made = creates.find((each) => each.step === call.step);
    if (made !== undefined) {
      return gate
        .serial(
          account,
          network.find({
            networkAccountId: account,
            adAccountId: s.order.adAccountId,
            boostId,
            object: made.object,
          }),
        )
        .pipe(
          Effect.map((looked): Outcome =>
            looked._tag === "Found" ? { _tag: "Found", objectId: looked.objectId } : looked,
          ),
          Effect.orElseSucceed((): Outcome => ({ _tag: "Unknown" })),
          Effect.catchDefect(() => Effect.succeed<Outcome>({ _tag: "Unknown" })),
        );
    }
    let objectId: string | null;
    if (call.step === "activateAd") {
      objectId = s.objects.adId;
    } else if (call.step === "activateAdSet") {
      objectId = s.objects.adSetId;
    } else {
      objectId = s.objects.campaignId;
    }
    if (objectId === null) return Effect.succeed<Outcome>({ _tag: "Unknown" });
    const wanted = call.step !== "pause";
    return gate
      .serial(
        account,
        network.isRunning({
          networkAccountId: account,
          adAccountId: s.order.adAccountId,
          objectId,
        }),
      )
      .pipe(
        Effect.map((looked): Outcome => {
          if (looked._tag === "Unknown") return { _tag: "Unknown" };
          return looked.running === wanted ? { _tag: "Found", objectId } : { _tag: "Absent" };
        }),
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
  const sent = <A, R>(
    s: Asked,
    seq: number,
    step: Call["step"],
    call: Effect.Effect<A, WriteError, R>,
    objectOf: (value: A) => string | null,
  ) =>
    Effect.gen(function* () {
      const result = yield* write(networkAccountOf(s.order.adAccountId), call);
      if (result._tag === "Done")
        return yield* end(seq, { _tag: "Done", objectId: objectOf(result.value) });
      if (result._tag === "Refused") return yield* end(seq, result.outcome);
      const outcome = yield* lookUp(s, { step });

      return yield* end(seq, outcome);
    });

  return { ids, end, start, lookUp, settlePending, sent };
};
