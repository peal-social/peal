import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { officerInPerson } from "../Officer.ts";
import { readableUntilOf } from "../Retention.ts";
import {
  AnswerRequest,
  InvalidPeriod,
  RequestAlreadyAnswered,
  RequestAnswered,
} from "./AnswerRequest.command.ts";
import { AnswerCounted, CountAnswer } from "./CountAnswer.command.ts";
import { ExpireRequest, RequestExpired } from "./ExpireRequest.command.ts";
import { RequestId } from "./Request.id.ts";
import { Covers, Subject } from "./Scope.ts";

const Answered = Schema.TaggedStruct("Answered", {
  staffId: Schema.String,
  authority: Schema.String,
  reference: Schema.String,
  legalBasis: Schema.String,
  subject: Subject,
  covers: Covers,
  since: Schema.NullOr(Schema.DateTimeUtc),
  until: Schema.NullOr(Schema.DateTimeUtc),
  answeredAt: Schema.DateTimeUtc,
  /** Null until counted. */
  accounts: Schema.NullOr(Schema.Int),
  /** Null until counted, and when the request did not cover connections. */
  connections: Schema.NullOr(Schema.Int),
  counted: Schema.Boolean,
  expired: Schema.Boolean,
});
export type Answered = typeof Answered.Type;

export const RequestState = Schema.Union([Schema.TaggedStruct("Absent", {}), Answered]);
export type RequestState = typeof RequestState.Type;

const whileAnswered = (s: RequestState, f: (answered: Answered) => Answered): RequestState =>
  s._tag === "Answered" ? f(s) : s;

const epoch = DateTime.makeUnsafe(0);

/**
 * One authority's request and its answer, keyed by the id staff gave it:
 * the record, kept 5 years, that Peal handed over what it keeps for the law,
 * to whom, on what grounds and how much. It never holds what was handed
 * over.
 */
export class Request extends Domain.Aggregate(
  "Request",
  {
    id: RequestId,
    state: RequestState,
    initial: { _tag: "Absent" },
    commands: [AnswerRequest, CountAnswer, ExpireRequest],
    keyOf: (command) => command.requestId,
    decide: {
      AnswerRequest: Effect.fn(function* (s, cmd) {
        const staffId = yield* officerInPerson();
        if (s._tag === "Answered")
          return yield* RequestAlreadyAnswered.make({ requestId: cmd.requestId });
        const since = cmd.since ?? null;
        const until = cmd.until ?? null;
        if (since !== null && until !== null && DateTime.isGreaterThan(since, until))
          return yield* InvalidPeriod.make();

        return [
          RequestAnswered.make({
            staffId,
            authority: cmd.authority,
            reference: cmd.reference,
            legalBasis: cmd.legalBasis,
            subject: cmd.subject,
            covers: cmd.covers,
            since,
            until,
          }),
        ];
      }),
      CountAnswer: (s, cmd) =>
        s._tag === "Answered" && !s.counted
          ? [AnswerCounted.make({ accounts: cmd.accounts, connections: cmd.connections })]
          : [],
      ExpireRequest: (s) => (s._tag === "Answered" && !s.expired ? [RequestExpired.make()] : []),
    },
    evolve: {
      RequestAnswered: (_, e, { at }) => ({
        _tag: "Answered" as const,
        staffId: e.staffId,
        authority: e.authority,
        reference: e.reference,
        legalBasis: e.legalBasis,
        subject: e.subject,
        covers: e.covers,
        since: e.since,
        until: e.until,
        answeredAt: at,
        accounts: null,
        connections: null,
        counted: false,
        expired: false,
      }),
      AnswerCounted: (s, e) =>
        whileAnswered(s, (r) => ({
          ...r,
          accounts: e.accounts,
          connections: e.connections,
          counted: true,
        })),
      RequestExpired: (s) => whileAnswered(s, (r) => ({ ...r, expired: true })),
    },
    reply: {
      AnswerRequest: (s) => {
        const answeredAt = s._tag === "Answered" ? s.answeredAt : epoch;
        return { answeredAt, readableUntil: readableUntilOf(answeredAt) };
      },
    },
  },
  {
    description:
      "One authority's request and the record of its answer: who asked, on what grounds, and how much.",
  },
) {}
