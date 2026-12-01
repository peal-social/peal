import { DateTime, Effect, Option, Schema, Stream } from "effect";
import { Atom, Reactivity } from "effect/reactivity";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { DeliveryId } from "peal-domain-webhooks/Delivery/Delivery.id";
import { LogStatus } from "peal-domain-webhooks/Delivery/DeliveryIndex";
import { EndpointId } from "peal-domain-webhooks/Endpoint/Endpoint.id";
import type { Listing } from "peal-domain-webhooks/Endpoint/Listing";
import type { SubscribableType } from "peal-domain-webhooks/Event/Catalogue";
import { EventType } from "peal-domain-webhooks/Event/Catalogue";
import { EventId } from "peal-domain-webhooks/Event/Event.id";

import { domainRuntime, liveView, sendOnce } from "#api/atoms.ts";
import { inWorkspace, WebhooksApi } from "#api/domain.ts";

// The webhooks model as its settings page reads and changes it: the
// workspace's endpoints (the `Endpoints` view, live), each one's standing
// (the `Standing` view, live), a page of the
// delivery log (`List`, of one endpoint or all), and the commands that
// carry no secret. Creating an endpoint, rotating its secret and changing
// its headers go through the server's routes (`#webhooks/issue.ts`).

/** What reads a workspace's endpoints again once a change lands. */
export const endpointsChanged = (workspaceId: string): readonly string[] => [
  `webhooks:${workspaceId}`,
];

/** What reads a workspace's delivery log again once something was sent. */
export const deliveriesChanged = (workspaceId: string): readonly string[] => [
  `webhook-deliveries:${workspaceId}`,
];

/** An endpoint as the page shows it. */
export type Endpoint = Listing;

/** The endpoints, oldest first. */
export const endpointsOf = (
  view: { readonly endpoints: Readonly<Record<string, Listing>> } | null
): readonly Endpoint[] =>
  Object.values(view?.endpoints ?? {}).toSorted(
    (a, b) =>
      DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt)
  );

