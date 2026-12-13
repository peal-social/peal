import * as Context from "effect/Context";
import * as HttpApi from "effect/http-api/HttpApi";
import type * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Predicate from "effect/Predicate";
import { idempotencyKeyInUseDescription } from "./Errors.ts";
import { isOpenApiNode, type OpenApiNode, type OpenApiValue } from "./OpenApiShape.ts";

/**
 * How the server answers a request that changes something, sent again
 * under the same `Idempotency-Key` with the same payload, where it does not
 * give the first answer back:
 *
 * - `runsAgain`: the server checks the payload against the key and holds
 *   the key while the first request runs, but keeps no answer, because the
 *   answer holds a secret, a value that works once, or an address that
 *   expires. Sent again, the operation runs again and answers from what is
 *   there now.
 * - `unguarded`: the server keeps nothing for the key. The operation has a
 *   key of its own (a bulk import's `importKey`), or runs each time by
 *   design (a secret's rotation).
 *
 * Every other operation that changes something gives the first answer
 * back. The OpenAPI document marks each exception with
 * {@link replayExtension}, which the SDK reads to know what it must not
 * send again by itself, along with what {@link resendExtension} marks.
 */
export type ReplayRule = "runsAgain" | "unguarded";

/** An endpoint's {@link ReplayRule}, and why, for the reader of the contract. */
export interface ReplayException {
  readonly rule: ReplayRule;
  readonly reason: string;
}

/** The annotation an endpoint that does not give its first answer back carries. */
export class Replay extends Context.Service<Replay, ReplayException>()("peal-contract/Replay") {}

/** The OpenAPI operation field that names a {@link ReplayRule}. */
export const replayExtension = "x-peal-replay";

/** The annotations of an endpoint that does not give its first answer back: `.annotateMerge(notReplayed(...))`. */
export const notReplayed = (rule: ReplayRule, reason: string) =>
  Context.make(Replay, { rule, reason });

/** One endpoint's exception, by method and OpenAPI path (`/api/v1/webhooks/{webhookId}`). */
export interface ReplayEntry extends ReplayException {
  readonly method: string;
  readonly path: string;
}

/**
 * The annotation of an endpoint whose request a client must not send again
 * by itself after a failure, though the server gives the first answer back
 * to it after a success: a failure can come after work done outside Peal,
 * such as on an ad network, which running the request again would repeat.
 */
export class NotResent extends Context.Service<NotResent, { readonly reason: string }>()(
  "peal-contract/NotResent",
) {}

/** The OpenAPI operation field that marks an endpoint {@link NotResent}: `"never"`. */
export const resendExtension = "x-peal-resend";

/** The annotations of an endpoint, or a group, a client does not send again by itself: `.annotateMerge(notResent(...))`. */
export const notResent = (reason: string) => Context.make(NotResent, { reason });

/** What the ads groups carry: each of their writes reaches an ad network. */
export const adNetworkWrites = notResent(
  "the ad network may have acted on the first request, and running it again could act twice.",
);

/** The methods {@link NotResent} applies to: what DELETE does is the same when sent again. */
const resendMethods = new Set(["POST", "PUT", "PATCH"]);

const openApiPathOf = (path: string): string => path.replaceAll(/:([^/]+)/gu, "{$1}");

/** Every endpoint of `api` that does not give its first answer back. */
export const replayExceptions = <Id extends string, Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, Groups>,
): ReadonlyArray<ReplayEntry> => {
  const found: Array<ReplayEntry> = [];
  HttpApi.reflect(api, {
    onGroup: () => {},
    onEndpoint: ({ endpoint, mergedAnnotations }) => {
      const exception = Context.getOption(mergedAnnotations, Replay);
      if (exception._tag === "None") return;
      found.push({
        method: endpoint.method,
        path: openApiPathOf(endpoint.path),
        ...exception.value,
      });
    },
  });
  return found;
};

/** One endpoint a client does not send again by itself, by method and OpenAPI path. */
export interface ResendEntry {
  readonly method: string;
  readonly path: string;
  readonly reason: string;
}

/** Every POST, PUT or PATCH endpoint of `api` that a client does not send again by itself. */
export const resendExceptions = <Id extends string, Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, Groups>,
): ReadonlyArray<ResendEntry> => {
  const found: Array<ResendEntry> = [];
  HttpApi.reflect(api, {
    onGroup: () => {},
    onEndpoint: ({ endpoint, mergedAnnotations }) => {
      const exception = Context.getOption(mergedAnnotations, NotResent);
      if (exception._tag === "None" || !resendMethods.has(endpoint.method)) return;
      found.push({
        method: endpoint.method,
        path: openApiPathOf(endpoint.path),
        reason: exception.value.reason,
      });
    },
  });
  return found;
};

