import * as Alchemy from "alchemy";
import { provideProcessTelemetry } from "alchemy/Telemetry";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as Layer from "effect/Layer";
import * as Tracer from "effect/Tracer";

/** The `service.name` every process of the server exports under, unless `OTEL_SERVICE_NAME` says otherwise. */
export const serviceName = "peal-server";

/** What Peal's processes reach the OpenTelemetry collector by, on their network. */
export const collectorAlias = "otel-collector";

/** The collector's OTLP/HTTP address (`/v1/traces`, `/v1/metrics` and `/v1/logs` under it). */
export const collectorUrl = `http://${collectorAlias}:4318`;

/**
 * Traces, metrics and logs over OTLP, to the collector
 * `OTEL_EXPORTER_OTLP_ENDPOINT` names, and nothing when it is unset.
 *
 * It is Alchemy's own process telemetry (`provideProcessTelemetry`): it
 * reads the destinations `Alchemy.Telemetry.layerOtlp` bound at deploy, and
 * the standard `OTEL_EXPORTER_OTLP_*` variables. Built once, it batches on
 * its intervals and flushes when the Layer's scope closes. A
 * `Docker.Service` installs it itself; this Layer gives it to the processes
 * Alchemy's runtime does not: the local entry (`src/Dev.ts`) and the
 * cluster's runners (`RunnerTelemetry`).
 */
export const ProcessTelemetry: Layer.Layer<never> = Layer.effectContext(
  provideProcessTelemetry()(Effect.context<never>()),
).pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(ConfigProvider.layerAdd(ConfigProvider.fromEnv({ env: { OTEL_SERVICE_NAME: serviceName } }))),
);

/**
 * Export to the stack's collector, as `name`: bound at deploy onto the
 * runtime whose Construction phase builds it. The Api service's bootstrap
 * runs the exporters itself.
 */
export const ExportToCollector = (name: string): Layer.Layer<never> =>
  Alchemy.Telemetry.layerOtlp({ url: collectorUrl, serviceName: name });

/**
 * The runners' telemetry, in two halves, since a runner's bootstrap
 * installs no exporter.
 *
 * - `RunnerTelemetry`, provided to the pool: at deploy, it binds the
 *   collector onto the entity the pool hosts, so every runner starts with
 *   it in its environment (`ALCHEMY_OTEL_EXPORTERS`).
 * - `RunnerExporters`, provided to what a runner loads from `main`: on a
 *   runner, the process exporters, built once, under everything the runner
 *   builds from that module, the models' Layers and the object host
 *   included. Provided to the pool alone they reach the pool's services but
 *   not the models' spans (`Domain.decide` and the rest), which never left.
 */
export const RunnerTelemetry = (name: string): Layer.Layer<never> => ExportToCollector(name);

/**
 * Makes the process's tracer of last resort export: every span started
 * where no tracer was provided goes to `tracer` instead of staying in
 * memory.
 *
 * A runner serves the gateway the Api calls through from its bootstrap's
 * root, where no tracer is provided (`@alchemy.run/effect-cluster`'s
 * runner never calls `provideProcessTelemetry`, as Alchemy's other
 * runtimes do). The gateway's HTTP and RPC server spans were then native,
 * never exported, and every command arriving through it started a subtree
 * whose parent Tempo never saw. Effect starts a span on the tracer in its
 * fiber's context or, failing one, on `Tracer.nativeTracer`; this sends
 * that one's spans to the exporting tracer. The fix belongs in the
 * runner's bootstrap; until it is there, this is called on runners only,
 * once their exporters are built.
 */
const exportOrphanSpans = Layer.effectDiscard(
  Effect.gen(function* () {
    const tracer = yield* Tracer.Tracer;
    if (tracer === Tracer.nativeTracer) return;
    Tracer.nativeTracer.span = (options) => tracer.span(options);
  }),
);

/** See `RunnerTelemetry`: the exporters themselves, on a runner only, the gateway's spans included. */
export const RunnerExporters: Layer.Layer<never> = globalThis.__ALCHEMY_RUNTIME__
  ? Layer.provideMerge(exportOrphanSpans, ProcessTelemetry)
  : Layer.empty;

/**
 * Whether the HTTP tracer leaves a request out. A short link's redirect
 * (`/l/{code}`, and `/api/l/{code}` where the edge sends it) is a visitor's: its server span would record their
 * browser and address (`user_agent.original`, `client.address`), which the
 * short links never keep. Its visit is counted by the model, in its
 * `RecordClick` spans and metrics, which hold nothing of the visitor.
 * The health and readiness probes (`Health.ts`), asked every few seconds
 * by the swarm and every minute by the uptime monitor, are left out too:
 * they would drown the requests that matter.
 */
export const isUntraced = (url: string): boolean => {
  const path = url.split("?")[0] ?? "";
  return (
    path.startsWith("/l/") ||
    path.startsWith("/api/l/") ||
    path === "/api/health" ||
    path === "/api/ready" ||
    // The path holds a capability: the digest's unsubscribe token.
    path.startsWith("/api/notifications/weekly-digest/unsubscribe/")
  );
};

/** The tracer's exception, for whatever serves the routes. */
export const UntracedRedirect = Layer.succeed(HttpMiddleware.TracerDisabledWhen)((request) => isUntraced(request.url));
