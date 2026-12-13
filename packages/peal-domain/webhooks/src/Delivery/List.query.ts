import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { EndpointId } from "../Endpoint/Endpoint.id.ts";
import { EventType } from "../Event/Catalogue.ts";
import { readWebhooks } from "../Permissions.ts";
import { DeliveryIndex, LogStatus, parseCursor, Row } from "./DeliveryIndex.ts";
import { DeliveryLog } from "./DeliveryLog.projection.ts";

/** How many deliveries a page holds, unless `take` says otherwise, and at most. */
export const defaultPageSize = 30;
export const maxPageSize = 100;

/** `after` is no cursor this log gave. */
export class InvalidCursor extends Domain.Rejection(
  "InvalidCursor",
  {},
  {
    httpApiStatus: 400,
    description: "The cursor is not one this log gave. Start again from the first page.",
  },
) {}

/** The caller's workspace's deliveries, newest first. */
export class List extends Domain.Query(
  "List",
  {
    input: {
      /** Only one endpoint's. */
      endpointId: Schema.optionalKey(EndpointId),
      /** Only one event type's. */
      type: Schema.optionalKey(EventType),
      /** Only those pending, succeeded or failed. */
      status: Schema.optionalKey(LogStatus),
      /** Only those about one resource (a post, a social account, a file). */
      resourceId: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(256))),
    },
    success: Row,
    paged: true,
    waitsFor: [DeliveryLog],
    middleware: [Session],
    rejects: [MissingPermission, InvalidCursor],
  },
  {
    description:
      "Lists the caller's workspace's webhook deliveries, newest first: the event each sent to which endpoint, every attempt with its time, duration and the receiver's status code (or why no answer came), and whether it is pending, succeeded or failed. A delivery stays 30 days after its last run started. Needs webhooks:read.",
  },
) {}

/** A member with webhooks:read reads their own workspace's log, and no other's. */
export const ListLive = List.toLayer(
  Effect.gen(function* () {
    const index = yield* DeliveryIndex;

    return Effect.fn(function* (input, page) {
      const actor = yield* memberWith(readWebhooks);
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* InvalidCursor.make();
      return yield* index.page(
        actor.workspaceId,
        {
          endpointId: Option.fromUndefinedOr(input.endpointId),
          type: Option.fromUndefinedOr(input.type),
          status: Option.fromUndefinedOr(input.status),
          resourceId: Option.fromUndefinedOr(input.resourceId),
        },
        { after, take: page.take },
      );
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
