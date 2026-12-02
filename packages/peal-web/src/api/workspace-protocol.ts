import { Context, Effect, Layer, Semaphore } from "effect";
import { RpcClient } from "effect/rpc";
import type { RpcMessage } from "effect/rpc";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";

type Protocol = RpcClient.Protocol["Service"];

type Write = (message: RpcMessage.FromServerEncoded) => Effect.Effect<void>;

/** The calls the Domain protocol serves as live reads, each over its own WebSocket. */
const isLiveRead = (tag: string) =>
  tag.endsWith(".watch") || tag.endsWith(".events");

/** The workspace a request names in `peal-workspace`, if any. */
const workspaceOf = (headers: readonly (readonly [string, string])[]) =>
  headers.find(([name]) => name.toLowerCase() === workspaceHeader)?.[1];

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
 * of no workspace) goes to `base`. An interrupt goes where its read went.
 */
export const byWorkspace = <R>(
  base: string,
  protocolAt: (url: string) => Layer.Layer<RpcClient.Protocol, never, R>
): Layer.Layer<RpcClient.Protocol, never, R> =>
  Layer.effect(
    RpcClient.Protocol,
    Effect.gen(function* routed() {
      const scope = yield* Effect.scope;
      const context = yield* Effect.context<R>();

      const build = (url: string) =>
        Layer.buildWithScope(protocolAt(url), scope).pipe(
          Effect.provideContext(context),
          Effect.map((built) => Context.get(built, RpcClient.Protocol))
        );

      const plain = yield* build(base);
      const lock = yield* Semaphore.make(1);
      const workspaces = new Map<string, Protocol>();
      // The clients running, and on which workspace's protocol each runs too.
      const writers = new Map<number, Write>();
      const running = new Set<string>();
      // The workspace of each live read running, for its interrupt.
      const reads = new Map<string, string>();

      /** The workspace's protocol, built once, running for `clientId`. */
      const protocolOf = (workspace: string, clientId: number) =>
        lock.withPermit(
          Effect.gen(function* started() {
            let protocol = workspaces.get(workspace);

            if (protocol === undefined) {
              protocol = yield* build(
                `${base}/w/${encodeURIComponent(workspace)}`
              );
              workspaces.set(workspace, protocol);
            }

            const key = `${clientId} ${workspace}`;

            // Runs for the client whether or not its own run has started
            // yet: what the workspace's protocol receives goes to the
            // client's writer as it is when it arrives.
            if (!running.has(key)) {
              running.add(key);
              yield* Effect.forkIn(
                protocol.run(
                  clientId,
                  (message) => writers.get(clientId)?.(message) ?? Effect.void
                ),
                scope,
                { startImmediately: true }
              );
            }

            return protocol;
          })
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
            const read = reads.get(String(message.requestId));

            return read === undefined
              ? plain.send(clientId, message, transferables)
              : protocolOf(read, clientId).pipe(
                  Effect.flatMap((protocol) =>
                    protocol.send(clientId, message, transferables)
                  )
                );
          }

          const workspace =
            message._tag === "Request" && isLiveRead(message.tag)
              ? workspaceOf(message.headers)
              : undefined;

          if (message._tag !== "Request" || workspace === undefined) {
            return plain.send(clientId, message, transferables);
          }

          const id = String(message.id);

          return Effect.suspend(() => {
            reads.set(id, workspace);

            return protocolOf(workspace, clientId);
          }).pipe(
            Effect.flatMap((protocol) =>
              protocol.send(clientId, message, transferables)
            ),
            Effect.ensuring(Effect.sync(() => reads.delete(id)))
          );
        },
        supportsAck: plain.supportsAck,
        supportsTransferables: plain.supportsTransferables,
      });
    })
  );
