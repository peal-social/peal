import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import { EndpointTaken, TooManyEndpoints } from "peal-domain-webhooks/Endpoint/CreateEndpoint.command";
import { EndpointNotFound } from "peal-domain-webhooks/Endpoint/EndpointNotFound.rejection";
import { HeadersRefused } from "peal-domain-webhooks/Endpoint/HeadersRefused.rejection";
import { InvalidUrl } from "peal-domain-webhooks/Endpoint/InvalidUrl.rejection";
import { HeaderValuesRequired } from "peal-domain-webhooks/Endpoint/UpdateEndpoint.command";
import { UrlNotDeliverable } from "peal-domain-webhooks/Reachable.middleware";
import { TooManySends } from "peal-domain-webhooks/SendBudget.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { atSurface } from "../Public/Domain.ts";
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
 * A refusal of the model answers 4xx with its tag as `code` and the
 * rejection's own fields beside it (`refusalBodyOf`); a body that does not
 * read, 400.
 */

const Header = Schema.Struct({ name: Schema.String, value: Schema.String });
const EventTypes = Schema.NonEmptyArray(SubscribableType);

const Creation = Schema.Struct({
  url: Schema.String,
  description: Schema.optionalKey(Schema.String),
  eventTypes: EventTypes,
  socialAccountIds: Schema.optionalKey(Schema.Array(SocialAccountId)),
  enabled: Schema.optionalKey(Schema.Boolean),
  headers: Schema.optionalKey(Schema.Array(Header)),
});

const Change = Schema.Struct({
  url: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  eventTypes: Schema.optionalKey(EventTypes),
  socialAccountIds: Schema.optionalKey(Schema.Array(SocialAccountId)),
  enabled: Schema.optionalKey(Schema.Boolean),
  /** The whole list; a value left null keeps the endpoint's own for the same origin. */
  headers: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.NullOr(Schema.String) }))),
});

const decodeWorkspace = Schema.decodeUnknownOption(WorkspaceId);

/** What the routes' callers may be refused with, each with its own fields. */
const Refusals = Schema.Union([
  InvalidUrl,
  UrlNotDeliverable,
  TooManyEndpoints,
  TooManySends,
  HeadersRefused,
  HeaderValuesRequired,
  EndpointNotFound,
  EndpointTaken,
  MissingPermission,
]);
const encodeRefusal = Schema.encodeUnknownOption(Refusals);
/** Any other refusal the Domain protocol answers (a session's, say): its tag only. */
const Tagged = Schema.Struct({ _tag: Schema.String });
const decodeTagged = Schema.decodeUnknownOption(Tagged);

/**
 * The body a refusal answers: its tag as `code`, beside the rejection's
 * own fields (`InvalidUrl`'s `problem`, `UrlNotDeliverable`'s `reason`,
 * `TooManyEndpoints`' `allowed`, `TooManySends`' `retryAfterSeconds`). None
 * for what is no refusal (a client's failure, a defect).
 */
export const refusalBodyOf = (error: unknown): Option.Option<{ readonly code: string; readonly [field: string]: unknown }> => {
  const known = encodeRefusal(error);
  if (Option.isSome(known)) {
    const { _tag, ...fields } = known.value;
    return Option.some({ code: _tag, ...fields });
  }
  return decodeTagged(error).pipe(
    Option.filter(({ _tag }) => _tag !== "RpcClientError"),
    Option.map(({ _tag }) => ({ code: _tag })),
  );
};

/** Refusals the model names: 404 for what is not found, 403 for a permission, 409 for a state, 400 otherwise. */
const statusOf = (tag: string): number => {
  if (tag.endsWith("NotFound")) return 404;
  if (tag === "MissingPermission" || tag === "Unauthorized" || tag === "Forbidden" || tag.endsWith("Required")) return 403;
  if (tag === "TooManySends" || tag === "TooManyEndpoints") return 429;
  return tag.startsWith("Endpoint") ? 409 : 400;
};

const refusal = (error: unknown) =>
  Effect.gen(function* () {
    const body = refusalBodyOf(error);
    if (Option.isNone(body)) return yield* Effect.die(error);
    return yield* HttpServerResponse.json(body.value, { status: statusOf(body.value.code) });
  });

const badRequest = HttpServerResponse.json({ code: "InvalidRequest" }, { status: 400 });

/** The member's request: its headers as the Domain Apis read them, its workspace and its body. */
const requestOf = <A, I>(schema: Schema.Codec<A, I>) =>
  Effect.gen(function* () {
    const request = yield* HttpServerRequest;
    const workspaceId = decodeWorkspace(request.headers["peal-workspace"]);
    const body = yield* request.json.pipe(Effect.flatMap(Schema.decodeUnknownEffect(schema)), Effect.option);
    return { headers: atSurface("api", request.headers), workspaceId, body };
  });

const endpointOf = (params: Readonly<Record<string, string | undefined>>) =>
  Schema.decodeUnknownOption(EndpointId)(params["endpointId"]);

export const WebhookRoutes = Layer.mergeAll(
  HttpRouter.add(
    "POST",
    "/api/webhooks/endpoints",
    Effect.gen(function* () {
      const { headers, workspaceId, body } = yield* requestOf(Creation);
      if (Option.isNone(workspaceId) || Option.isNone(body)) return yield* badRequest;
      const created = yield* createEndpoint(
        {
          workspaceId: workspaceId.value,
          url: body.value.url,
          description: body.value.description ?? "",
          eventTypes: body.value.eventTypes,
          socialAccountIds: body.value.socialAccountIds ?? [],
          enabled: body.value.enabled ?? true,
          headers: (body.value.headers ?? []).map(({ name, value }) => ({ name, value: Redacted.make(value) })),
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
      const endpointId = endpointOf(yield* HttpRouter.params);
      if (Option.isNone(workspaceId) || Option.isNone(endpointId)) return yield* badRequest;
      const rotated = yield* rotateSecret({ workspaceId: workspaceId.value, endpointId: endpointId.value }, headers);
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
      const endpointId = endpointOf(yield* HttpRouter.params);
      if (Option.isNone(workspaceId) || Option.isNone(endpointId) || Option.isNone(body)) return yield* badRequest;
      const { headers: given, ...rest } = body.value;
      const updated = yield* updateEndpoint(
        {
          workspaceId: workspaceId.value,
          endpointId: endpointId.value,
          ...rest,
          ...(given === undefined
            ? {}
            : { headers: given.map(({ name, value }) => ({ name, value: value === null ? null : Redacted.make(value) })) }),
        },
        headers,
      );
      return yield* HttpServerResponse.json({ endpoint: updated.endpoint });
    }).pipe(Effect.catch(refusal)),
  ),
);
