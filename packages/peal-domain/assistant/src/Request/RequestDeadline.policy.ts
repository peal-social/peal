import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { ExpireRequest } from "./ExpireRequest.command.ts";
import { requestLease } from "./Limits.ts";
import { RequestOpened } from "./OpenRequest.command.ts";
import { Request } from "./Request.aggregate.ts";

/**
 * Whenever a request opens, arm its deadline: a request its caller never
 * closes closes by itself, as expired, and frees what it holds. The
 * command id names the request, so a redelivered event arms nothing new.
 */
export class RequestDeadline extends Domain.Policy(
  "RequestDeadline",
  { from: Request, on: [RequestOpened] },
  { description: "Closes a request nobody closed within its lease." },
) {}

export const RequestDeadlineLive = RequestDeadline.toLayer(
  Effect.gen(function* () {
    const requests = yield* Request;

    return Effect.fn(function* ({ source, envelope }) {
      yield* requests.schedule(ExpireRequest.make({ requestId: source.id }), {
        at: DateTime.addDuration(envelope.at, requestLease),
        commandId: `expire:${source.id}`,
      });
    });
  }),
);
