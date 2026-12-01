import { Option, Schema } from "effect";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";

// Creating an endpoint, rotating its secret and changing its headers go
// through the server's routes (`/api/webhooks/endpoints`), not the
// webhooks model's Api: the server draws the secret and seals the header
// values, has the model decide, and answers the secret this once. A lost
// answer is not sent again: the secret it carried is gone, and the
// endpoint, if made, shows in the list, where rotating gives a new one.

/** A header a new endpoint's deliveries carry, with its value. */
export interface NewHeader {
  readonly name: string;
  readonly value: string;
}

/** What a new endpoint is given. */
export interface NewEndpoint {
  readonly url: string;
  readonly description: string;
  readonly eventTypes: readonly [string, ...string[]];
  readonly socialAccountIds?: readonly string[];
  readonly enabled: boolean;
  readonly headers?: readonly NewHeader[];
}

/**
 * A change that holds headers: the whole list, a value left null keeping
 * the endpoint's own for the same host.
 */
export interface HeadersChange {
  readonly url?: string;
  readonly description?: string;
  readonly eventTypes?: readonly [string, ...string[]];
  readonly socialAccountIds?: readonly string[];
  readonly headers: readonly {
    readonly name: string;
    readonly value: string | null;
  }[];
}

/**
 * A refusal the routes answered: its tag as `code` (the model's
 * rejection's, or the API's own: `Unauthenticated`, `Forbidden`,
 * `WorkspaceNotFound`, `InvalidRequest`), with the
 * fields its rejection carries (`InvalidUrl`'s `problem`,
 * `UrlNotDeliverable`'s `reason`, `TooManyEndpoints`' `allowed`,
 * `TooManySends`' `retryAfterSeconds`).
 */
export interface RouteRefusal {
  readonly code: string;
  readonly allowed?: number;
  readonly problem?: string;
  readonly reason?: string;
  readonly retryAfterSeconds?: number;
}

/** How a call to the routes ended: a secret shown once, done, or refused. */
export type Issued =
  | { readonly _tag: "Secret"; readonly secret: string }
  | { readonly _tag: "Done" }
  | ({ readonly _tag: "Refused" } & RouteRefusal);

/**
 * What the routes answer: a secret shown once, or a refusal in the API's
 * envelope, its tag and fields beside its `code`, `message` and
 * `requestId` (`{ "_tag": "InvalidUrl", "code": "invalid_url", "problem":
 * "notHttps", … }`).
 */
const Answer = Schema.Struct({
  _tag: Schema.optionalKey(Schema.String),
  allowed: Schema.optionalKey(Schema.Number),
  problem: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(Schema.String),
  retryAfterSeconds: Schema.optionalKey(Schema.Number),
  secret: Schema.optionalKey(Schema.String),
});

/** The routes' answer, read from its body. */
export const decodeAnswer = Schema.decodeUnknownOption(Answer);

/** What an answer of the routes says. */
export const issuedOf = (
  ok: boolean,
  answer: Option.Option<typeof Answer.Type>,
  withSecret: boolean
): Issued => {
  const read = Option.getOrUndefined(answer);
  const secret = read?.secret;

  if (!ok) {
    const { secret: _secret, _tag: tag, ...fields } = read ?? {};

    return { ...fields, _tag: "Refused", code: tag ?? "unknown" };
  }

  if (!withSecret) {
    return { _tag: "Done" };
  }

  return secret === undefined
    ? { _tag: "Refused", code: "unknown" }
    : { _tag: "Secret", secret };
};

const call = async (
  workspaceId: string,
  path: string,
  method: "PATCH" | "POST",
  body: HeadersChange | NewEndpoint | Readonly<Record<string, never>>,
  withSecret: boolean
): Promise<Issued> => {
  try {
    const response = await fetch(path, {
      body: JSON.stringify(body),
      credentials: "same-origin",
      headers: {
        "content-type": "application/json",
        [workspaceHeader]: workspaceId,
      },
      method,
    });

    const answer = decodeAnswer(await response.json().catch(() => null));

    return issuedOf(response.ok, answer, withSecret);
  } catch {
    return { _tag: "Refused", code: "unknown" };
  }
};

const endpointPath = (endpointId: string) =>
  `/api/webhooks/endpoints/${encodeURIComponent(endpointId)}`;

/** Creates an endpoint, answering its signing secret once. */
export const createEndpoint = async (
  workspaceId: string,
  endpoint: NewEndpoint
): Promise<Issued> =>
  await call(workspaceId, "/api/webhooks/endpoints", "POST", endpoint, true);

/** Gives an endpoint a new secret; the previous one signs a day more. */
export const rotateSecret = async (
  workspaceId: string,
  endpointId: string
): Promise<Issued> =>
  await call(
    workspaceId,
    `${endpointPath(endpointId)}/rotate`,
    "POST",
    {},
    true
  );

/** Changes an endpoint and its headers, their values sealed by the server. */
export const changeWithHeaders = async (
  workspaceId: string,
  endpointId: string,
  change: HeadersChange
): Promise<Issued> =>
  await call(workspaceId, endpointPath(endpointId), "PATCH", change, false);
