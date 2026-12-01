import * as Domain from "@alchemy.run/domain";
import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";

/**
 * A domain model's typed client over the Domain protocol, through the web
 * app's origin as the browser's pages call it (`/api/rpc/<name>`, which
 * the web app forwards to the server):
 * `clientAt(MediaApi.layerClient, baseUrl, "media")`.
 */
export const clientAt = <A, E, R>(
  layerClient: Layer.Layer<A, E, R>,
  baseUrl: string,
  name: string
) =>
  layerClient.pipe(
    Layer.provide(Domain.protocolHttp(`${baseUrl}/api/rpc/${name}`)),
    Layer.provide(FetchHttpClient.layer)
  );

/**
 * The options of a call as the member the browser is signed in as: its
 * cookie, the app's origin, and the workspace it acts in.
 */
export const memberOptions = (
  baseUrl: string,
  cookie: string,
  workspaceId: string
) => ({
  headers: { cookie, origin: baseUrl, "peal-workspace": workspaceId },
});
