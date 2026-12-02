import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import type { Listing } from "peal-domain-webhooks/Endpoint/Listing";
import { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  IdempotencyKeyReused,
  InvalidCursor,
  InvalidWebhookUrl,
  LimitReached,
  TooManyWebhookTests,
  WebhookAlreadyCreated,
  WebhookHeadersRefused,
  WebhookHeaderValuesRequired,
  WebhookNotEnabled,
  WebhookNotFound,
  WebhookUrlNotDeliverable,
} from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import { defaultWebhookPageSize, webhookEventTypes } from "peal-contract/WebhooksGroup";
import { createEndpoint, rotateSecret, updateEndpoint } from "../Webhooks/Issue.ts";
import { answer, atSurface, decodeWith, idempotency, workspaceOf } from "./Domain.ts";

/** An endpoint as the API shows it: never a secret, nor a header's value. */
const webhookOf = (listing: Listing) => ({
  id: listing.endpointId,
  url: listing.url,
  description: listing.description,
  eventTypes: [...listing.eventTypes],
  socialAccountIds: [...listing.socialAccountIds],
  headerNames: [...listing.headerNames],
  status: listing.status._tag === "Enabled" ? ("enabled" as const) : ("disabled" as const),
  disabledReason: listing.status._tag === "Disabled" ? listing.status.reason : null,
  disabledAt: listing.status._tag === "Disabled" ? listing.status.at : null,
  createdAt: listing.createdAt,
  updatedAt: listing.updatedAt,
});

const notFound = (rejection: { readonly endpointId: string }) => new WebhookNotFound({ webhookId: rejection.endpointId });

/** The model's rejections of what an address and its headers may be, as the contract writes them. */
const addressRefusals = {
  InvalidUrl: InvalidWebhookUrl,
  UrlNotDeliverable: WebhookUrlNotDeliverable,
  HeadersRefused: WebhookHeadersRefused,
} as const;

// The model's own schemas check what the contract keeps loose: the event types and the social accounts' ids.
const EventTypes = Schema.NonEmptyArray(SubscribableType);
const SocialAccountIds = Schema.Array(SocialAccountId);

// A page of the endpoints ends at an id; the next starts after it.
const Cursor = Schema.StringFromBase64Url;
const encodeCursor = Schema.encodeSync(Cursor);
const decodeCursor = Schema.decodeUnknownOption(Cursor);

/**
 * The webhooks group: the webhooks Api, in process, as the request's
 * caller. The routes that answer a secret draw and seal it as the web
 * app's routes do (`Webhooks/Issue.ts`), and answer it once; nothing here
 * logs or annotates a secret, a header's value or an address.
 *
 * Idempotency: a create under a key draws the endpoint's id from it and
 * sends no command id, since a replayed receipt would leave the vault
 * holding a secret the endpoint does not sign with; sent again, the model
 * refuses the id as taken (`WebhookAlreadyCreated`) and the secret drawn
 * for it is abandoned. A rotation draws a new secret each call, for the
 * same reason. A change sets what it names, so it applies alike again. A
 * deletion and a test take their command id from the key.
 */
