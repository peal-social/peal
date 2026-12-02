import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { RpcClient } from "effect/rpc";
import type { RpcMessage } from "effect/rpc";

import { noticingRefusals } from "#api/noticing-refusals.ts";
import { onTwoStepRefusal } from "#two-step/refusals.ts";

// A protocol that answers each request with the message `answer` gives,
// through the writer its `run` was given, as the server's answer arrives.
const answering = (
  answer: (requestId: string) => RpcMessage.FromServerEncoded
) =>
  Layer.sync(RpcClient.Protocol, () => {
    let writer:
      | ((message: RpcMessage.FromServerEncoded) => Effect.Effect<void>)
      | undefined;

    return RpcClient.Protocol.of({
      codecFor: () => {
        throw new Error("not used");
      },
      run: (_clientId, write) =>
        Effect.suspend(() => {
          writer = write;

          return Effect.never;
        }),
      send: (_clientId, message) =>
        message._tag === "Request" && writer !== undefined
          ? writer(answer(String(message.id)))
          : Effect.void,
      supportsAck: false,
      supportsTransferables: false,
    });
  });

const failure = (requestId: string, error: { readonly _tag: string }) =>
  ({
    _tag: "Exit",
    exit: { _tag: "Failure", cause: [{ _tag: "Fail", error }] },
    requestId,
  }) as const;

const request: RpcMessage.RequestEncoded = {
  _tag: "Request",
  headers: [["peal-workspace", "ws_a"]],
  id: 1,
  payload: null,
  tag: "Posts.list",
};

/** What the client receives and what the page is told, for one answer. */
const exchange = (
  answer: (requestId: string) => RpcMessage.FromServerEncoded
) =>
  Effect.gen(function* exchanged() {
    const received: RpcMessage.FromServerEncoded[] = [];
    let told = 0;

    const stop = onTwoStepRefusal(() => {
      told += 1;
    });

    const protocol = yield* RpcClient.Protocol;
    yield* protocol
      .run(1, (message) => Effect.sync(() => received.push(message)))
      .pipe(Effect.forkChild({ startImmediately: true }));
    yield* protocol.send(1, request);
    stop();

    return { received, told };
  }).pipe(Effect.provide(noticingRefusals(answering(answer))));

describe(noticingRefusals, () => {
  it.effect(
    "tells the page when the session refuses for want of two-step verification",
    () =>
      Effect.gen(function* refused() {
        const { received, told } = yield* exchange((id) =>
          failure(id, { _tag: "SecondStepRequired" })
        );

        assert.strictEqual(told, 1);
        // The caller still gets the refusal, unchanged.
        assert.deepStrictEqual(received, [
          failure("1", { _tag: "SecondStepRequired" }),
        ]);
      })
  );

  it.effect("stays quiet for any other answer", () =>
    Effect.gen(function* quiet() {
      const other = yield* exchange((id) =>
        failure(id, { _tag: "MissingPermission" })
      );

      const success = yield* exchange((id) => ({
        _tag: "Exit",
        exit: { _tag: "Success", value: { _tag: "SecondStepRequired" } },
        requestId: id,
      }));

      assert.strictEqual(other.told, 0);
      assert.strictEqual(success.told, 0);
      assert.strictEqual(success.received.length, 1);
    })
  );
});
