import type { IHttpRequestMethods } from "n8n-workflow";

// The routes of Peal's public API the nodes call from code, outside the
// declarative routing of their operations. test/nodes.test.ts checks each one,
// and each operation's, against the contract's OpenAPI document.

export interface Call {
  readonly method: IHttpRequestMethods;
  /** The route under `/api/v1`, with its parameters in braces. */
  readonly route: string;
}

export const calls = {
  completeMedia: { method: "POST", route: "/media/{mediaId}/complete" },
  createEndpoint: { method: "POST", route: "/webhooks" },
  createMedia: { method: "POST", route: "/media" },
  deleteEndpoint: { method: "DELETE", route: "/webhooks/{webhookId}" },
  getEndpoint: { method: "GET", route: "/webhooks/{webhookId}" },
  listEndpoints: { method: "GET", route: "/webhooks" },
  listEventTypes: { method: "GET", route: "/webhooks/event-types" },
  listQueues: { method: "GET", route: "/queues" },
  listSocialAccounts: { method: "GET", route: "/social-accounts" },
} as const satisfies Readonly<Record<string, Call>>;

/** A route with its parameters filled in, each encoded. */
export const pathOf = (
  call: Call,
  parameters: Readonly<Record<string, string>> = {}
): string =>
  call.route.replaceAll(/\{(?<name>\w+)\}/gu, (_whole, name: string) =>
    encodeURIComponent(parameters[name] ?? "")
  );
