// Peal's TypeScript SDK: the functions, types and Fetch client hey api
// generates from the public API's document (`src/generated/`, never edited
// by hand), and `createPeal`, which sets a client up with an API key.
import { createClient, createConfig } from "./generated/client/index.ts";

export * from "./generated/index.ts";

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
 * A client for the generated functions: pass it as `client` to each
 * (`listPosts({ client })`). Errors come back as `error`, in the API's
 * envelope (`_tag`, `code`, `message`, `requestId`), unless the call sets
 * `throwOnError`.
 */
export const createPeal = (options: PealOptions) => {
  const client = createClient(
    createConfig({
      auth: options.apiKey,
      baseUrl: options.baseUrl ?? defaultBaseUrl,
    })
  );

  if (options.workspace !== undefined) {
    client.setConfig({ headers: { "peal-workspace": options.workspace } });
  }

  if (options.fetch !== undefined) {
    client.setConfig({ fetch: options.fetch });
  }

  return client;
};
