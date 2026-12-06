import { Clock, Context, Deferred, Effect, Fiber, Layer } from "effect";
import { RpcClient } from "effect/rpc";
import type { RpcMessage } from "effect/rpc";
import { Socket } from "effect/socket";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";

type Protocol = RpcClient.Protocol["Service"];

type Write = (message: RpcMessage.FromServerEncoded) => Effect.Effect<void>;

type LiveRead =
  | {
      readonly _tag: "Pending";
      readonly cancel: Deferred.Deferred<void>;
    }
  | {
      readonly _tag: "Cancelled";
      readonly cancel: Deferred.Deferred<void>;
    }
  | {
      readonly _tag: "Dispatched";
      readonly cancel: Deferred.Deferred<void>;
      readonly interrupt: () => Effect.Effect<void>;
      readonly protocol: Protocol;
    };

/** WebSocket close code `@alchemy.run/domain` uses to request immediate reauthorization. */
export const REAUTHORIZE_CLOSE_CODE = 4000;

/**
 * Non-4000 close code emitted once rapid consecutive `4000` closes exceed the
 * immediate retry budget, engaging `Domain.protocolWebSocket`'s exponential
 * backoff and bounded `RECONNECTS` cap instead of a zero-backoff reconnect loop.
 */
export const REAUTHORIZE_BACKOFF_CLOSE_CODE = 4001;

const NORMAL_CLOSE_CODE = 1000;
const DEFAULT_MAX_IMMEDIATE_REAUTH = 2;
const DEFAULT_HEALTHY_OPEN_MS = 5_000;
const MAX_TRACKED_READS = 256;

/** The calls the Domain protocol serves as live reads, each over its own WebSocket. */
const isLiveRead = (tag: string) => tag.endsWith(".watch") || tag.endsWith(".events");

/** The workspace a request names in `peal-workspace`, if any. */
const workspaceOf = (headers: readonly (readonly [string, string])[]) =>
  headers.find(([name]) => name.toLowerCase() === workspaceHeader)?.[1];

/** Stable key identifying a live read across WebSocket reconnects. */
const liveReadKeyOf = (rawUrl: string): string => {
  try {
    const parsed = new URL(rawUrl);
    const read = parsed.searchParams.get("read");
    if (read !== null) {
      const decoded: unknown = JSON.parse(read);
      if (
        typeof decoded === "object" &&
        decoded !== null &&
        "id" in decoded &&
        (typeof decoded.id === "string" || typeof decoded.id === "number")
      ) {
        return `${parsed.origin}${parsed.pathname}#${String(decoded.id)}`;
      }
    }

    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return rawUrl;
  }
};

export interface BoundedReauthOptions {
  /** Maximum consecutive rapid `4000` closes allowed to reconnect immediately (default `2`). */
  readonly maxImmediateReauth?: number;
  /** Duration (ms) an open socket without frames counts as healthy before a `4000` close (default `5000`). */
  readonly healthyOpenMs?: number;
}

/**
 * Wraps `Socket.WebSocketConstructor` so repeated rapid `4000`
 * (`REAUTHORIZE_CLOSE_CODE`) closes cannot trap `Domain.protocolWebSocket` in
 * a zero-backoff reconnect storm. After `maxImmediateReauth` consecutive rapid
 * `4000` closes on the same live read without healthy traffic (a received
 * frame or staying open for at least `healthyOpenMs`), subsequent `4000` close
 * events are surfaced as `4001` (`REAUTHORIZE_BACKOFF_CLOSE_CODE`) so
 * `Domain.protocolWebSocket` applies exponential backoff and its `RECONNECTS`
 * cap. Any received message or sufficiently long open period resets the count.
 */