/** What an operation's description says of its rule, before the reason. */
const ruleSentence: Record<ReplayRule, string> = {
  runsAgain:
    "Sent again under the same `Idempotency-Key`, it runs again rather than give back its first answer.",
  unguarded: "No answer is kept for an `Idempotency-Key` here.",
};

/** The OpenAPI operation of `method` at `path`, or a thrown error naming it. */
const operationAt = (paths: OpenApiNode, method: string, path: string): OpenApiNode => {
  const pathItem = paths[path];
  const operation = isOpenApiNode(pathItem) ? pathItem[method.toLowerCase()] : undefined;
  if (!isOpenApiNode(operation)) {
    throw new Error(`No OpenAPI operation for ${method} ${path}`);
  }
  return operation;
};

/** Ends an operation's description with these sentences. */
const describe = (operation: OpenApiNode, sentences: string): void => {
  const description = operation["description"];
  const said = Predicate.isString(description) ? `${description} ` : "";
  operation["description"] = `${said}${sentences}`;
};

/**
 * Marks each exception's operation in the OpenAPI document with
 * {@link replayExtension}, and ends its description with the rule and why;
 * then marks each operation a client does not send again by itself with
 * {@link resendExtension}, and says so in its description.
 */
export const applyReplayExceptions = <
  Id extends string,
  Groups extends HttpApiGroup.Constraint,
  S extends OpenApiNode,
>(
  api: HttpApi.HttpApi<Id, Groups>,
  spec: S,
): S => {
  const paths = spec["paths"];
  if (!isOpenApiNode(paths)) return spec;
  for (const entry of replayExceptions(api)) {
    const operation = operationAt(paths, entry.method, entry.path);
    operation[replayExtension] = entry.rule;
    describe(operation, `${ruleSentence[entry.rule]} ${entry.reason}`);
  }
  for (const entry of resendExceptions(api)) {
    const operation = operationAt(paths, entry.method, entry.path);
    operation[resendExtension] = "never";
    // An operation that runs again has said why already, and its own
    // reason, not the group's, is the one that holds.
    describe(
      operation,
      operation[replayExtension] === undefined
        ? `The SDK does not send this request again by itself after a timeout or a \`5xx\`: ${entry.reason} Read what is there before you send it again.`
        : "The SDK does not send this request again by itself after a timeout or a `5xx`.",
    );
  }
  for (const operation of keyless(api, paths)) withoutKeyInUse(operation);
  return spec;
};

/**
 * The operations that hold no key while they run: the reads, and the
 * writes that keep nothing for it. The middleware's `IdempotencyKeyInUse`
 * never answers them.
 */
const keyless = <Id extends string, Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, Groups>,
  paths: OpenApiNode,
): ReadonlyArray<OpenApiNode> => {
  const found: Array<OpenApiNode> = [];
  HttpApi.reflect(api, {
    onGroup: () => {},
    onEndpoint: ({ endpoint, mergedAnnotations }) => {
      const exception = Context.getOption(mergedAnnotations, Replay);
      const unguarded = exception._tag === "Some" && exception.value.rule === "unguarded";
      if (endpoint.method !== "GET" && endpoint.method !== "HEAD" && !unguarded) return;
      found.push(operationAt(paths, endpoint.method, openApiPathOf(endpoint.path)));
    },
  });
  return found;
};

/** A reference to `IdempotencyKeyInUse`'s schema, before or after the error envelope renames it. */
const inUseReference = /^#\/components\/schemas\/IdempotencyKeyInUse(?:Encoded)?$/u;
const isInUse = (schema: OpenApiValue): boolean => {
  if (!isOpenApiNode(schema)) return false;
  const ref = schema["$ref"];
  return Predicate.isString(ref) && inUseReference.test(ref);
};

/** Takes `IdempotencyKeyInUse` out of an operation's 409, and the 409 out when nothing else is left. */
const withoutKeyInUse = (operation: OpenApiNode): void => {
  const responses = operation["responses"];
  const conflict = isOpenApiNode(responses) ? responses["409"] : undefined;
  const content = isOpenApiNode(conflict) ? conflict["content"] : undefined;
  const json = isOpenApiNode(content) ? content["application/json"] : undefined;
  if (!isOpenApiNode(responses) || !isOpenApiNode(conflict) || !isOpenApiNode(json)) return;
  const schema = json["schema"];
  if (isInUse(schema)) {
    delete responses["409"];
    return;
  }
  const members = isOpenApiNode(schema) ? schema["anyOf"] : undefined;
  if (!isOpenApiNode(schema) || !Array.isArray(members) || !members.some(isInUse)) return;
  const kept = members.filter((member) => !isInUse(member));
  json["schema"] = kept.length === 1 ? kept[0] : { ...schema, anyOf: kept };
  const description = conflict["description"];
  if (Predicate.isString(description)) {
    conflict["description"] = description
      .split(" | ")
      .filter((part) => part !== idempotencyKeyInUseDescription)
      .join(" | ");
  }
};
