import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import type { HeaderSetId, HeadersChange } from "peal-domain-webhooks/Endpoint/Headers";
import { HeaderValuesRequired } from "peal-domain-webhooks/Endpoint/UpdateEndpoint.command";
import { originOf, parseUrl } from "peal-domain-webhooks/Endpoint/Url";
import type { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import { MemberApi as WebhooksApi } from "peal-domain-webhooks/MemberApi.api";
import { WebhookVault } from "./WebhookVault.ts";

/** A header a member gives an endpoint: its value, or null to keep the one the endpoint has (same origin only). */
export interface HeaderInput {
  readonly name: string;
  readonly value: Redacted.Redacted<string> | null;
}

/** What a member asks a new endpoint with: its header values in clear, which only the vault keeps. */
export interface CreateRequest {
  /**
   * The endpoint's id, when the caller draws it (the public API, from an
   * idempotency key: sent again, the model refuses it as `EndpointTaken`
   * and the secret drawn for it is abandoned). A fresh one otherwise.
   */
  readonly endpointId?: EndpointId;
  readonly workspaceId: WorkspaceId;
  readonly url: string;
  readonly description: string;
  readonly eventTypes: readonly [SubscribableType, ...Array<SubscribableType>];
  readonly socialAccountIds: ReadonlyArray<SocialAccountId>;
  readonly enabled: boolean;
  readonly headers: ReadonlyArray<{ readonly name: string; readonly value: Redacted.Redacted<string> }>;
}

/** What a member changes of an endpoint: what is left out stays. */
export interface UpdateRequest {
  readonly workspaceId: WorkspaceId;
  readonly endpointId: EndpointId;
  readonly url?: string;
  readonly description?: string;
  readonly eventTypes?: readonly [SubscribableType, ...Array<SubscribableType>];
  readonly socialAccountIds?: ReadonlyArray<SocialAccountId>;
  readonly enabled?: boolean;
  /** The whole list that replaces the endpoint's; empty for none. */
  readonly headers?: ReadonlyArray<HeaderInput>;
}

const originOfInput = (url: string): Option.Option<string> => {
  const parsed = parseUrl(url);
  return parsed._tag === "Url" ? Option.some(originOf(parsed.url)) : Option.none();
};

/**
 * Register an endpoint for the caller the headers name: draw its id and
 * its signing secret here, seal the secret and the header values in the
 * vault, send the model only their handles (`CreateEndpoint`, which judges
 * the caller through the session and checks the address with `Reachable`),
 * then record what the endpoint holds, or forget what was drawn when the
 * command is refused. The secret is answered this once and never again.
 * Sent strong, so the endpoint hears the next event.
 */
export const createEndpoint = Effect.fn("Webhooks.createEndpoint")(function* (request: CreateRequest, headers: Headers.Headers) {
  const webhooks = yield* WebhooksApi.Client;
  const vault = yield* WebhookVault;
  const endpointId = request.endpointId ?? EndpointId.make(crypto.randomUUID());
  const { secretId, secret } = yield* vault.issueSecret(endpointId);
  // An address the model refuses has no origin: its headers are not sealed, and the model says why.
  const origin = originOfInput(request.url);
  const setId: HeaderSetId | null =
    request.headers.length === 0 || Option.isNone(origin)
      ? null
      : yield* vault.sealHeaders(endpointId, origin.value, request.headers).pipe(Effect.orDie);
  const drawn = { secretIds: [secretId], setIds: setId === null ? [] : [setId] };
  const receipt = yield* webhooks
    .CreateEndpoint(
      {
        endpointId,
        workspaceId: request.workspaceId,
        url: request.url,
        description: request.description,
        eventTypes: request.eventTypes,
        socialAccountIds: request.socialAccountIds,
        enabled: request.enabled,
        secretId,
        headers: setId === null ? null : { setId, names: request.headers.map(({ name }) => name) },
      },
      { headers, consistency: "strong" },
    )
    .pipe(Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : vault.abandon(drawn))));
  yield* vault.record(endpointId, { secretIds: [secretId], setId });
  return { endpointId, endpoint: receipt.reply.endpoint, secret };
});

/**
 * Replace an endpoint's signing secret: drawn and sealed here, sent as a
 * handle (`RotateSecret`), answered once. The endpoint then keeps the new
 * secret and the one before it, which signs beside it for a day; any older
 * one is forgotten.
 */
export const rotateSecret = Effect.fn("Webhooks.rotateSecret")(function* (
  request: { readonly workspaceId: WorkspaceId; readonly endpointId: EndpointId },
  headers: Headers.Headers,
) {
  const webhooks = yield* WebhooksApi.Client;
  const vault = yield* WebhookVault;
  const previous = yield* vault.latestSecret(request.endpointId);
  const { secretId, secret } = yield* vault.issueSecret(request.endpointId);
  const receipt = yield* webhooks
    .RotateSecret({ ...request, secretId }, { headers, consistency: "strong" })
    .pipe(Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : vault.abandon({ secretIds: [secretId], setIds: [] }))));
  yield* vault.record(request.endpointId, { secretIds: [secretId, ...Option.toArray(previous)] });
  return { endpoint: receipt.reply.endpoint, secret };
});

/**
 * Change an endpoint. When the change names headers, their values are
 * sealed here as a new set for the origin the endpoint will have; a
 * header given without its value keeps the endpoint's, which is copied
 * only for the same origin (otherwise `HeaderValuesRequired`). The set is
 * recorded once the model took the change, and the old one forgotten.
 */
export const updateEndpoint = Effect.fn("Webhooks.updateEndpoint")(function* (request: UpdateRequest, headers: Headers.Headers) {
  const webhooks = yield* WebhooksApi.Client;
  const vault = yield* WebhookVault;
  const { headers: given, ...change } = request;

  const none: HeadersChange = { setId: null, headers: [] };
  const sealed = yield* Effect.gen(function* () {
    if (given === undefined) return Option.none<HeadersChange>();
    if (given.length === 0) return Option.some(none);
    // Where deliveries will go: the new address, else the endpoint's own, as its members read it.
    const origin =
      request.url === undefined
        ? yield* webhooks.Endpoints.get(request.workspaceId, { headers }).pipe(
            Effect.map((state) =>
              Option.map(Option.fromUndefinedOr(state?.endpoints[request.endpointId]), (listing) => originOf(listing.url)),
            ),
          )
        : originOfInput(request.url);
    // No origin: an address the model refuses, or an endpoint it does not find; it says which.
    if (Option.isNone(origin)) return Option.some(none);
    const setId = yield* vault
      .sealHeaders(request.endpointId, origin.value, given)
      .pipe(Effect.catchTag("HeaderValueMissing", () => Effect.fail(new HeaderValuesRequired())));
    return Option.some<HeadersChange>({ setId, headers: given.map(({ name, value }) => ({ name, given: value !== null })) });
  });

  const receipt = yield* webhooks
    .UpdateEndpoint(
      { ...change, ...Option.match(sealed, { onNone: () => ({}), onSome: (headersChange) => ({ headers: headersChange }) }) },
      { headers, consistency: "strong" },
    )
    .pipe(
      Effect.onExit((exit) =>
        Exit.isSuccess(exit)
          ? Effect.void
          : vault.abandon({ secretIds: [], setIds: Option.toArray(Option.flatMapNullishOr(sealed, ({ setId }) => setId)) }),
      ),
    );
  if (Option.isSome(sealed)) yield* vault.record(request.endpointId, { setId: sealed.value.setId });
  return { endpoint: receipt.reply.endpoint };
});
