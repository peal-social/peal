import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { requestTermOf } from "../Retention.ts";
import { RequestAnswered } from "./AnswerRequest.command.ts";
import { ExpireRequest } from "./ExpireRequest.command.ts";
import { Request } from "./Request.aggregate.ts";
import { RequestId } from "./Request.id.ts";

/**
 * Whenever a request is answered, arm the end of its record, five years on.
 * The command id names the request, so a redelivered event arms nothing new.
 */
export class RequestTerm extends Domain.Policy(
  "RequestTerm",
  { from: Request, on: [RequestAnswered] },
  {
    description:
      "Schedules the end of the record of an answer to an authority's request, five years on.",
  },
) {}

export const RequestTermLive = RequestTerm.toLayer(
  Effect.gen(function* () {
    const requests = yield* Request;

    return Effect.fn(function* ({ source }) {
      const request = yield* requests.get(source);
      if (request._tag !== "Answered") return;
      const requestId = RequestId.make(source.id);
      yield* requests.schedule(ExpireRequest.make({ requestId }), {
        at: requestTermOf(request.answeredAt),
        commandId: `expire:${requestId}`,
      });
    });
  }),
);
