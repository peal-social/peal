import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { RequestAnswered } from "./AnswerRequest.command.ts";
import { CountAnswer } from "./CountAnswer.command.ts";
import { disclosureReader } from "./Disclosure.ts";
import { Request } from "./Request.aggregate.ts";
import { RequestId } from "./Request.id.ts";

/**
 * Whenever a request is answered, count what its answer holds and keep the
 * counts with its record, so the record says how much was handed over
 * without holding any of it. It reads as the `Answer` query does. The
 * command id names the request, so a redelivered event counts once.
 */
export class AnswerCount extends Domain.Policy(
  "AnswerCount",
  { from: Request, on: [RequestAnswered] },
  {
    description:
      "Counts the closed accounts and connections an answer holds, and keeps the counts with its record.",
  },
) {}

export const AnswerCountLive = AnswerCount.toLayer(
  Effect.gen(function* () {
    const requests = yield* Request;
    const read = yield* disclosureReader;

    return Effect.fn(function* ({ source }) {
      const request = yield* requests.get(source);
      if (request._tag !== "Answered" || request.counted) return;
      const requestId = RequestId.make(source.id);
      const now = yield* DateTime.now;
      const disclosure = yield* read(requestId, request, now);
      yield* requests
        .send(
          CountAnswer.make({
            requestId,
            accounts: disclosure.accounts.length,
            connections: disclosure.connections === null ? null : disclosure.connections.length,
          }),
          { commandId: `count:${requestId}` },
        )
        .pipe(
          // An earlier run counted this answer: the first count stands.
          Effect.catchTag("CommandIdReused", () => Effect.void),
        );
    });
  }),
);
