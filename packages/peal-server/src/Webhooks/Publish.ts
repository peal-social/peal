import type * as Domain from "@alchemy.run/domain";
import * as Clock from "effect/Clock";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { InternalApi as AccessInternalApi } from "peal-domain-access/InternalApi.api";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Told } from "peal-domain-webhooks/Event/Catalogue";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import { InternalApi as WebhooksInternalApi } from "peal-domain-webhooks/InternalApi.api";
import { AutomationsEventBridge, factsFromAnnouncement } from "../Automations/EventBridge.ts";
import { emitProductEvents, eventsForWebhookFact } from "../ProductAnalytics/DomainEvents.ts";

/** How long a workspace's owning partner and externalId are cached per access client (60s). */
const partnerLookupTtlMs = 60_000;
const maxPartnerLookupCache = 10_000;

interface CachedPartnerLink {
  readonly partnerId: WorkspaceId | null;
  readonly workspaceExternalId: string | null;
  readonly until: number;
}

// Scoped per AccessInternalApi.Client instance so separate tests never share state.
const partnerLookupCaches = new WeakMap<object, Map<string, CachedPartnerLink>>();

const lookupPartnerLink = Effect.fn("Webhooks.lookupPartnerLink")(function* (
  access: typeof AccessInternalApi.Client.Service,
  workspaceId: WorkspaceId,
) {
  const now = yield* Clock.currentTimeMillis;
  let cache = partnerLookupCaches.get(access);
  if (cache === undefined) {
    cache = new Map();
    partnerLookupCaches.set(access, cache);
  }
  const hit = cache.get(workspaceId);
  if (hit !== undefined && hit.until > now) {
    return { partnerId: hit.partnerId, workspaceExternalId: hit.workspaceExternalId };
  }
  const partnerId = yield* access
    .CustomerOf({ workspaceId })
    .pipe(Effect.orElseSucceed(() => null));
  let workspaceExternalId: string | null = null;
  if (partnerId !== null) {
    const tenancy = yield* access
      .Tenancy({ partnerId })
      .pipe(Effect.orElseSucceed(() => ({ _tag: "Closed" as const })));
    if (tenancy._tag === "Open") {
      workspaceExternalId = tenancy.customers[workspaceId] ?? null;
    }
  }

  if (cache.size >= maxPartnerLookupCache) cache.clear();
  cache.set(workspaceId, { partnerId, workspaceExternalId, until: now + partnerLookupTtlMs });
  return { partnerId, workspaceExternalId };
});

export type TellingValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | DateTime.Utc
  | ReadonlyArray<TellingValue>
  | { readonly [key: string]: TellingValue };

export type TellingData = Readonly<Record<string, TellingValue>>;

/** What another model tells the workspace's endpoints: the catalogue's `type` and `data`, before they are checked. */
export interface Telling {
  /** The told event's `<stream>:<seq>`, made by the model that announced it. */
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly occurredAt: DateTime.Utc;
  readonly resourceId: string;
  readonly socialAccountIds: ReadonlyArray<SocialAccountId> | null;
  readonly type: string;
  readonly data: TellingData;
}

const decodeTold = Schema.decodeUnknownEffect(Told);

/**
 * Publishes a validated webhook event to the workspace's own endpoints and, when
 * the workspace belongs to a partner account, also fans it out to the partner's
 * home workspace endpoints with `sourceWorkspaceId` and `workspaceExternalId`.
 */
export const publishToWorkspaceAndPartner = Effect.fn("Webhooks.publishToWorkspaceAndPartner")(
  function* (input: {
    readonly eventId: EventId;
    readonly workspaceId: WorkspaceId;
    readonly occurredAt: DateTime.Utc;
    readonly resourceId: string;
    readonly socialAccountIds: ReadonlyArray<SocialAccountId> | null;
    readonly payload: Told;
  }) {
    const webhooks = yield* WebhooksInternalApi.Client;
    const access = yield* Effect.serviceOption(AccessInternalApi.Client);
    let partnerId: WorkspaceId | null = null;
    let workspaceExternalId: string | null = null;
    if (Option.isSome(access)) {
      const link = yield* lookupPartnerLink(access.value, input.workspaceId);
      partnerId = link.partnerId;
      workspaceExternalId = link.workspaceExternalId;
    }
    yield* webhooks
      .PublishEvent(
        {
          eventId: input.eventId,
          workspaceId: input.workspaceId,
          ...(workspaceExternalId === null ? {} : { workspaceExternalId }),
          occurredAt: input.occurredAt,
          resourceId: input.resourceId,
          socialAccountIds: input.socialAccountIds,
          payload: input.payload,
        },
        { commandId: `webhook:${input.eventId}` },
      )
      .pipe(Effect.orDie);
    if (partnerId !== null) {
      const partnerEventId = EventId.make(`partner:${input.eventId}`.slice(0, 256));
      yield* webhooks
        .PublishEvent(
          {
            eventId: partnerEventId,
            workspaceId: partnerId,
            sourceWorkspaceId: input.workspaceId,
            workspaceExternalId,
            occurredAt: input.occurredAt,
            resourceId: input.resourceId,
            socialAccountIds: input.socialAccountIds,
            payload: input.payload,
          },
          { commandId: `webhook:${partnerEventId}` },
        )
        .pipe(Effect.orDie);
    }
  },
);

/**
 * The webhooks model's `PublishEvent` for another model's fact, under
 * `webhook:<eventId>`: told twice, it is published once. The payload is
 * checked against the catalogue first; one that does not match it is a
 * defect of the server's mapping, never sent.
 */
export const publishEvent = Effect.fn("Webhooks.publishEvent")(function* (telling: Telling) {
  const payload = yield* decodeTold({ type: telling.type, data: telling.data }).pipe(Effect.orDie);
  const eventId = EventId.make(telling.eventId);
  yield* publishToWorkspaceAndPartner({
    eventId,
    workspaceId: telling.workspaceId,
    occurredAt: telling.occurredAt,
    resourceId: telling.resourceId,
    socialAccountIds: telling.socialAccountIds,
    payload,
  });
  const bridge = yield* Effect.serviceOption(AutomationsEventBridge);
  if (Option.isSome(bridge)) {
    yield* bridge.value.dispatch({
      eventId,
      workspaceId: telling.workspaceId,
      type: telling.type,
      occurredAt: telling.occurredAt,
      resourceId: telling.resourceId,
      facts: factsFromAnnouncement(telling.type, telling.data),
    });
  }
  const productEvents = eventsForWebhookFact({
    eventId,
    workspaceId: telling.workspaceId,
    type: telling.type,
    data: telling.data,
  });
  if (productEvents.length > 0) {
    yield* emitProductEvents(productEvents);
  }
});

/** What `publishEvent` needs: the webhooks model's internal client. */
export type Publishing =
  | Domain.Api.ClientKey<"webhooks-internal">
  | typeof WebhooksInternalApi.Client.Identifier;
