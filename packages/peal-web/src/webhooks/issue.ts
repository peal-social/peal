import { Option, Schema } from "effect";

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
  withSecret: boolean,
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

  return secret === undefined ? { _tag: "Refused", code: "unknown" } : { _tag: "Secret", secret };
};
