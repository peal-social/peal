import { assert, describe, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { RpcClient } from "effect/rpc";
import type { RpcMessage } from "effect/rpc";

import { byWorkspace } from "#api/workspace-protocol.ts";

// A protocol that keeps what each address was sent, and answers a live
// read through the writer its `run` was given, as the WebSocket protocol
// does once the server pushes.
interface Sent {
  readonly url: string;
  readonly message: RpcMessage.FromClientEncoded;
}

const recording = (sent: Sent[]) => (url: string) =>
  Layer.sync(RpcClient.Protocol, () => {
    const writers = new Map<
      number,
      (message: RpcMessage.FromServerEncoded) => Effect.Effect<void>
    >();

    return RpcClient.Protocol.of({
      codecFor: () => {
        throw new Error("not used");
      },
      run: (clientId, write) =>
        Effect.suspend(() => {
          writers.set(clientId, write);

          return Effect.never;
        }),
      send: (clientId, message) =>
        Effect.suspend(() => {
          sent.push({ message, url });
          const write = writers.get(clientId);

          if (message._tag !== "Request" || write === undefined) {
            return Effect.void;
          }

          const chunk = write({
            _tag: "Chunk",
            requestId: String(message.id),
            values: [url],
          });

          // A live read's send lasts as long as the read.
          return message.tag.endsWith(".get")
            ? chunk
            : Effect.andThen(chunk, Effect.never);
        }),
      supportsAck: false,
      supportsTransferables: false,
    });
  });

const request = (
  id: number,
  tag: string,
  headers: readonly [string, string][]
): RpcMessage.RequestEncoded => ({
  _tag: "Request",
  headers,
  id,
  payload: null,
  tag,
});

const base = "https://app.example/api/rpc/inbox";

describe(byWorkspace, () => {
  it.effect(
    "sends a live read to its workspace's path, and everything else to the Api's",
    () => {
      const sent: Sent[] = [];
      const received: RpcMessage.FromServerEncoded[] = [];

      return Effect.gen(function* routes() {
        const protocol = yield* RpcClient.Protocol;
        yield* protocol
          .run(1, (message) => Effect.sync(() => received.push(message)))
          .pipe(Effect.forkChild({ startImmediately: true }));

        const live = (message: RpcMessage.RequestEncoded) =>
          protocol
            .send(1, message)
            .pipe(Effect.forkChild({ startImmediately: true }));

        yield* live(request(1, "Outbox.watch", [["peal-workspace", "ws_a"]]));
        yield* protocol.send(
          1,
          request(2, "Outbox.get", [["peal-workspace", "ws_a"]])
        );
        yield* live(request(3, "Roster.watch", []));
        yield* live(request(4, "Details.events", [["Peal-Workspace", "ws b"]]));
        yield* protocol.send(1, { _tag: "Interrupt", requestId: 1 });

        assert.deepStrictEqual(
          sent.map(({ message, url }) => [
            url,
            message._tag === "Request" ? message.id : message._tag,
          ]),
          [
            [`${base}/w/ws_a`, 1],
            [base, 2],
            [base, 3],
            [`${base}/w/ws%20b`, 4],
            [`${base}/w/ws_a`, "Interrupt"],
          ]
        );
        // What the workspace's protocol pushed reaches the client's writer.
        assert.deepStrictEqual(
          received.map((message) =>
            message._tag === "Chunk" ? message.values : []
          ),
          [[`${base}/w/ws_a`], [base], [base], [`${base}/w/ws%20b`]]
        );
      }).pipe(Effect.provide(byWorkspace(base, recording(sent))));
    }
  );
});
