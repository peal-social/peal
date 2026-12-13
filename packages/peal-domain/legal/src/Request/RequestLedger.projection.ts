import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { RequestAnswered } from "./AnswerRequest.command.ts";
import { AnswerCounted } from "./CountAnswer.command.ts";
import { Request } from "./Request.aggregate.ts";
import { RequestId } from "./Request.id.ts";
import { RequestIndex } from "./RequestIndex.ts";

/** Every answer's record, one row each, in the index outside the model. */
export class RequestLedger extends Domain.Projection(
  "RequestLedger",
  { from: [Request], key: Request, on: [RequestAnswered, AnswerCounted] },
  { description: "The records of the answers to authorities' requests, for the staff's list." },
) {}

/**
 * Writes each record once and its counts when they come, and deletes the
 * row when the record is removed: `DropRequest` reaches this projection, so
 * it needs the `rewrite` handler.
 */
export const RequestLedgerLive = RequestLedger.toLayer(
  Effect.gen(function* () {
    const index = yield* RequestIndex;

    return {
      write: Effect.fn(function* (batch) {
        for (const { key, event, envelope } of batch) {
          const requestId = RequestId.make(key.id);
          if (event._tag === "AnswerCounted") {
            yield* index.count(requestId, {
              accounts: event.accounts,
              connections: event.connections,
            });
            continue;
          }
          yield* index.put({
            requestId,
            answeredAt: envelope.at,
            staffId: event.staffId,
            authority: event.authority,
            reference: event.reference,
            legalBasis: event.legalBasis,
            subject: event.subject,
            covers: event.covers,
            since: event.since,
            until: event.until,
            accounts: null,
            connections: null,
          });
        }
      }),
      rewrite: Effect.fn(function* (batch) {
        for (const { key, after } of batch)
          if (after === undefined) yield* index.remove(RequestId.make(key.id));
      }),
    };
  }),
);
