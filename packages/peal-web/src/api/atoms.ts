import * as Domain from "@alchemy.run/domain";
import { Effect, Layer, Predicate, Schedule, Stream } from "effect";
import { FetchHttpClient } from "effect/http";
import { Atom } from "effect/reactivity";
import { Socket } from "effect/socket";

import { browserRpcPath, clientsAt } from "#api/domain.ts";
import type { DomainApiName, DomainClients } from "#api/domain.ts";
import { noticingRefusals } from "#api/noticing-refusals.ts";
import { UnknownOutcome } from "#api/unknown-outcome.ts";
import { byWorkspace } from "#api/workspace-protocol.ts";

export { UnknownOutcome } from "#api/unknown-outcome.ts";

// The domain models' clients as the browser's atoms run them. Commands and
// one-off reads go over HTTP and each live read over its own WebSocket
// (`Domain.protocolWebSocket`), on the page's own origin: the cookie is the
// session, and the server checks a command's `Origin`. A live read of a
// workspace goes to the Api's path in that workspace (`byWorkspace`), as a
// WebSocket carries no `peal-workspace` header. Every answer is read on
// its way for a refusal for want of two-step verification
// (`noticingRefusals`), which the workspace's layout acts on. Built on first use,
// so the module loads on the server too, where no atom of it runs: a page
// reads a view only once hydrated (`useHydrated`).

const browserProtocol = (name: DomainApiName) =>
  Layer.unwrap(
    Effect.sync(() =>
      noticingRefusals(
        byWorkspace(
          `${globalThis.location.origin}${browserRpcPath(name)}`,
          Domain.protocolWebSocket
        )
      )
    )
  );

/** Every client, in the browser. */
export const browserClients: Layer.Layer<DomainClients> = clientsAt(
  browserProtocol
).pipe(
  Layer.provide(
    Layer.mergeAll(
      FetchHttpClient.layer,
      Socket.layerWebSocketConstructorGlobal
    )
  )
);

/** The runtime the app's atoms run the clients in, for the tab's life. */
export const domainRuntime = Atom.runtime(browserClients).pipe(Atom.keepAlive);

/**
 * A view as an atom that stays live: its state read once over HTTP (which
 * waits for the commands this tab sent, so a page shows its own change),
 * then every change the server pushes. A live read the server refuses or
 * cannot keep open leaves the last state shown, and the next change this
 * tab makes reads it again through `keys` (`reactivityKeys` of the
 * command). The read's own failure is the atom's.
 */
export const liveView = <A, E, F>(options: {
  readonly read: Effect.Effect<A, E, DomainClients>;
  readonly follow: Stream.Stream<A, F, DomainClients>;
  readonly keys: readonly string[];
}) =>
  domainRuntime
    .atom(
      Stream.concat(
        Stream.fromEffect(options.read),
        options.follow.pipe(Stream.catchCause(() => Stream.never))
      )
    )
    .pipe(Atom.withReactivity(options.keys));

/** A command's id, made once per intent and kept for its retries. */
export const newCommandId = (): string => globalThis.crypto.randomUUID();

/**
 * Sends a command once: with `commandId` (a new one by default), tried
 * again twice with the same id when the answer is lost on the way, then
 * failed with `UnknownOutcome`, which carries the id to try again with.
 * Every other failure is the model's or the session's own.
 */
export const sendOnce = <A, E, R>(
  send: (commandId: string) => Effect.Effect<A, E, R>,
  commandId: string = newCommandId()
): Effect.Effect<A, E | UnknownOutcome, R> =>
  send(commandId).pipe(
    Effect.retry({
      schedule: Schedule.exponential("200 millis"),
      times: 2,
      // A call that failed on the way, not by the model's or the
      // session's answer.
      while: (failure) => Predicate.isTagged(failure, "RpcClientError"),
    }),
    Effect.mapError((failure) =>
      Predicate.isTagged(failure, "RpcClientError")
        ? new UnknownOutcome({ commandId })
        : failure
    )
  );