export const boundedReauthWebSocket = (
  options: BoundedReauthOptions = {},
): Layer.Layer<Socket.WebSocketConstructor, never, Socket.WebSocketConstructor> =>
  Layer.effect(
    Socket.WebSocketConstructor,
    Effect.gen(function* bounded() {
      const inner = yield* Socket.WebSocketConstructor;
      const clock = yield* Clock.Clock;
      const maxImmediateReauth = options.maxImmediateReauth ?? DEFAULT_MAX_IMMEDIATE_REAUTH;
      const healthyOpenMs = options.healthyOpenMs ?? DEFAULT_HEALTHY_OPEN_MS;
      const consecutiveReauth = new Map<string, number>();

      const recordCount = (readKey: string, count: number) => {
        consecutiveReauth.delete(readKey);
        consecutiveReauth.set(readKey, count);
        if (consecutiveReauth.size > MAX_TRACKED_READS) {
          const oldest = consecutiveReauth.keys().next().value;
          if (oldest !== undefined) {
            consecutiveReauth.delete(oldest);
          }
        }
      };

      return (url, wsOptions) => {
        const ws = inner(url, wsOptions);
        if ("binaryType" in ws) {
          Reflect.set(ws, "binaryType", "arraybuffer");
        }

        const key = liveReadKeyOf(url);
        let openedAt: number | undefined =
          ws.readyState === 1 ? clock.currentTimeMillisUnsafe() : undefined;
        let receivedMessage = false;
        let closedLocally = false;
        let resolvedClose: Socket.WebSocketEvent | undefined;
        const closeWrappers = new Map<
          (event: Socket.WebSocketEvent) => void,
          (event: Socket.WebSocketEvent) => void
        >();

        ws.addEventListener(
          "open",
          () => {
            openedAt = clock.currentTimeMillisUnsafe();
          },
          { once: true },
        );
        ws.addEventListener("message", () => {
          receivedMessage = true;
          consecutiveReauth.delete(key);
        });

        const resolveClose = (event: Socket.WebSocketEvent): Socket.WebSocketEvent => {
          if (resolvedClose !== undefined) {
            return resolvedClose;
          }

          if (closedLocally) {
            consecutiveReauth.delete(key);
            resolvedClose = event;

            return resolvedClose;
          }

          if (event.code !== REAUTHORIZE_CLOSE_CODE) {
            if (event.code === NORMAL_CLOSE_CODE) {
              consecutiveReauth.delete(key);
            }
            resolvedClose = event;

            return resolvedClose;
          }

          const stayedHealthy =
            receivedMessage ||
            (openedAt !== undefined && clock.currentTimeMillisUnsafe() - openedAt >= healthyOpenMs);
          const count = stayedHealthy ? 1 : (consecutiveReauth.get(key) ?? 0) + 1;
          recordCount(key, count);

          if (count <= maxImmediateReauth) {
            resolvedClose = event;

            return resolvedClose;
          }

          resolvedClose = {
            code: REAUTHORIZE_BACKOFF_CLOSE_CODE,
            reason:
              event.reason !== undefined && event.reason.length > 0
                ? event.reason
                : "reauthorize backoff",
            type: event.type ?? "close",
          };

          return resolvedClose;
        };

        return {
          addEventListener: (type, listener, listenerOptions) => {
            if (type !== "close") {
              ws.addEventListener(type, listener, listenerOptions);

              return;
            }

            let wrapped = closeWrappers.get(listener);
            if (wrapped === undefined) {
              wrapped = (event) => {
                if (listenerOptions?.once) {
                  closeWrappers.delete(listener);
                }
                listener(resolveClose(event));
              };
              closeWrappers.set(listener, wrapped);
            }
            ws.addEventListener("close", wrapped, listenerOptions);
          },
          close: (code, reason) => {
            if (resolvedClose === undefined && (code === undefined || code === NORMAL_CLOSE_CODE)) {
              closedLocally = true;
              consecutiveReauth.delete(key);
            }
            ws.close(code, reason);
          },
          get readyState() {
            return ws.readyState;
          },
          removeEventListener: (type, listener) => {
            if (type !== "close") {
              ws.removeEventListener(type, listener);

              return;
            }

            const wrapped = closeWrappers.get(listener);
            if (wrapped !== undefined) {
              closeWrappers.delete(listener);
              ws.removeEventListener("close", wrapped);

              return;
            }

            ws.removeEventListener("close", listener);
          },
          send: (data) => {
            ws.send(data);
          },
        };
      };
    }),
  );

/**
 * An Api's protocol whose live reads name their workspace. A WebSocket
 * carries no header a client sets, so a live read sent to the Api's own
 * address (`base`) reaches the server as a person's, and every view of a
 * workspace refuses it (`MissingPermission`): the view would keep its
 * first read and never move. The server also serves each Api under
 * `<base>/w/<workspace>`, which acts in the workspace its path names
 * (peal-server's `Auth/WorkspacePath.ts`). Each live read whose call
 * names a workspace in `peal-workspace` (`inWorkspace`) goes there,
 * through a protocol of that workspace's own, built on first use for the
 * life of this one; everything else (commands, one-off reads, a live read
 * of no workspace) goes to `base`. An interrupt goes where its read went,
 * and cancels a read that is still waiting on workspace protocol setup
 * before it can start on the inner protocol.
 */
