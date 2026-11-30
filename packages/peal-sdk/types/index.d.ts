export * from "./generated/index.ts";
/** Where Peal Cloud answers. A self-hosted server passes its own `baseUrl`. */
export declare const defaultBaseUrl = "https://app.peal.social";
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
export declare const createPeal: (options: PealOptions) => import("./generated/client/types.gen.ts").Client;