export const WebhooksGroupLive = HttpApiBuilder.group(PublicApi, "webhooks", (handlers) =>
  Effect.gen(function* () {
    const webhooks = yield* WebhooksApi.Client;

    const endpointsOf = (workspaceId: WorkspaceId, headers: Headers.Headers) =>
      webhooks.Endpoints.get(workspaceId, { headers: atSurface("api", headers) }).pipe(
        answer({}),
        Effect.map((state) => state?.endpoints ?? {}),
      );

    const endpointIdOf = (webhookId: string) =>
      Option.match(Schema.decodeUnknownOption(EndpointId)(webhookId), {
        onNone: () => Effect.fail(new WebhookNotFound({ webhookId })),
        onSome: Effect.succeed,
      });

    /** The endpoint a command answered; read from the workspace's endpoints when the reply holds none. */
    const answered = Effect.fn(function* (
      reply: Listing | null,
      workspaceId: WorkspaceId,
      endpointId: EndpointId,
      headers: Headers.Headers,
    ) {
      if (reply !== null) return webhookOf(reply);
      const listing = (yield* endpointsOf(workspaceId, headers))[endpointId];
      if (listing === undefined) return yield* new WebhookNotFound({ webhookId: endpointId });
      return webhookOf(listing);
    });

    return handlers
      .handle(
        "eventTypes",
        Effect.fn(function* ({ headers, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);
          return { items: webhookEventTypes.map(({ type, description }) => ({ type, description })) };
        }),
      )
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const decoded = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
          if (decoded !== undefined && decoded._tag === "None") return yield* new InvalidCursor({});
          const after = decoded?._tag === "Some" ? decoded.value : undefined;
          const endpoints = yield* endpointsOf(workspaceId, request.headers);
          const take = query.limit ?? defaultWebhookPageSize;
          const all = Object.entries(endpoints)
            .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .filter(([id]) => after === undefined || id > after);
          const page = all.slice(0, take);
          const last = page.at(-1);
          return {
            items: page.map(([, listing]) => webhookOf(listing)),
            nextCursor: all.length > take && last !== undefined ? encodeCursor(last[0]) : null,
          };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const eventTypes = yield* decodeWith(EventTypes, ["body", "eventTypes"])(payload.eventTypes);
          const socialAccountIds = yield* decodeWith(SocialAccountIds, ["body", "socialAccountIds"])(payload.socialAccountIds ?? []);
          const key = headers["idempotency-key"];
          const endpointId = EndpointId.make(idempotency(workspaceId, "webhooks.create", key, null).idOf("webhook"));
          const created = yield* createEndpoint(
            {
              ...(key === undefined ? {} : { endpointId }),
              workspaceId,
              url: payload.url,
              description: payload.description ?? "",
              eventTypes,
              socialAccountIds,
              enabled: payload.enabled ?? true,
              headers: (payload.headers ?? []).map(({ name, value }) => ({ name, value: Redacted.make(value) })),
            },
            atSurface("api", request.headers),
          ).pipe(
            answer({
              ...addressRefusals,
              TooManyEndpoints: (rejection: { readonly allowed: number }) =>
                new LimitReached({ kind: "webhooks", maximum: rejection.allowed }),
              EndpointTaken: () => new WebhookAlreadyCreated({ webhookId: endpointId }),
            }),
          );
          // The endpoint was just made: one the workspace does not list is the server's fault.
          const webhook = yield* answered(created.endpoint, workspaceId, created.endpointId, request.headers).pipe(
            Effect.catchTag("WebhookNotFound", Effect.die),
          );
          return { webhook, secret: Redacted.value(created.secret) };
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const endpointId = yield* endpointIdOf(params.webhookId);
          const listing = (yield* endpointsOf(workspaceId, request.headers))[endpointId];
          if (listing === undefined) return yield* new WebhookNotFound({ webhookId: params.webhookId });
          return webhookOf(listing);
        }),
      )
      .handle(
        "update",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const endpointId = yield* endpointIdOf(params.webhookId);
          const eventTypes =
            payload.eventTypes === undefined ? undefined : yield* decodeWith(EventTypes, ["body", "eventTypes"])(payload.eventTypes);
          const socialAccountIds =
            payload.socialAccountIds === undefined
              ? undefined
              : yield* decodeWith(SocialAccountIds, ["body", "socialAccountIds"])(payload.socialAccountIds);
          const updated = yield* updateEndpoint(
            {
              workspaceId,
              endpointId,
              ...(payload.url === undefined ? {} : { url: payload.url }),
              ...(payload.description === undefined ? {} : { description: payload.description }),
              ...(eventTypes === undefined ? {} : { eventTypes }),
              ...(socialAccountIds === undefined ? {} : { socialAccountIds }),
              ...(payload.enabled === undefined ? {} : { enabled: payload.enabled }),
              ...(payload.headers === undefined
                ? {}
                : {
                    headers: payload.headers.map(({ name, value }) => ({ name, value: value === null ? null : Redacted.make(value) })),
                  }),
            },
            atSurface("api", request.headers),
          ).pipe(answer({ ...addressRefusals, HeaderValuesRequired: WebhookHeaderValuesRequired, EndpointNotFound: notFound }));
          return yield* answered(updated.endpoint, workspaceId, endpointId, request.headers);
        }),
      )
      .handle(
        "delete",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const endpointId = yield* endpointIdOf(params.webhookId);
          const { commandId } = idempotency(workspaceId, "webhooks.delete", headers["idempotency-key"], params);
          yield* webhooks
            .DeleteEndpoint(
              { endpointId, workspaceId },
              { headers: atSurface("api", request.headers), consistency: "strong", ...(commandId === undefined ? {} : { commandId }) },
            )
            .pipe(answer({ EndpointNotFound: notFound }));
        }),
      )
      .handle(
        "test",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const endpointId = yield* endpointIdOf(params.webhookId);
          const type = query.type === undefined ? undefined : yield* decodeWith(SubscribableType, ["query", "type"])(query.type);
          const keys = idempotency(workspaceId, "webhooks.test", headers["idempotency-key"], { params, query }, endpointId);
          const eventId = EventId.make(keys.idOf("event"));
          yield* webhooks
            .SendTest(
              { endpointId, workspaceId, eventId, ...(type === undefined ? {} : { type }) },
              {
                headers: atSurface("api", request.headers),
                consistency: "strong",
                ...(keys.commandId === undefined ? {} : { commandId: keys.commandId }),
              },
            )
            .pipe(
              answer({
                EndpointNotFound: notFound,
                EndpointNotEnabled: (rejection: { readonly endpointId: string }) =>
                  new WebhookNotEnabled({ webhookId: rejection.endpointId }),
                TooManySends: TooManyWebhookTests,
                EventTaken: IdempotencyKeyReused,
              }),
            );
          return { eventId };
        }),
      )
      .handle(
        "rotateSecret",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const endpointId = yield* endpointIdOf(params.webhookId);
          const rotated = yield* rotateSecret({ workspaceId, endpointId }, atSurface("api", request.headers)).pipe(
            answer({ EndpointNotFound: notFound }),
          );
          const webhook = yield* answered(rotated.endpoint, workspaceId, endpointId, request.headers);
          return { webhook, secret: Redacted.value(rotated.secret) };
        }),
      );
  }),
);
