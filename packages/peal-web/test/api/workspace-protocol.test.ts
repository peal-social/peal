import * as Domain from "@alchemy.run/domain";
import { assert, describe, it } from "@effect/vitest";
import { Deferred, Duration, Effect, Exit, Fiber, Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { RpcClient } from "effect/rpc";
import type { RpcMessage } from "effect/rpc";
import { Socket } from "effect/socket";
import { TestClock } from "effect/testing";
import {
  boundedReauthWebSocket,
  byWorkspace,
  REAUTHORIZE_BACKOFF_CLOSE_CODE,
  REAUTHORIZE_CLOSE_CODE,
} from "#api/workspace-protocol.ts";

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
          return message.tag.endsWith(".get") ? chunk : Effect.andThen(chunk, Effect.never);
        }),
      supportsAck: false,
      supportsTransferables: false,
    });
  });

const request = (
  id: number,
  tag: string,
  headers: readonly [string, string][],
): RpcMessage.RequestEncoded => ({
  _tag: "Request",
  headers,
  id,
  payload: null,
  tag,
});

const base = "https://app.example/api/rpc/inbox";

describe(byWorkspace, () => {
  it.effect("sends a live read to its workspace's path, and everything else to the Api's", () => {
    const sent: Sent[] = [];
    const received: RpcMessage.FromServerEncoded[] = [];

    return Effect.gen(function* routes() {
      const protocol = yield* RpcClient.Protocol;
      yield* protocol
        .run(1, (message) => Effect.sync(() => received.push(message)))
        .pipe(Effect.forkChild({ startImmediately: true }));

      const live = (message: RpcMessage.RequestEncoded) =>
        protocol.send(1, message).pipe(Effect.forkChild({ startImmediately: true }));

      yield* live(request(1, "Outbox.watch", [["peal-workspace", "ws_a"]]));
      yield* protocol.send(1, request(2, "Outbox.get", [["peal-workspace", "ws_a"]]));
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
        ],
      );
      // What the workspace's protocol pushed reaches the client's writer.
      assert.deepStrictEqual(
        received.map((message) => (message._tag === "Chunk" ? message.values : [])),
        [[`${base}/w/ws_a`], [base], [base], [`${base}/w/ws%20b`]],
      );
    }).pipe(Effect.provide(byWorkspace(base, recording(sent))));
  });

  it.effect(
    "keeps a live read sent before the client's run has started, and gives it what the server pushes",
    () => {
      const pushTo = new Map<
        string,
        (message: RpcMessage.FromServerEncoded) => Effect.Effect<void>
      >();

      const received: RpcMessage.FromServerEncoded[] = [];

      // A protocol whose server pushes later, through the writer its run was given.
      const pushing = (url: string) =>
        Layer.succeed(
          RpcClient.Protocol,
          RpcClient.Protocol.of({
            codecFor: () => {
              throw new Error("not used");
            },
            run: (_clientId, write) =>
              Effect.suspend(() => {
                pushTo.set(url, write);

                return Effect.never;
              }),
            send: (_clientId, message) =>
              message._tag === "Request" && message.tag.endsWith(".watch")
                ? Effect.never
                : Effect.void,
            supportsAck: false,
            supportsTransferables: false,
          }),
        );

      return Effect.gen(function* sentFirst() {
        const protocol = yield* RpcClient.Protocol;
        // The client forks its run, which starts after the read is sent.
        yield* protocol
          .run(1, (message) => Effect.sync(() => received.push(message)))
          .pipe(Effect.forkChild);
        yield* protocol
          .send(1, request(1, "Outbox.watch", [["peal-workspace", "ws_a"]]))
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* Effect.yieldNow;

        const push = pushTo.get(`${base}/w/ws_a`);
        assert.isDefined(push);
        yield* push({ _tag: "Chunk", requestId: "1", values: ["pushed"] });

        assert.deepStrictEqual(received, [{ _tag: "Chunk", requestId: "1", values: ["pushed"] }]);
      }).pipe(Effect.provide(byWorkspace(base, pushing)));
    },
  );

  it.effect(
    "cancels a live read interrupted while workspace protocol setup is still pending without starting it",
    () =>
      Effect.gen(function* interruptedDuringSetup() {
        const sent: Sent[] = [];
        const workspaceReady = yield* Deferred.make<void>();

        const delayedWorkspace = (url: string) =>
          url === base
            ? recording(sent)(url)
            : workspaceReady.pipe(Deferred.await, Effect.as(recording(sent)(url)), Layer.unwrap);

        return yield* Effect.gen(function* run() {
          const protocol = yield* RpcClient.Protocol;
          yield* protocol
            .run(1, () => Effect.void)
            .pipe(Effect.forkChild({ startImmediately: true }));

          const readFiber = yield* protocol
            .send(1, request(1, "Outbox.watch", [["peal-workspace", "ws_a"]]))
            .pipe(Effect.forkChild({ startImmediately: true }));
          yield* Effect.yieldNow;

          // Interrupt arrives before workspace protocol setup finishes.
          const interruptFiber = yield* protocol
            .send(1, { _tag: "Interrupt", requestId: 1 })
            .pipe(Effect.forkChild({ startImmediately: true }));
          yield* Effect.yieldNow;

          // Interrupt must not block on workspace setup and must not leak to plain.
          assert.isDefined(interruptFiber.pollUnsafe());
          assert.deepStrictEqual(sent, []);

          // Now finish workspace protocol setup and verify the cancelled read never starts.
          yield* Deferred.succeed(workspaceReady, undefined);
          yield* Fiber.await(readFiber);
          yield* Effect.yieldNow;

          assert.deepStrictEqual(sent, []);

          // Subsequent reads for the same workspace still work cleanly.
          const live2 = yield* protocol
            .send(1, request(2, "Outbox.watch", [["peal-workspace", "ws_a"]]))
            .pipe(Effect.forkChild({ startImmediately: true }));
          yield* Effect.yieldNow;
          assert.deepStrictEqual(
            sent.map(({ message, url }) => [
              url,
              message._tag === "Request" ? message.id : message._tag,
            ]),
            [[`${base}/w/ws_a`, 2]],
          );
          yield* Fiber.interrupt(live2);
        }).pipe(Effect.provide(byWorkspace(base, delayedWorkspace)));
      }),
  );

  it.effect(
    "stops a dispatched live read even when the inner protocol drops its Interrupt message",
    () =>
      Effect.gen(function* droppedInterrupt() {
        let finalized = false;
        let receivedInterrupt = false;

        const ignoringInterrupt = (_url: string) =>
          Layer.succeed(
            RpcClient.Protocol,
            RpcClient.Protocol.of({
              codecFor: () => {
                throw new Error("not used");
              },
              run: () => Effect.never,
              send: (_clientId, message) => {
                if (message._tag === "Interrupt") {
                  receivedInterrupt = true;

                  return Effect.void;
                }

                return Effect.never.pipe(
                  Effect.onInterrupt(() =>
                    Effect.sync(() => {
                      finalized = true;
                    }),
                  ),
                );
              },
              supportsAck: false,
              supportsTransferables: false,
            }),
          );

        return yield* Effect.gen(function* run() {
          const protocol = yield* RpcClient.Protocol;
          const readFiber = yield* protocol
            .send(1, request(1, "Outbox.watch", [["peal-workspace", "ws_a"]]))
            .pipe(Effect.forkChild({ startImmediately: true }));
          yield* Effect.yieldNow;

          yield* protocol.send(1, { _tag: "Interrupt", requestId: 1 });
          const exit = yield* Fiber.await(readFiber);

          assert.isTrue(receivedInterrupt);
          assert.isTrue(finalized);
          assert.isTrue(Exit.isSuccess(exit));
        }).pipe(Effect.provide(byWorkspace(base, ignoringInterrupt)));
      }),
  );
});

