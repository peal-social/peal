import type * as Domain from "@alchemy.run/domain";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Told } from "peal-domain-webhooks/Event/Catalogue";
import { EventId } from "peal-domain-webhooks/Event/Event.id";
import { InternalApi as WebhooksInternalApi } from "peal-domain-webhooks/InternalApi.api";
import { AutomationsEventBridge, factsFromAnnouncement } from "../Automations/EventBridge.ts";
import { emitProductEvents, eventsForWebhookFact } from "../ProductAnalytics/DomainEvents.ts";

/** What another model tells the workspace's endpoints: the catalogue's `type` and `data`, before they are checked. */
export interface Telling {
  /** The told event's `<stream>:<seq>`, made by the model that announced it. */
  readonly eventId: string;
  readonly workspaceId: WorkspaceId;
  readonly occurredAt: DateTime.Utc;
  readonly resourceId: string;
  readonly socialAccountIds: ReadonlyArray<SocialAccountId> | null;
  readonly type: string;
  readonly data: Record<string, unknown>;
}

const decodeTold = Schema.decodeUnknownEffect(Told);

/**
 * The webhooks model's `PublishEvent` for another model's fact, under
 * `webhook:<eventId>`: told twice, it is published once. The payload is
 * checked against the catalogue first; one that does not match it is a
 * defect of the server's mapping, never sent.
 */
export const publishEvent = Effect.fn("Webhooks.publishEvent")(function* (telling: Telling) {
  const webhooks = yield* WebhooksInternalApi.Client;
  const payload = yield* decodeTold({ type: telling.type, data: telling.data }).pipe(Effect.orDie);
  const eventId = EventId.make(telling.eventId);
  yield* webhooks
    .PublishEvent(
      {
        eventId,
        workspaceId: telling.workspaceId,
        occurredAt: telling.occurredAt,
        resourceId: telling.resourceId,
        socialAccountIds: telling.socialAccountIds,
        payload,
      },
      { commandId: `webhook:${eventId}` },
    )
    .pipe(Effect.orDie);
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