/** The workspace's endpoints, live. */
export const endpointsAtom = Atom.family((workspaceId: string) => {
  const key = WorkspaceId.make(workspaceId);

  return liveView({
    follow: Stream.unwrap(
      WebhooksApi.Client.pipe(
        Effect.map((webhooks) =>
          webhooks.Endpoints.watch(key, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => endpointsOf(state))),
    keys: [...endpointsChanged(workspaceId), ...deliveriesChanged(workspaceId)],
    read: WebhooksApi.Client.pipe(
      Effect.flatMap((webhooks) =>
        webhooks.Endpoints.get(key, inWorkspace(workspaceId))
      ),
      Effect.map(endpointsOf)
    ),
  });
});

/**
 * How an endpoint stands beside its listing: since when every delivery
 * failed, and until when its previous secret still signs. Null while
 * nothing is known of it.
 */
export interface Standing {
  readonly failingSince: DateTime.Utc | null;
  readonly previousSecretExpiresAt: DateTime.Utc | null;
}

const standingOf = (
  state: {
    readonly failingSince: DateTime.Utc | null;
    readonly previousSecretExpiresAt: DateTime.Utc | null;
  } | null
): Standing | null =>
  state === null
    ? null
    : {
        failingSince: state.failingSince,
        previousSecretExpiresAt: state.previousSecretExpiresAt,
      };

/** The key of one endpoint's standing: its workspace, then its id. */
export const standingKeyOf = (workspaceId: string, endpointId: string) =>
  JSON.stringify([workspaceId, endpointId]);

const StandingKey = Schema.fromJsonString(
  Schema.Tuple([Schema.String, Schema.String])
);

const decodeStandingKey = Schema.decodeUnknownSync(StandingKey);

/** One endpoint's standing (the `Standing` view), live. */
export const standingAtom = Atom.family((key: string) => {
  const [workspaceId, endpointId] = decodeStandingKey(key);
  const id = EndpointId.make(endpointId);

  return liveView({
    follow: Stream.unwrap(
      WebhooksApi.Client.pipe(
        Effect.map((webhooks) =>
          webhooks.Standing.watch(id, inWorkspace(workspaceId))
        )
      )
    ).pipe(Stream.map(({ state }) => standingOf(state))),
    keys: [...endpointsChanged(workspaceId), ...deliveriesChanged(workspaceId)],
    read: WebhooksApi.Client.pipe(
      Effect.flatMap((webhooks) =>
        webhooks.Standing.get(id, inWorkspace(workspaceId))
      ),
      Effect.map(standingOf)
    ),
  });
});

/** Which deliveries a log shows: each filter left out shows them all. */
export interface LogFilter {
  readonly eventType: Option.Option<EventType>;
  readonly status: Option.Option<LogStatus>;
}

export const anyDelivery: LogFilter = {
  eventType: Option.none(),
  status: Option.none(),
};

const PageKey = Schema.fromJsonString(
  Schema.Struct({
    after: Schema.optionalKey(Schema.String),
    endpointId: Schema.optionalKey(Schema.String),
    status: Schema.optionalKey(LogStatus),
    take: Schema.optionalKey(Schema.Int),
    type: Schema.optionalKey(EventType),
    workspaceId: Schema.String,
  })
);

const decodeKey = Schema.decodeUnknownSync(PageKey);

/**
 * A page's query as a key, so pages asked for twice share their atom: what
 * is left out is not written.
 */
export const pageKeyOf = (
  workspaceId: string,
  endpointId: Option.Option<string>,
  after: Option.Option<string>,
  filter: LogFilter,
  take?: number
): string =>
  JSON.stringify({
    after: Option.getOrUndefined(after),
    endpointId: Option.getOrUndefined(endpointId),
    status: Option.getOrUndefined(filter.status),
    take,
    type: Option.getOrUndefined(filter.eventType),
    workspaceId,
  });

/** Which deliveries a page of the log asks for. */
interface LogQuery {
  endpointId?: EndpointId;
  status?: LogStatus;
  type?: EventType;
}

/**
 * A page of the workspace's delivery log, newest first, as its key says:
 * of one endpoint or all, by status and event type, from a cursor.
 */
export const deliveryPageAtom = Atom.family((key: string) => {
  const { after, endpointId, status, take, type, workspaceId } = decodeKey(key);

  const input: LogQuery = {};

  if (endpointId !== undefined) {
    input.endpointId = EndpointId.make(endpointId);
  }

  if (status !== undefined) {
    input.status = status;
  }

  if (type !== undefined) {
    input.type = type;
  }

  const options: ReturnType<typeof inWorkspace> & {
    after?: string;
    take?: number;
  } = inWorkspace(workspaceId);

  if (after !== undefined) {
    options.after = after;
  }

  if (take !== undefined) {
    options.take = take;
  }

  return domainRuntime
    .atom(
      WebhooksApi.Client.pipe(
        Effect.flatMap((webhooks) => webhooks.List(input, options))
      )
    )
    .pipe(Atom.withReactivity(deliveriesChanged(workspaceId)));
});

interface Target {
  readonly workspaceId: string;
  readonly endpointId: string;
  readonly commandId?: string;
}

const ids = (input: Target) => ({
  endpointId: EndpointId.make(input.endpointId),
  workspaceId: WorkspaceId.make(input.workspaceId),
});

/**
 * Changes what an endpoint is without its headers: whether it is on, or
 * its address, description, events and accounts. A change of headers goes
 * through the server's route, which seals their values.
 */
export const updateEndpoint = domainRuntime.fn(
  (
    input: Target & {
      readonly change: {
        readonly url?: string;
        readonly description?: string;
        readonly eventTypes?: readonly [
          SubscribableType,
          ...SubscribableType[],
        ];
        readonly socialAccountIds?: readonly string[];
        readonly enabled?: boolean;
      };
    }
  ) => {
    const { socialAccountIds, ...rest } = input.change;

    const change: typeof rest & {
      socialAccountIds?: readonly SocialAccountId[];
    } = { ...rest };

    if (socialAccountIds !== undefined) {
      change.socialAccountIds = socialAccountIds.map((id) =>
        SocialAccountId.make(id)
      );
    }

    return WebhooksApi.Client.pipe(
      Effect.flatMap((webhooks) =>
        sendOnce(
          (commandId) =>
            webhooks.UpdateEndpoint(
              { ...ids(input), ...change },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(endpointsChanged(input.workspaceId)));
  }
);

/** Deletes an endpoint and its secrets; its log stays until it expires. */
export const deleteEndpoint = domainRuntime.fn((input: Target) =>
  WebhooksApi.Client.pipe(
    Effect.flatMap((webhooks) =>
      sendOnce(
        (commandId) =>
          webhooks.DeleteEndpoint(ids(input), {
            ...inWorkspace(input.workspaceId),
            commandId,
          }),
        input.commandId
      )
    )
  ).pipe(Reactivity.mutation(endpointsChanged(input.workspaceId)))
);

/**
 * Sends an endpoint a test event: the plain one, or a sample of `type`.
 * The event's id is drawn once per press and kept for the retries.
 */
export const sendTest = domainRuntime.fn(
  (input: Target & { readonly type: Option.Option<SubscribableType> }) => {
    const eventId = EventId.make(`test_${globalThis.crypto.randomUUID()}`);

    return WebhooksApi.Client.pipe(
      Effect.flatMap((webhooks) =>
        sendOnce(
          (commandId) =>
            webhooks.SendTest(
              {
                ...ids(input),
                eventId,
                ...Option.match(input.type, {
                  onNone: () => ({}),
                  onSome: (type) => ({ type }),
                }),
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(deliveriesChanged(input.workspaceId)));
  }
);

/** Sends one delivery's event to its endpoint again, as a new run. */
export const resendDelivery = domainRuntime.fn(
  (input: Target & { readonly deliveryId: string }) =>
    WebhooksApi.Client.pipe(
      Effect.flatMap((webhooks) =>
        sendOnce(
          (commandId) =>
            webhooks.ResendDelivery(
              { ...ids(input), deliveryId: DeliveryId.make(input.deliveryId) },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(deliveriesChanged(input.workspaceId)))
);

/** Sends the named deliveries of one endpoint again, spaced out. */
export const resendDeliveries = domainRuntime.fn(
  (
    input: Target & {
      readonly deliveryIds: readonly [string, ...string[]];
    }
  ) =>
    WebhooksApi.Client.pipe(
      Effect.flatMap((webhooks) =>
        sendOnce(
          (commandId) =>
            webhooks.ResendDeliveries(
              {
                ...ids(input),
                deliveryIds: input.deliveryIds.map((id) => DeliveryId.make(id)),
              },
              { ...inWorkspace(input.workspaceId), commandId }
            ),
          input.commandId
        )
      )
    ).pipe(Reactivity.mutation(deliveriesChanged(input.workspaceId)))
);
