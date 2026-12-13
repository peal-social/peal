import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { staffOnly } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "../Endpoint/Endpoint.id.ts";
import { DeliveryIndex, LogStatus, parseCursor, Row } from "./DeliveryIndex.ts";
import { DeliveryLog } from "./DeliveryLog.projection.ts";
import { defaultPageSize, InvalidCursor, maxPageSize } from "./List.query.ts";

/**
 * A delivery as the server's staff see it: the member's row without what
 * the receiver answered (each attempt keeps its status code, or why no
 * answer came, never the excerpt), which is the receiver's own text.
 */
export const withoutExcerpts = (row: Row): Row => ({
  ...row,
  attempts: row.attempts.map((attempt) =>
    attempt.outcome._tag === "Answered"
      ? { ...attempt, outcome: { ...attempt.outcome, excerpt: null } }
      : attempt,
  ),
});

/** A workspace's deliveries, newest first, as the server's staff read them when a workspace asks for help. */
export class Deliveries extends Domain.Query(
  "Deliveries",
  {
    input: {
      workspaceId: WorkspaceId,
      /** Only one endpoint's. */
      endpointId: Schema.optionalKey(EndpointId),
      /** Only those pending, succeeded or failed. */
      status: Schema.optionalKey(LogStatus),
    },
    success: Row,
    paged: true,
    waitsFor: [DeliveryLog],
    middleware: [Session],
    rejects: [StaffOnly, InvalidCursor],
  },
  {
    description:
      "Lists a workspace's webhook deliveries, newest first, as the server's staff see them: the event each sent to which endpoint, every attempt with its time, duration and status code (or why no answer came), and whether it is pending, succeeded or failed. Never what the receiver answered. Staff only.",
  },
) {}

export const DeliveriesLive = Deliveries.toLayer(
  Effect.gen(function* () {
    const index = yield* DeliveryIndex;

    return Effect.fn(function* (input, page) {
      yield* staffOnly();
      const after = page.after === undefined ? Option.none() : parseCursor(page.after);
      if (page.after !== undefined && Option.isNone(after)) return yield* InvalidCursor.make();
      const found = yield* index.page(
        input.workspaceId,
        {
          endpointId: Option.fromUndefinedOr(input.endpointId),
          type: Option.none(),
          status: Option.fromUndefinedOr(input.status),
          resourceId: Option.none(),
        },
        { after, take: page.take },
      );

      return { entries: found.entries.map(withoutExcerpts), cursor: found.cursor };
    });
  }),
  { take: { default: defaultPageSize, max: maxPageSize } },
);
