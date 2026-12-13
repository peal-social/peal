import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { Session } from "peal-domain-shared/Session.middleware";
import { NotOfficer } from "../NotOfficer.rejection.ts";
import { Officer } from "../Officer.middleware.ts";
import { officerInPerson } from "../Officer.ts";
import { answerWindow, readableUntilOf } from "../Retention.ts";
import { Disclosure, disclosureReader } from "./Disclosure.ts";
import { Request } from "./Request.aggregate.ts";
import { RequestId } from "./Request.id.ts";

/** No request was answered under this id by the caller. */
export class RequestNotFound extends Domain.Rejection(
  "RequestNotFound",
  { requestId: RequestId },
  { httpApiStatus: 404, description: "No request was answered under this id by the caller." },
) {}

/** The time to read this answer is over: what it covered stays where it is, and is read again only on a new request. */
export class AnswerClosed extends Domain.Rejection(
  "AnswerClosed",
  { requestId: RequestId },
  {
    httpApiStatus: 410,
    description: "The time to read this answer is over. A new request gets a new answer.",
  },
) {}

/**
 * What an answered request hands over, to the officer who answered it, for
 * a short while after: the closed accounts the subject names and the
 * connections it reaches, each only as far as the request covers it.
 */
export class Answer extends Domain.Query(
  "Answer",
  {
    input: { requestId: RequestId },
    success: Disclosure,
    middleware: [Session, Officer],
    rejects: [NotOfficer, RequestNotFound, AnswerClosed],
  },
  {
    description: `Hands over what an answered request covers: the closed accounts its subject names (identity, identifiers, payments) and the connections it reaches, as Peal kept them when it was answered. Only the officer who answered, in their own session, for ${answerWindow.hours} hours after; every reading is of an answer already recorded.`,
  },
) {}

export const AnswerLive = Answer.toLayer(
  Effect.gen(function* () {
    const requests = yield* Request;
    const read = yield* disclosureReader;

    return Effect.fn(function* ({ requestId }) {
      const staffId = yield* officerInPerson();
      const request = yield* requests.get(requestId);
      if (request._tag !== "Answered" || request.staffId !== staffId)
        return yield* RequestNotFound.make({ requestId });
      const now = yield* DateTime.now;
      if (DateTime.isGreaterThanOrEqualTo(now, readableUntilOf(request.answeredAt))) {
        return yield* AnswerClosed.make({ requestId });
      }
      return yield* read(requestId, request, now);
    });
  }),
);