export const byWorkspace = <R>(
  base: string,
  protocolAt: (url: string) => Layer.Layer<RpcClient.Protocol, never, R>,
): Layer.Layer<RpcClient.Protocol, never, R> =>
  Layer.effect(
    RpcClient.Protocol,
    Effect.gen(function* routed() {
      const scope = yield* Effect.scope;
      const context = yield* Effect.context<R>();

      const build = (url: string) =>
        Layer.buildWithScope(protocolAt(url), scope).pipe(
          Effect.provideContext(context),
          Effect.map((built) => Context.get(built, RpcClient.Protocol)),
        );

      const plain = yield* build(base);
      const workspaces = new Map<string, Deferred.Deferred<Protocol>>();
      // The clients running, and on which workspace's protocol each runs too.
      const writers = new Map<number, Write>();
      const running = new Set<string>();
      // Lifecycle of each workspace-scoped live read, from setup through dispatch.
      const reads = new Map<string, LiveRead>();

      /** Starts (at most once) building a workspace's protocol in the router's scope. */
      const workspaceDeferredOf = (workspace: string) =>
        Effect.suspend(() => {
          const existing = workspaces.get(workspace);
          if (existing !== undefined) {
            return Effect.succeed(existing);
          }

          const deferred = Deferred.makeUnsafe<Protocol>();
          workspaces.set(workspace, deferred);

          return build(`${base}/w/${encodeURIComponent(workspace)}`).pipe(
            Deferred.into(deferred),
            Effect.forkIn(scope, { startImmediately: true }),
            Effect.as(deferred),
          );
        });

      /** Ensures `protocol.run` is forked for `(clientId, workspace)`. */
      const ensureRunning = (workspace: string, clientId: number, protocol: Protocol) =>
        Effect.uninterruptible(
          Effect.suspend(() => {
            const key = `${clientId} ${workspace}`;

            // Runs for the client whether or not its own run has started
            // yet: what the workspace's protocol receives goes to the
            // client's writer as it is when it arrives.
            if (running.has(key)) {
              return Effect.void;
            }

            running.add(key);

            return Effect.forkIn(
              protocol.run(clientId, (message) => writers.get(clientId)?.(message) ?? Effect.void),
              scope,
              { startImmediately: true },
            ).pipe(Effect.asVoid);
          }),
        );

      return RpcClient.Protocol.of({
        codecFor: plain.codecFor,
        run: (clientId, write) =>
          Effect.suspend(() => {
            writers.set(clientId, write);

            return plain.run(clientId, write);
          }).pipe(Effect.ensuring(Effect.sync(() => writers.delete(clientId)))),
        send: (clientId, message, transferables) => {
          if (message._tag === "Interrupt") {
            const id = String(message.requestId);

            return Effect.suspend(() => {
              const entry = reads.get(id);

              if (entry === undefined) {
                return plain.send(clientId, message, transferables);
              }

              if (entry._tag === "Pending") {
                reads.set(id, { _tag: "Cancelled", cancel: entry.cancel });

                return Deferred.succeed(entry.cancel, undefined).pipe(Effect.asVoid);
              }

              if (entry._tag === "Cancelled") {
                return Effect.void;
              }

              reads.delete(id);

              return entry.protocol
                .send(clientId, message, transferables)
                .pipe(Effect.ensuring(entry.interrupt()));
            });
          }

          const workspace =
            message._tag === "Request" && isLiveRead(message.tag)
              ? workspaceOf(message.headers)
              : undefined;

          if (message._tag !== "Request" || workspace === undefined) {
            return plain.send(clientId, message, transferables);
          }

          const id = String(message.id);
          const cancel = Deferred.makeUnsafe<void>();

          return Effect.gen(function* liveRead() {
            reads.set(id, { _tag: "Pending", cancel });

            const deferred = yield* workspaceDeferredOf(workspace);
            const protocol = Deferred.isDoneUnsafe(deferred)
              ? yield* Deferred.await(deferred)
              : yield* Effect.raceFirst(
                  Deferred.await(deferred),
                  Deferred.await(cancel).pipe(Effect.as(undefined)),
                );

            const beforeRun = reads.get(id);
            if (
              protocol === undefined ||
              beforeRun === undefined ||
              beforeRun.cancel !== cancel ||
              beforeRun._tag !== "Pending"
            ) {
              return;
            }

            yield* ensureRunning(workspace, clientId, protocol);

            const beforeSend = reads.get(id);
            if (
              beforeSend === undefined ||
              beforeSend.cancel !== cancel ||
              beforeSend._tag !== "Pending"
            ) {
              return;
            }

            let interrupted = false;
            const fiber = yield* protocol
              .send(clientId, message, transferables)
              .pipe(Effect.forkChild({ startImmediately: true }));

            const afterStart = reads.get(id);
            if (
              afterStart === undefined ||
              afterStart.cancel !== cancel ||
              afterStart._tag !== "Pending"
            ) {
              yield* Fiber.interrupt(fiber);

              return;
            }

            reads.set(id, {
              _tag: "Dispatched",
              cancel,
              interrupt: () => {
                interrupted = true;

                return Fiber.interrupt(fiber);
              },
              protocol,
            });

            const exit = yield* Fiber.await(fiber);
            if (!interrupted) {
              return yield* exit;
            }
          }).pipe(
            Effect.ensuring(
              Effect.sync(() => {
                if (reads.get(id)?.cancel === cancel) {
                  reads.delete(id);
                }
              }),
            ),
          );
        },
        supportsAck: plain.supportsAck,
        supportsTransferables: plain.supportsTransferables,
      });
    }),
  );
