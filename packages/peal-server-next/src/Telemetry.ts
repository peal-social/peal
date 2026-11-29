import { provideProcessTelemetry } from "alchemy/Telemetry";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as Layer from "effect/Layer";

/** The `service.name` every process of the server exports under, unless `OTEL_SERVICE_NAME` says otherwise. */
export const serviceName = "peal-server-next";

/**
 * Traces, metrics and logs over OTLP, to the collector
 * `OTEL_EXPORTER_OTLP_ENDPOINT` names (`/v1/traces`, `/v1/metrics` and
 * `/v1/logs` under it), and nothing when it is unset, as peal-server does.
 *
 * It is Alchemy's own process telemetry (`provideProcessTelemetry`), the
 * exporter `Docker.Service`'s bootstrap installs in the Api container: one
 * reader for every process, so each reads the same variables, and the
 * destinations a deploy binds with `Alchemy.Telemetry.layerOtlp` too. Built
 * once, it batches on its intervals and flushes when the Layer's scope
 * closes. This Layer gives it to the processes Alchemy's runtime does not:
 * the local entry, and the pool's runners, whose bootstrap runs the program
 * without it. The Api container has it already and must not get it twice.
 */
export const ProcessTelemetry: Layer.Layer<never> = Layer.effectContext(
  provideProcessTelemetry()(Effect.context<never>()),
).pipe(
  Layer.provide(FetchHttpClient.layer),
  Layer.provide(ConfigProvider.layerAdd(ConfigProvider.fromEnv({ env: { OTEL_SERVICE_NAME: serviceName } }))),
);

/**
 * Whether the HTTP tracer leaves a request out. A short link's redirect
 * (`/l/{code}`) is a visitor's: its server span would record their
 * browser and address (`user_agent.original`, `client.address`), which the
 * short links never keep. Its visit is counted by the model, in its
 * `RecordClick` spans and metrics, which hold nothing of the visitor.
 */
export const isUntraced = (url: string): boolean => url.startsWith("/l/");

/** The tracer's exception, for whatever serves the routes. */
export const UntracedRedirect = Layer.succeed(HttpMiddleware.TracerDisabledWhen)((request) => isUntraced(request.url));
