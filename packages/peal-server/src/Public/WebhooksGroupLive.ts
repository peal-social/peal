import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import type * as Headers from "effect/http/Headers";
import * as Order from "effect/Order";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  Forbidden,
  IdempotencyKeyReused,
  InvalidCursor,
  InvalidRequest,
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
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import type { Listing } from "peal-domain-webhooks/Endpoint/Listing";
import { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";
import { manageWebhooks } from "peal-domain-webhooks/Permissions";
import { createEndpoint, rotateSecret, updateEndpoint } from "../Webhooks/Issue.ts";
import { answer, atSurface, callerOf, decodeWith, idempotency, workspaceOf } from "./Domain.ts";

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

const notFound = (rejection: { readonly endpointId: string }) =>
  WebhookNotFound.make({ webhookId: rejection.endpointId });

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
const encodeCursor = (id: string) => Schema.encodeEffect(Cursor)(id).pipe(Effect.orDie);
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
 * refuses the id as taken (`WebhookAlreadyCreated`, or
 * `IdempotencyKeyReused` once that endpoint is deleted) and the secret
 * drawn for it is abandoned. The key never expires for this route. A
 * rotation draws a new secret each call, for the same reason. A change
 * sets what it names, so it applies alike again. A deletion and a test
 * take their command id from the key.
 *
 * A route that draws a secret or seals a header's value checks first that
 * the caller may manage the workspace's webhooks, as the model does again,
 * so a key that only reads writes nothing to the vault.
 */
export const WebhooksGroupLive = HttpApiBuilder.group(PublicApi, "webhooks", (handlers) =>
  Effect.gen(function* () {
    const webhooks = yield* WebhooksApi.Client;

    const endpointsOf = (workspaceId: WorkspaceId, headers: Headers.Headers) =>
      webhooks.Endpoints.get(workspaceId, { headers: atSurface("api", headers) }).pipe(
        answer({}),
        Effect.map((state) => state?.endpoints ?? {}),
      );

    /**
     * The workspace the request acts in, when the caller may manage its
     * webhooks: Forbidden as the model answers it otherwise. The model's
     * own decision judges the call again. One authentication answers both.
     */
    const managedWorkspace = Effect.fn(function* (
      requestHeaders: Headers.Headers,
      asked: string | undefined,
    ) {
      const { actor, workspaceId } = yield* callerOf(requestHeaders, asked, { write: true });
      const allowed =
        actor._tag === "Member" &&
        actor.workspaceId === workspaceId &&
        actor.permissions.includes(manageWebhooks);
      return yield* allowed
        ? Effect.succeed(workspaceId)
        : Effect.fail(Forbidden.make({ reason: "missingPermission", permission: manageWebhooks }));
    });

    const endpointIdOf = (webhookId: string) =>
      Effect.fromOption(Schema.decodeOption(EndpointId)(webhookId), () =>
        WebhookNotFound.make({ webhookId }),
      );

    /** The endpoint a command answered; read from the workspace's endpoints when the reply holds none. */
    const answered = Effect.fn(function* (
      reply: Listing | null,
      workspaceId: WorkspaceId,
      endpointId: EndpointId,
      headers: Headers.Headers,
    ) {
      if (reply !== null) return webhookOf(reply);
      const listing = (yield* endpointsOf(workspaceId, headers))[endpointId];
      if (listing === undefined) return yield* WebhookNotFound.make({ webhookId: endpointId });

      return webhookOf(listing);
    });

    return handlers
      .handle(
        "eventTypes",
        Effect.fn(function* ({ headers, request }) {
          yield* workspaceOf(request.headers, headers["peal-workspace"]);

          return {
            items: webhookEventTypes.map(({ type, description }) => ({ type, description })),
          };
        }),
      )
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const decoded = query.cursor === undefined ? undefined : decodeCursor(query.cursor);
          if (decoded !== undefined && decoded._tag === "None")
            return yield* InvalidCursor.make({});
          const after = decoded?._tag === "Some" ? decoded.value : undefined;
          const endpoints = yield* endpointsOf(workspaceId, request.headers);

          const take = query.limit ?? defaultWebhookPageSize;
          const all = Object.entries(endpoints)
            .toSorted(([a], [b]) => Order.String(a, b))
            .filter(([id]) => after === undefined || id > after);
          const page = all.slice(0, take);
          const last = page.at(-1);
          return {
            items: page.map(([, listing]) => webhookOf(listing)),
            nextCursor:
              all.length > take && last !== undefined ? yield* encodeCursor(last[0]) : null,
          };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const workspaceId = yield* managedWorkspace(request.headers, headers["peal-workspace"]);
          const eventTypes = yield* decodeWith(EventTypes, ["body", "eventTypes"])(
            payload.eventTypes,
          );
          const socialAccountIds = yield* decodeWith(SocialAccountIds, [
            "body",
            "socialAccountIds",
          ])(payload.socialAccountIds ?? []);
          const key = headers["idempotency-key"];
          const keys = yield* idempotency(workspaceId, "webhooks.create", key, null);
          const rawEndpointId = yield* keys.idOf("webhook");
          const endpointId = EndpointId.make(rawEndpointId);
          const created = yield* createEndpoint(
            {
              ...(key === undefined ? {} : { endpointId }),
              workspaceId,
              url: payload.url,
              description: payload.description ?? "",
              eventTypes,
              socialAccountIds,
              enabled: payload.enabled ?? true,
              headers: (payload.headers ?? []).map(({ name, value }) => ({
                name,
                value: Redacted.make(value),
              })),
            },
            atSurface("api", request.headers),
          ).pipe(
            answer({
              ...addressRefusals,
              TooManyEndpoints: (rejection: { readonly allowed: number }) =>
                LimitReached.make({ kind: "webhook", maximum: rejection.allowed }),
              EndpointTaken: (rejection: { readonly deleted?: boolean }) =>
                rejection.deleted === true
                  ? IdempotencyKeyReused.make({
                      message:
                        "The endpoint this Idempotency-Key created was deleted. Send a new request under a new key.",
                    })
                  : WebhookAlreadyCreated.make({ webhookId: endpointId }),
            }),
          );
          // The endpoint was just made: one the workspace does not list is the server's fault.
          const webhook = yield* answered(
            created.endpoint,
            workspaceId,
            created.endpointId,
            request.headers,
          ).pipe(Effect.catchTag("WebhookNotFound", Effect.die));

          return { webhook, secret: Redacted.value(created.secret) };
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const endpointId = yield* endpointIdOf(params.webhookId);
          const listing = (yield* endpointsOf(workspaceId, request.headers))[endpointId];
          if (listing === undefined)
            return yield* WebhookNotFound.make({ webhookId: params.webhookId });

          return webhookOf(listing);
        }),
      )
      .handle(
        "update",
        Effect.fn(function* ({ headers, params, payload, request }) {
          // A change names a field at least: an empty one would only touch the endpoint's time and the audit log.
          if (Object.keys(payload).length === 0) {
            return yield* InvalidRequest.make({
              message: "Send at least one field to change.",
              issues: [{ path: ["body"], message: "Send at least one field to change." }],
              field: "body",
            });
          }
          const workspaceId =
            payload.headers === undefined
              ? yield* workspaceOf(request.headers, headers["peal-workspace"])
              : yield* managedWorkspace(request.headers, headers["peal-workspace"]);
          const endpointId = yield* endpointIdOf(params.webhookId);
          const eventTypes =
            payload.eventTypes === undefined
              ? undefined
              : yield* decodeWith(EventTypes, ["body", "eventTypes"])(payload.eventTypes);
          const socialAccountIds =
            payload.socialAccountIds === undefined
              ? undefined
              : yield* decodeWith(SocialAccountIds, ["body", "socialAccountIds"])(
                  payload.socialAccountIds,
                );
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
                    headers: payload.headers.map(({ name, value }) => ({
                      name,
                      value: value === null ? null : Redacted.make(value),
                    })),
                  }),
            },
            atSurface("api", request.headers),
          ).pipe(
            answer({
              ...addressRefusals,
              HeaderValuesRequired: WebhookHeaderValuesRequired,
              EndpointNotFound: notFound,
            }),
          );
          // The model took the change, so it answers the endpoint: none is the server's fault.
          return yield* answered(updated.endpoint, workspaceId, endpointId, request.headers).pipe(
            Effect.catchTag("WebhookNotFound", Effect.die),
          );
        }),
      )
      .handle(
        "delete",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const endpointId = yield* endpointIdOf(params.webhookId);
          const { commandId } = yield* idempotency(
            workspaceId,
            "webhooks.delete",
            headers["idempotency-key"],
            params,
          );
          yield* webhooks
            .DeleteEndpoint(
              { endpointId, workspaceId },
              {
                headers: atSurface("api", request.headers),
                consistency: "strong",
                ...(commandId === undefined ? {} : { commandId }),
              },
            )
            .pipe(answer({ EndpointNotFound: notFound }));
        }),
      )
      .handle(
        "test",
        Effect.fn(function* ({ headers, params, query, request }) {
          const workspaceId = yield* workspaceOf(request.headers, headers["peal-workspace"]);
          const endpointId = yield* endpointIdOf(params.webhookId);
          const type =
            query.type === undefined
              ? undefined
              : yield* decodeWith(SubscribableType, ["query", "type"])(query.type);
          const keys = yield* idempotency(
            workspaceId,
            "webhooks.test",
            headers["idempotency-key"],
            { params, query },
            endpointId,
          );
          const rawEventId = yield* keys.idOf("event");
          const eventId = EventId.make(rawEventId);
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
                  WebhookNotEnabled.make({ webhookId: rejection.endpointId }),
                TooManySends: TooManyWebhookTests,
                EventTaken: IdempotencyKeyReused,
                CommandIdReused: IdempotencyKeyReused,
              }),
            );

          return { eventId };
        }),
      )
      .handle(
        "rotateSecret",
        Effect.fn(function* ({ headers, params, request }) {
          const workspaceId = yield* managedWorkspace(request.headers, headers["peal-workspace"]);
          const endpointId = yield* endpointIdOf(params.webhookId);
          const rotated = yield* rotateSecret(
            { workspaceId, endpointId },
            atSurface("api", request.headers),
          ).pipe(answer({ EndpointNotFound: notFound }));
          const webhook = yield* answered(
            rotated.endpoint,
            workspaceId,
            endpointId,
            request.headers,
          ).pipe(Effect.catchTag("WebhookNotFound", Effect.die));

          return { webhook, secret: Redacted.value(rotated.secret) };
        }),
      );
  }),
);
