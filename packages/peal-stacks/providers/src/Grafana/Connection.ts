import * as Grafana from "@distilled.cloud/grafana";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

/**
 * The Grafana instance a resource lives in, signed in to as one of its
 * users. Grafana here is an instance the stack runs itself, so where it
 * answers and its admin password are outputs of the same stack: they come
 * with each resource's props rather than from a profile.
 *
 * The SDK signs requests with a bearer token only, and a fresh Grafana has
 * no service account to issue one: {@link connect} signs in with the
 * user's password (HTTP Basic), which Grafana's API takes too.
 */
export interface GrafanaConnection {
  /** Where Grafana answers from the deploying machine, such as `http://localhost:30000`. */
  readonly url: string;
  /** The user signing in, `admin` for a fresh instance. */
  readonly user: string;
  readonly password: Redacted.Redacted<string>;
}

/**
 * The SDK's credentials and HTTP client for one {@link GrafanaConnection}:
 * every request it signs carries the user's password as HTTP Basic instead
 * of the bearer token the SDK writes, which is left empty.
 */
export const connect = (connection: GrafanaConnection) =>
  Layer.merge(
    Grafana.fromApiKey({ apiKey: Redacted.make(""), apiBaseUrl: connection.url }),
    Layer.effect(
      HttpClient.HttpClient,
      Effect.gen(function* () {
        const client = yield* HttpClient.HttpClient;
        return client.pipe(
          HttpClient.mapRequest(
            HttpClientRequest.setHeader(
              "authorization",
              `Basic ${Base64.encode(`${connection.user}:${Redacted.value(connection.password)}`)}`,
            ),
          ),
        );
      }),
    ),
  );
