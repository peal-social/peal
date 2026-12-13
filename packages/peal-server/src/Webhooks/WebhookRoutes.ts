import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  Forbidden,
  InvalidRequest,
  Unauthenticated,
  WorkspaceHeaderRequired,
  WorkspaceNotFound,
} from "peal-contract/Errors";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import {
  EndpointTaken,
  TooManyEndpoints,
} from "peal-domain-webhooks/Endpoint/CreateEndpoint.command";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { EndpointNotFound } from "peal-domain-webhooks/Endpoint/EndpointNotFound.rejection";
import { HeadersRefused } from "peal-domain-webhooks/Endpoint/HeadersRefused.rejection";
import { InvalidUrl } from "peal-domain-webhooks/Endpoint/InvalidUrl.rejection";
import { HeaderValuesRequired } from "peal-domain-webhooks/Endpoint/UpdateEndpoint.command";
import { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import { UrlNotDeliverable } from "peal-domain-webhooks/Reachable.middleware";
import { TooManySends } from "peal-domain-webhooks/SendBudget.middleware";
import { answer, atSurface, issuesOf, workspaceOf } from "../Public/Domain.ts";
import { createEndpoint, rotateSecret, updateEndpoint } from "./Issue.ts";

/**
 * The routes that draw and seal an endpoint's secrets and header values,
 * which no Domain command carries (the webhooks' `CreateEndpoint`,
 * `RotateSecret` and a header-changing `UpdateEndpoint` take handles the
 * vault issues): a member's session or key, the workspace in
 * `peal-workspace`, as the Domain Apis read them. Every other command and
 * read of the webhooks model is its Domain protocol (`/rpc/webhooks`).
 *
 * - `POST /api/webhooks/endpoints`: creates one, answering it with its
 *   signing secret, shown this once (201);
 * - `POST /api/webhooks/endpoints/:endpointId/rotate`: a new secret, the
 *   previous one still signing for a day;
 * - `PATCH /api/webhooks/endpoints/:endpointId`: changes it, its header
 *   values sealed for its address's origin.
 *
 * Their refusals are the public API's: a rejection of the model answers
 * the status it declares (`httpApiStatus`), with its tag, its own fields
 * and its description as `message`; the session's and a missing
 * permission are the contract's `Unauthenticated`, `Forbidden` and
 * `WorkspaceNotFound`, a body that does not read `InvalidRequest`. The
 * answers layer (`AnswersLive`) puts each in the envelope (`code`,
 * `requestId`). The workspace is `Peal-Workspace`'s, else the key's own.
 */

const Header = Schema.Struct({ name: Schema.String, value: Schema.String });
const EventTypes = Schema.NonEmptyArray(SubscribableType);

const Creation = Schema.Struct({
  url: Schema.String,
  description: Schema.optionalKey(Schema.String),
  eventTypes: EventTypes,
  socialAccountIds: SocialAccountId.pipe(Schema.Array, Schema.optionalKey),
  enabled: Schema.optionalKey(Schema.Boolean),
  headers: Header.pipe(Schema.Array, Schema.optionalKey),
});

const Change = Schema.Struct({
  url: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  eventTypes: Schema.optionalKey(EventTypes),
  socialAccountIds: SocialAccountId.pipe(Schema.Array, Schema.optionalKey),
  enabled: Schema.optionalKey(Schema.Boolean),
  /** The whole list; a value left null keeps the endpoint's own for the same origin. */
  headers: Schema.Struct({ name: Schema.String, value: Schema.NullOr(Schema.String) }).pipe(
    Schema.Array,
    Schema.optionalKey,
  ),
});

/** The model's rejections these routes answer, each with its declared status and description. */
const rejections = [
  InvalidUrl,
  UrlNotDeliverable,
  TooManyEndpoints,
  TooManySends,
  HeadersRefused,
  HeaderValuesRequired,
  EndpointNotFound,
  EndpointTaken,
] as const;
const RejectionUnion = Schema.Union(rejections);
const encodeRejection = Schema.encodeUnknownOption(RejectionUnion);

export interface WebhookRefusal {
  readonly status: number;
  readonly body: { readonly message: string } & (typeof RejectionUnion)["Encoded"];
}

/** What a schema declares of itself: its status and its description. */
const Declared = Schema.Struct({ httpApiStatus: Schema.Int, description: Schema.String });
const declaredOf = (schema: Schema.Top) =>
  Schema.decodeUnknownOption(Declared)(schema.ast.annotations ?? {});

/**
 * The answer to a rejection of the model: its declared status, and its
 * tag, its own fields and its description as `message`. None for anything
 * else.
 */
export const refusalOf = (cause: unknown): Option.Option<WebhookRefusal> =>
  Option.flatMap(encodeRejection(cause), (encoded) => {
    const schema = rejections.find((rejection) => rejection.tag === encoded._tag);
    return schema === undefined
      ? Option.none()
      : Option.map(declaredOf(schema), ({ httpApiStatus, description }) => ({
          status: httpApiStatus,
          body: { message: description, ...encoded },
        }));
  });

/** The contract's errors a route answers itself: the session's, a permission's, a body's. */
const ContractError = Schema.Union([
  Unauthenticated,
  Forbidden,
  WorkspaceHeaderRequired,
  WorkspaceNotFound,
  InvalidRequest,
]);
const encodeContractError = Schema.encodeUnknownOption(ContractError);
const contractSchemas = [
  Unauthenticated,
  Forbidden,
  WorkspaceHeaderRequired,
  WorkspaceNotFound,
  InvalidRequest,
] as const;

const contractAnswer = (
  error: Unauthenticated | Forbidden | WorkspaceHeaderRequired | WorkspaceNotFound | InvalidRequest,
) =>
  Effect.gen(function* () {
    const body = encodeContractError(error);
    const schema = contractSchemas.find((each) => Schema.is(each)(error));
    const status =
      schema === undefined
        ? Option.none()
        : Option.map(declaredOf(schema), (declared) => declared.httpApiStatus);
    if (Option.isNone(body) || Option.isNone(status)) return yield* Effect.die(error);
    return yield* HttpServerResponse.json(body.value, { status: status.value });
  });

/**
 * Any failure as the API answers it: a rejection of the model, else what
 * the public API makes of it (`answer`: the session's refusals and a
 * missing permission); anything else (a client's failure) is a defect.
 */
const refusal = <E>(error: E) =>
  Option.match(refusalOf(error), {
    onSome: ({ status, body }) => HttpServerResponse.json(body, { status }),
    onNone: () =>
      Schema.is(InvalidRequest)(error) ||
      Schema.is(Unauthenticated)(error) ||
      Schema.is(Forbidden)(error) ||
      Schema.is(WorkspaceHeaderRequired)(error) ||
      Schema.is(WorkspaceNotFound)(error)
        ? contractAnswer(error)
        : Effect.fail(error).pipe(answer({}), Effect.catch(contractAnswer)),
  });

/** A body that is no JSON, or not what the route takes: `InvalidRequest`, each problem with its place. */
const invalidBody = (cause: unknown) => {
  const issues = Schema.isSchemaError(cause)
    ? issuesOf(cause, ["body"])
    : [{ message: "The body is not JSON.", path: ["body"] }];
  const first = issues[0];
  return InvalidRequest.make({
    issues,
    ...(first === undefined ? {} : { field: first.path.join(".") }),
  });
};

/** The member's request: its headers as the Domain Apis read them, its workspace and its body. */
const requestOf = <A, I>(schema: Schema.Codec<A, I>) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const workspaceId = yield* workspaceOf(request.headers, request.headers["peal-workspace"]);
    const body = yield* request.json.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(schema)),
      Effect.mapError(invalidBody),
    );

    return { headers: atSurface("api", request.headers), workspaceId, body };
  });

