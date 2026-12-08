// `createPeal`: the generated `Peal` class, set up with an API key, a base
// URL, the workspace to act in and the fetch to send requests with.
import { createClient, createConfig } from "./generated/client/index.ts";
import { Peal } from "./generated/sdk.gen.ts";
import { addIdempotencyKey } from "./idempotency.ts";

/** Where Peal Cloud answers. A self-hosted server passes its own `baseUrl`. */
export const defaultBaseUrl = "https://app.peal.social";

export interface PealOptions {
  /** An API key, or an OAuth access token, sent as `Authorization: Bearer <apiKey>`. */
  readonly apiKey: string;
  readonly baseUrl?: string;
  /** The workspace to act in, for a credential that is not bound to one (`Peal-Workspace`). */
  readonly workspace?: string;
  /** The fetch to send requests with: the global one by default. */
  readonly fetch?: typeof globalThis.fetch;
}

/**
 * A client with one method per operation, grouped as in the API: the
 * operation `posts.create` is `peal.posts.create({ body })`. Errors come
 * back as `error`, in the API's envelope (`_tag`, `code`, `message`,
 * `requestId`), unless the call sets `throwOnError`.
 *
 * A POST, PUT, PATCH or DELETE sent without an `idempotency-key` gets a
 * random one (a bulk import excepted, whose `importKey` is its key). Pass
 * your own to retry a call safely, or read the one sent back from the
 * result's `request`. The client never retries on its own.
 */
export const createPeal = (options: PealOptions): Peal => {
  const client = createClient(
    createConfig({
      auth: options.apiKey,
      baseUrl: options.baseUrl ?? defaultBaseUrl,
    })
  );

  // `setConfig` merges headers, so the default `Content-Type` stays.
  if (options.workspace !== undefined) {
    client.setConfig({ headers: { "peal-workspace": options.workspace } });
  }

  if (options.fetch !== undefined) {
    client.setConfig({ fetch: options.fetch });
  }

  client.interceptors.request.use(addIdempotencyKey);

  return new Peal({ client });
};