interface FakeSocket extends Socket.WebSocketLike {
  readonly url: string;
  readonly emitOpen: () => void;
  readonly emitMessage: (data: string) => void;
  readonly emitClose: (code: number, reason?: string) => void;
  readonly closedCodes: number[];
}

const makeFakeSocket = (url: string): FakeSocket => {
  let readyState = 0;
  const closedCodes: number[] = [];
  const listeners = new Map<
    "open" | "message" | "error" | "close",
    Set<{ readonly fn: (event: Socket.WebSocketEvent) => void; readonly once: boolean }>
  >();

  const emit = (type: "open" | "message" | "error" | "close", event: Socket.WebSocketEvent) => {
    const entries = listeners.get(type);
    if (entries === undefined) {
      return;
    }

    for (const entry of Array.from(entries)) {
      if (entry.once) {
        entries.delete(entry);
      }
      entry.fn(event);
    }
  };

  return {
    addEventListener: (type, fn, options) => {
      let set = listeners.get(type);
      if (set === undefined) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add({ fn, once: options?.once === true });
    },
    close: (code) => {
      if (code !== undefined) {
        closedCodes.push(code);
      }
      readyState = 3;
    },
    closedCodes,
    emitClose: (code, reason) => {
      readyState = 3;
      emit(
        "close",
        reason === undefined ? { code, type: "close" } : { code, reason, type: "close" },
      );
    },
    emitMessage: (data) => {
      emit("message", { data, type: "message" });
    },
    emitOpen: () => {
      readyState = 1;
      emit("open", { type: "open" });
    },
    get readyState() {
      return readyState;
    },
    removeEventListener: (type, fn) => {
      const set = listeners.get(type);
      if (set === undefined) {
        return;
      }

      for (const entry of set) {
        if (entry.fn === fn) {
          set.delete(entry);
        }
      }
    },
    send: () => undefined,
    url,
  };
};

