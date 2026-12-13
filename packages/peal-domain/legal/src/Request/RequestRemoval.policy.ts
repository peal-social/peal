import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { DropRequest } from "./DropRequest.rewrite.ts";
import { RequestExpired } from "./ExpireRequest.command.ts";
import { Request } from "./Request.aggregate.ts";

/**
 * Whenever the record of an answer expires, remove it: its events, its
 * state and, through `RequestLedger`'s `rewrite` handler, its row in the
 * list. The rewrite id names the request, so a redelivered event rewrites
 * once.
 */
export class RequestRemoval extends Domain.Policy(
  "RequestRemoval",
  { from: Request, on: [RequestExpired] },
  {
    description:
      "Removes the record of an answer to an authority's request once its five years are over.",
  },
) {}

export const RequestRemovalLive = RequestRemoval.toLayer(
  Effect.gen(function* () {
    const requests = yield* Request;

    return Effect.fn(function* ({ source }) {
      yield* requests
        .rewrite(source, DropRequest.make(), { rewriteId: `drop:${source.id}` })
        .pipe(Effect.orDie);
    });
  }),
);