/** The endpoint the path names; one the workspace lacks is the model's `EndpointNotFound`. */
const endpointOf = (params: Readonly<Record<string, string | undefined>>) =>
  Schema.decodeUnknownEffect(EndpointId)(params["endpointId"]).pipe(
    Effect.mapError((error) => {
      const issues = issuesOf(error, ["path", "endpointId"]);
      return InvalidRequest.make({ issues, field: "path.endpointId" });
    }),
  );

export const WebhookRoutes = Layer.mergeAll(
  HttpRouter.add(
    "POST",
    "/api/webhooks/endpoints",
    Effect.gen(function* () {
      const { headers, workspaceId, body } = yield* requestOf(Creation);
      const created = yield* createEndpoint(
        {
          workspaceId,
          url: body.url,
          description: body.description ?? "",
          eventTypes: body.eventTypes,
          socialAccountIds: body.socialAccountIds ?? [],
          enabled: body.enabled ?? true,
          headers: (body.headers ?? []).map(({ name, value }) => ({
            name,
            value: Redacted.make(value),
          })),
        },
        headers,
      );
      return yield* HttpServerResponse.json(
        { endpoint: created.endpoint, secret: Redacted.value(created.secret) },
        { status: 201, headers: { "cache-control": "no-store" } },
      );
    }).pipe(Effect.catch(refusal)),
  ),
  HttpRouter.add(
    "POST",
    "/api/webhooks/endpoints/:endpointId/rotate",
    Effect.gen(function* () {
      const { headers, workspaceId } = yield* requestOf(Schema.Unknown);
      const params = yield* HttpRouter.params;
      const endpointId = yield* endpointOf(params);
      const rotated = yield* rotateSecret({ workspaceId, endpointId }, headers);
      return yield* HttpServerResponse.json(
        { endpoint: rotated.endpoint, secret: Redacted.value(rotated.secret) },
        { headers: { "cache-control": "no-store" } },
      );
    }).pipe(Effect.catch(refusal)),
  ),
  HttpRouter.add(
    "PATCH",
    "/api/webhooks/endpoints/:endpointId",
    Effect.gen(function* () {
      const { headers, workspaceId, body } = yield* requestOf(Change);
      const params = yield* HttpRouter.params;
      const endpointId = yield* endpointOf(params);
      const { headers: given, ...rest } = body;
      const updated = yield* updateEndpoint(
        {
          workspaceId,
          endpointId,
          ...rest,
          ...(given === undefined
            ? {}
            : {
                headers: given.map(({ name, value }) => ({
                  name,
                  value: value === null ? null : Redacted.make(value),
                })),
              }),
        },
        headers,
      );
      return yield* HttpServerResponse.json({ endpoint: updated.endpoint });
    }).pipe(Effect.catch(refusal)),
  ),
);
