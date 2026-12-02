import { Effect, Layer, Schema } from "effect";
import { RpcClient } from "effect/rpc";
import type { RpcMessage } from "effect/rpc";

import { tellTwoStepRefusal } from "#two-step/refusals.ts";

// A call's answer that failed, as the Domain protocol encodes it: the
// reasons of its cause, of which a `Fail` carries the model's or the
// session's error.
const isFailedExit = Schema.is(
  Schema.Struct({
    _tag: Schema.Literal("Exit"),
    exit: Schema.Struct({
      _tag: Schema.Literal("Failure"),
      cause: Schema.Array(Schema.Unknown),
    }),
  })
);

// The session's refusal for want of two-step verification
// (peal-domain-shared's `SecondStepRequired`), as one of those reasons.
const isTwoStepRefusal = Schema.is(
  Schema.Struct({
    _tag: Schema.Literal("Fail"),
    error: Schema.Struct({ _tag: Schema.Literal("SecondStepRequired") }),
  })
);

/** Tells the page when a failed answer is that refusal. */
const notice = (message: RpcMessage.FromServerEncoded): void => {
  if (isFailedExit(message) && message.exit.cause.some(isTwoStepRefusal)) {
    tellTwoStepRefusal();
  }
};

/**
 * An Api's protocol whose every answer is read once on its way to the
 * client, for the refusal the whole page acts on (two-step verification
 * a workspace now requires, `tellTwoStepRefusal`); the answer reaches
 * the caller unchanged.
 */
export const noticingRefusals = <E, R>(
  protocol: Layer.Layer<RpcClient.Protocol, E, R>
): Layer.Layer<RpcClient.Protocol, E, R> =>
  Layer.effect(
    RpcClient.Protocol,
    Effect.gen(function* noticing() {
      const inner = yield* RpcClient.Protocol;

      return RpcClient.Protocol.of({
        ...inner,
        run: (clientId, write) =>
          inner.run(clientId, (message) =>
            Effect.sync(() => {
              notice(message);
            }).pipe(Effect.andThen(write(message)))
          ),
      });
    })
  ).pipe(Layer.provide(protocol));