describe(boundedReauthWebSocket, () => {
  it.effect(
    "bounds consecutive zero-backoff 4000 reconnects, engages exponential backoff, and fails cleanly",
    () =>
      Effect.gen(function* reauthLoop() {
        const opened: FakeSocket[] = [];
        const wsLayer = boundedReauthWebSocket().pipe(
          Layer.provide(
            Layer.succeed(Socket.WebSocketConstructor, (url) => {
              const socket = makeFakeSocket(url);
              opened.push(socket);

              return socket;
            }),
          ),
        );

        const protocolLayer = byWorkspace(base, Domain.protocolWebSocket).pipe(
          Layer.provide(Layer.mergeAll(FetchHttpClient.layer, wsLayer)),
        );

        return yield* Effect.gen(function* run() {
          const protocol = yield* RpcClient.Protocol;
          yield* protocol
            .run(1, () => Effect.void)
            .pipe(Effect.forkChild({ startImmediately: true }));

          const readFiber = yield* protocol
            .send(1, request(1, "Outbox.watch", [["peal-workspace", "ws_a"]]))
            .pipe(Effect.forkChild({ startImmediately: true }));
          yield* Effect.yieldNow;

          // Attempt 1 opens and closes immediately with 4000 -> immediate reconnect #1.
          assert.strictEqual(opened.length, 1);
          opened[0]?.emitOpen();
          yield* Effect.yieldNow;
          opened[0]?.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
          yield* Effect.yieldNow;
          assert.strictEqual(opened.length, 2);

          // Attempt 2 opens and closes immediately with 4000 -> immediate reconnect #2.
          opened[1]?.emitOpen();
          yield* Effect.yieldNow;
          opened[1]?.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
          yield* Effect.yieldNow;
          assert.strictEqual(opened.length, 3);

          // Attempt 3 closes immediately with 4000 -> exceeds immediate budget (2),
          // so Domain.protocolWebSocket must back off (200ms) instead of reconnecting at t=0.
          opened[2]?.emitOpen();
          yield* Effect.yieldNow;
          opened[2]?.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
          yield* Effect.yieldNow;
          assert.strictEqual(opened.length, 3);

          yield* TestClock.adjust("199 millis");
          assert.strictEqual(opened.length, 3);
          yield* TestClock.adjust("1 millis");
          assert.strictEqual(opened.length, 4);

          // Continued rapid 4000 closes continue backing off and terminate after RECONNECTS (8).
          for (let failure = 2; failure <= 9; failure += 1) {
            const current = opened.at(-1);
            assert.isDefined(current);
            current.emitOpen();
            yield* Effect.yieldNow;
            current.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
            yield* Effect.yieldNow;
            if (failure <= 8) {
              const expectedBackoffMs = Math.min(5_000, 100 * 2 ** failure);
              const countBefore = opened.length;
              yield* TestClock.adjust(Duration.millis(expectedBackoffMs - 1));
              assert.strictEqual(opened.length, countBefore);
              yield* TestClock.adjust("1 millis");
              assert.strictEqual(opened.length, countBefore + 1);
            }
          }

          const exit = yield* Fiber.await(readFiber);
          assert.isTrue(Exit.isFailure(exit));
        }).pipe(Effect.provide(protocolLayer));
      }),
  );

  it.effect("resets the consecutive 4000 budget after healthy traffic or long open time", () =>
    Effect.gen(function* resetsOnHealth() {
      const opened: FakeSocket[] = [];
      const received: RpcMessage.FromServerEncoded[] = [];
      const wsLayer = boundedReauthWebSocket().pipe(
        Layer.provide(
          Layer.succeed(Socket.WebSocketConstructor, (url) => {
            const socket = makeFakeSocket(url);
            opened.push(socket);

            return socket;
          }),
        ),
      );

      const protocolLayer = byWorkspace(base, Domain.protocolWebSocket).pipe(
        Layer.provide(Layer.mergeAll(FetchHttpClient.layer, wsLayer)),
      );

      return yield* Effect.gen(function* run() {
        const protocol = yield* RpcClient.Protocol;
        yield* protocol
          .run(1, (message) => Effect.sync(() => received.push(message)))
          .pipe(Effect.forkChild({ startImmediately: true }));

        const readFiber = yield* protocol
          .send(1, request(1, "Outbox.watch", [["peal-workspace", "ws_a"]]))
          .pipe(Effect.forkChild({ startImmediately: true }));
        yield* Effect.yieldNow;

        // Burn both immediate 4000 retries and trigger the first backoff.
        for (let i = 0; i < 3; i += 1) {
          opened[i]?.emitOpen();
          yield* Effect.yieldNow;
          opened[i]?.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
          yield* Effect.yieldNow;
        }
        assert.strictEqual(opened.length, 3);

        // Advance through backoff; socket 4 receives a healthy live frame.
        yield* TestClock.adjust("200 millis");
        assert.strictEqual(opened.length, 4);
        opened[3]?.emitOpen();
        yield* Effect.yieldNow;
        opened[3]?.emitMessage(
          JSON.stringify({ _tag: "Chunk", cursor: 1, requestId: "1", values: ["ok"] }),
        );
        yield* Effect.yieldNow;
        assert.strictEqual(received.length, 1);

        // Subsequent 4000 reauth after healthy traffic reconnects immediately again.
        opened[3]?.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
        yield* Effect.yieldNow;
        assert.strictEqual(opened.length, 5);

        // Quiet socket staying open past healthyOpenMs (5s) also gets an immediate reauth.
        opened[4]?.emitOpen();
        yield* Effect.yieldNow;
        yield* TestClock.adjust("5 seconds");
        opened[4]?.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
        yield* Effect.yieldNow;
        assert.strictEqual(opened.length, 6);

        // Interrupt cleans up the live read cleanly.
        yield* protocol.send(1, { _tag: "Interrupt", requestId: 1 });
        yield* Fiber.await(readFiber);
      }).pipe(Effect.provide(protocolLayer));
    }),
  );

  it.effect(
    "prevents any WebSocket from opening when a live read is interrupted during workspace setup",
    () =>
      Effect.gen(function* noOrphanWebSocket() {
        const opened: FakeSocket[] = [];
        const workspaceReady = yield* Deferred.make<void>();
        const wsLayer = boundedReauthWebSocket().pipe(
          Layer.provide(
            Layer.succeed(Socket.WebSocketConstructor, (url) => {
              const socket = makeFakeSocket(url);
              opened.push(socket);

              return socket;
            }),
          ),
        );

        const delayedProtocolAt = (url: string) =>
          url === base
            ? Domain.protocolWebSocket(url)
            : workspaceReady.pipe(
                Deferred.await,
                Effect.as(Domain.protocolWebSocket(url)),
                Layer.unwrap,
              );

        const protocolLayer = byWorkspace(base, delayedProtocolAt).pipe(
          Layer.provide(Layer.mergeAll(FetchHttpClient.layer, wsLayer)),
        );

        return yield* Effect.gen(function* run() {
          const protocol = yield* RpcClient.Protocol;
          yield* protocol
            .run(1, () => Effect.void)
            .pipe(Effect.forkChild({ startImmediately: true }));

          const readFiber = yield* protocol
            .send(1, request(1, "Outbox.watch", [["peal-workspace", "ws_a"]]))
            .pipe(Effect.forkChild({ startImmediately: true }));
          yield* Effect.yieldNow;

          yield* protocol.send(1, { _tag: "Interrupt", requestId: 1 });
          yield* Deferred.succeed(workspaceReady, undefined);
          const exit = yield* Fiber.await(readFiber);
          yield* Effect.yieldNow;

          assert.isTrue(Exit.isSuccess(exit));
          assert.strictEqual(opened.length, 0);
        }).pipe(Effect.provide(protocolLayer));
      }),
  );

  it.effect(
    "isolates rapid 4000 reauth counters per ?read= id across concurrent WebSockets on one workspace",
    () =>
      Effect.gen(function* isolatedPerRead() {
        const opened: FakeSocket[] = [];
        const wsLayer = boundedReauthWebSocket({ maxImmediateReauth: 2 }).pipe(
          Layer.provide(
            Layer.succeed(Socket.WebSocketConstructor, (url) => {
              const socket = makeFakeSocket(url);
              opened.push(socket);

              return socket;
            }),
          ),
        );

        const urlFor = (id: string) =>
          `wss://app.example/api/rpc/inbox/w/ws_a?read=${encodeURIComponent(
            JSON.stringify({ id, payload: null, tag: "Outbox.watch" }),
          )}`;

        return yield* Effect.gen(function* run() {
          const makeWs = yield* Socket.WebSocketConstructor;

          const openAndTrack = (id: string) => {
            const observedCodes: number[] = [];
            const wrapped = makeWs(urlFor(id));
            const raw = opened.at(-1);
            assert.isDefined(raw);
            wrapped.addEventListener("close", (event) => {
              if (event.code !== undefined) {
                observedCodes.push(event.code);
              }
            });

            return { observedCodes, raw, wrapped };
          };

          // Read A burns its 2 immediate 4000 closes.
          const readA1 = openAndTrack("read-a");
          readA1.raw.emitOpen();
          readA1.raw.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
          assert.deepStrictEqual(readA1.observedCodes, [REAUTHORIZE_CLOSE_CODE]);

          const readA2 = openAndTrack("read-a");
          readA2.raw.emitOpen();
          readA2.raw.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
          assert.deepStrictEqual(readA2.observedCodes, [REAUTHORIZE_CLOSE_CODE]);

          // Read B on the exact same (api, workspace) receives healthy traffic and closes with 1000.
          const readB1 = openAndTrack("read-b");
          readB1.raw.emitOpen();
          readB1.raw.emitMessage(
            JSON.stringify({ _tag: "Chunk", cursor: 1, requestId: "read-b", values: ["ok"] }),
          );
          readB1.raw.emitClose(1000, "normal");
          assert.deepStrictEqual(readB1.observedCodes, [1000]);

          const readB2 = openAndTrack("read-b");
          readB2.raw.emitOpen();
          readB2.wrapped.close(1000, "local");

          // Read B's healthy frame and clean closes must NEVER reset Read A's counter:
          // Read A's 3rd rapid 4000 must still be rewritten to 4001.
          const readA3 = openAndTrack("read-a");
          readA3.raw.emitOpen();
          readA3.raw.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
          assert.deepStrictEqual(readA3.observedCodes, [REAUTHORIZE_BACKOFF_CLOSE_CODE]);

          // Three concurrent reads on the same (api, workspace) each get their own full budget (2).
          for (const id of ["read-1", "read-2", "read-3"]) {
            const first = openAndTrack(id);
            first.raw.emitOpen();
            first.raw.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
            assert.deepStrictEqual(first.observedCodes, [REAUTHORIZE_CLOSE_CODE]);

            const second = openAndTrack(id);
            second.raw.emitOpen();
            second.raw.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
            assert.deepStrictEqual(second.observedCodes, [REAUTHORIZE_CLOSE_CODE]);
          }

          // Only the 3rd rapid 4000 for each read triggers backoff (4001).
          for (const id of ["read-1", "read-2", "read-3"]) {
            const third = openAndTrack(id);
            third.raw.emitOpen();
            third.raw.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
            assert.deepStrictEqual(third.observedCodes, [REAUTHORIZE_BACKOFF_CLOSE_CODE]);
          }
        }).pipe(Effect.provide(wsLayer));
      }),
  );

  it.effect(
    "isolates concurrent Domain.protocolWebSocket live reads on one workspace using ?read= ids",
    () =>
      Effect.gen(function* isolatedProtocolReads() {
        const opened: FakeSocket[] = [];
        const wsLayer = boundedReauthWebSocket().pipe(
          Layer.provide(
            Layer.succeed(Socket.WebSocketConstructor, (url) => {
              const socket = makeFakeSocket(url);
              opened.push(socket);

              return socket;
            }),
          ),
        );

        const protocolLayer = byWorkspace(base, Domain.protocolWebSocket).pipe(
          Layer.provide(Layer.mergeAll(FetchHttpClient.layer, wsLayer)),
        );

        const socketsFor = (requestId: number) =>
          opened.filter((socket) => {
            const raw = new URL(socket.url).searchParams.get("read");
            if (raw === null) {
              return false;
            }
            const parsed = JSON.parse(raw) as { readonly id?: string | number };

            return String(parsed.id) === String(requestId);
          });

        return yield* Effect.gen(function* run() {
          const protocol = yield* RpcClient.Protocol;
          yield* protocol
            .run(1, () => Effect.void)
            .pipe(Effect.forkChild({ startImmediately: true }));

          const readAFiber = yield* protocol
            .send(1, request(1, "Outbox.watch", [["peal-workspace", "ws_a"]]))
            .pipe(Effect.forkChild({ startImmediately: true }));
          const readBFiber = yield* protocol
            .send(1, request(2, "Details.watch", [["peal-workspace", "ws_a"]]))
            .pipe(Effect.forkChild({ startImmediately: true }));
          yield* Effect.yieldNow;

          assert.strictEqual(socketsFor(1).length, 1);
          assert.strictEqual(socketsFor(2).length, 1);

          // Burn Read A's 2 immediate 4000 reconnects.
          for (let attempt = 0; attempt < 2; attempt += 1) {
            const socketA = socketsFor(1).at(-1);
            assert.isDefined(socketA);
            socketA.emitOpen();
            yield* Effect.yieldNow;
            socketA.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
            yield* Effect.yieldNow;
          }
          assert.strictEqual(socketsFor(1).length, 3);

          // Read B receives healthy frames and then closes cleanly via Interrupt (1000).
          const socketB = socketsFor(2).at(-1);
          assert.isDefined(socketB);
          socketB.emitOpen();
          yield* Effect.yieldNow;
          socketB.emitMessage(
            JSON.stringify({ _tag: "Chunk", cursor: 1, requestId: "2", values: ["healthy"] }),
          );
          yield* Effect.yieldNow;
          yield* protocol.send(1, { _tag: "Interrupt", requestId: 2 });
          yield* Fiber.await(readBFiber);

          // Read A's 3rd rapid 4000 must still back off (200ms) instead of reconnecting immediately.
          const socketA3 = socketsFor(1).at(-1);
          assert.isDefined(socketA3);
          socketA3.emitOpen();
          yield* Effect.yieldNow;
          socketA3.emitClose(REAUTHORIZE_CLOSE_CODE, "reauthorize");
          yield* Effect.yieldNow;
          assert.strictEqual(socketsFor(1).length, 3);

          yield* TestClock.adjust("199 millis");
          assert.strictEqual(socketsFor(1).length, 3);
          yield* TestClock.adjust("1 millis");
          assert.strictEqual(socketsFor(1).length, 4);

          yield* protocol.send(1, { _tag: "Interrupt", requestId: 1 });
          yield* Fiber.await(readAFiber);
        }).pipe(Effect.provide(protocolLayer));
      }),
  );
});
