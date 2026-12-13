import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Dns from "effect/net/Dns";
import * as NetAddress from "effect/net/NetAddress";
import * as Schema from "effect/Schema";
import { type FakeStateStore, memoryFakeState } from "../SharedFakeState.ts";
import { guardSettings, outboundGuard } from "./OutboundGuard.ts";
import { PublicHttpOver } from "./PublicHttp.ts";
import { SystemDns } from "./SystemDns.ts";
import { NodeTransport, Transport } from "./Transport.ts";

/** The one made-up host whose requests stay in this process: `https://receiver.fake.invalid/<anything>`. */
export const fakeReceiverHost = "receiver.fake.invalid";

/** One request a fake receiver took, as it was sent. */
export const Received = Schema.Struct({
  method: Schema.String,
  path: Schema.String,
  headers: Schema.Record(Schema.String, Schema.String),
  body: Schema.String,
});
export type Received = typeof Received.Type;

/** What the fake receivers took, in order. */
export const ReceivedList = Schema.Array(Received);
export type ReceivedList = typeof ReceivedList.Type;

/**
 * The receivers of the local entry and the tests: what Peal sent to
 * {@link fakeReceiverHost}, in order. Every request there is answered 200
 * and kept here; every other host goes out as on the server.
 */
export class FakeReceivers extends Context.Service<
  FakeReceivers,
  { readonly received: Effect.Effect<ReadonlyArray<Received>> }
>()("Peal/Outbound/FakeReceivers") {}

/**
 * The guarded client of the local entry: the server's guard (with
 * {@link fakeReceiverHost} allowed and resolved to the loopback, which is
 * never reached), and a transport that keeps what is sent there in
 * {@link FakeReceivers} instead of connecting. Everything else is checked
 * and sent as `PublicHttpLive` does. Never on a server that reaches
 * people's accounts: the outside in memory only.
 */
export const publicHttpWithFakeReceivers = <E, R>(
  makeStore: Effect.Effect<FakeStateStore<ReceivedList>, E, R>,
) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const settings = yield* guardSettings;
      const store = yield* makeStore;
      const system = yield* Dns.Dns;
      const dns = Dns.make({
        lookup: (host, family) =>
          host === fakeReceiverHost
            ? Effect.succeed([NetAddress.ipv4Loopback])
            : system.lookup(host, { family }),
      });
      const real = yield* Transport;

      const transport = Transport.of({
        exchange: (exchange) =>
          exchange.destination.url.hostname === fakeReceiverHost
            ? store
                .update((received) => [
                  undefined,
                  [
                    ...received,
                    {
                      method: exchange.method,
                      path: `${exchange.destination.url.pathname}${exchange.destination.url.search}`,
                      headers: { ...exchange.headers },
                      body: exchange.body === null ? "" : new TextDecoder().decode(exchange.body),
                    },
                  ],
                ])
                .pipe(
                  Effect.as({
                    status: 200,
                    headers: {},
                    body: new Uint8Array(),
                    overflowed: false,
                  }),
                )
            : real.exchange(exchange),
      });
      const guard = outboundGuard({
        ...settings,
        allowedHosts: new Set([...settings.allowedHosts, fakeReceiverHost]),
      });
      return PublicHttpOver.pipe(
        Layer.provideMerge(guard),
        Layer.provide(
          Layer.mergeAll(Layer.succeed(Dns.Dns, dns), Layer.succeed(Transport, transport)),
        ),
        Layer.merge(
          Layer.succeed(
            FakeReceivers,
            FakeReceivers.of({ received: store.update((received) => [received, received]) }),
          ),
        ),
      );
    }),
  ).pipe(Layer.provide(Layer.merge(SystemDns, NodeTransport)), Layer.orDie);

/** The fake receivers in this process's memory: the outside in memory. */
export const PublicHttpWithFakeReceivers = publicHttpWithFakeReceivers(
  Effect.sync(() => memoryFakeState<ReceivedList>([])),
);

/** No fake receiver: what a server that reaches people's accounts has (nothing is ever kept). */
export const NoFakeReceivers = Layer.succeed(
  FakeReceivers,
  FakeReceivers.of({ received: Effect.succeed([]) }),
);
