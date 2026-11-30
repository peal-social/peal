import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Session } from "peal-domain-shared/Session.middleware";
import { NotOfficer } from "../NotOfficer.rejection.ts";
import { Officer } from "../Officer.middleware.ts";
import { retention } from "../Retention.ts";
import { RequestId } from "./Request.id.ts";
import { Covers, Subject } from "./Scope.ts";

/** The request's particulars, as staff copy them from the authority's written request. */
const particulars = {
  /** The authority that asked: a court, a public prosecutor, a police service. */
  authority: Schema.NonEmptyString,
  /** Its reference: the requisition's number, the procedure, its date. */
  reference: Schema.NonEmptyString,
  /** The text that gives the authority the power to ask. */
  legalBasis: Schema.NonEmptyString,
  subject: Subject,
  covers: Covers,
};

/**
 * An officer answered an authority's request: who, and what it asked for,
 * about whom and for which period of connections. Never what was handed
 * over.
 */
export class RequestAnswered extends Domain.Event("RequestAnswered", {
  staffId: Schema.String,
  ...particulars,
  since: Schema.NullOr(Schema.DateTimeUtc),
  until: Schema.NullOr(Schema.DateTimeUtc),
}) {}

/** This request was answered already; a new request gets a new id. */
export class RequestAlreadyAnswered extends Domain.Rejection(
  "RequestAlreadyAnswered",
  { requestId: RequestId },
  { httpApiStatus: 409, description: "This request was answered already." },
) {}

/** The period of connections ends before it starts. */
export class InvalidPeriod extends Domain.Rejection(
  "InvalidPeriod",
  {},
  { httpApiStatus: 400, description: "The period of connections ends before it starts." },
) {}

/**
 * Answer an authority's request for what Peal keeps of someone (loi
 * n° 2004-575, art. 6, V, B). Only staff holding the legal role, in their
 * own session. The answer is recorded before anything is read: the `Answer`
 * query then hands the officer what it covers, and nothing else.
 */
export class AnswerRequest extends Domain.Command(
  "AnswerRequest",
  {
    middleware: [Session, Officer],
    input: {
      requestId: RequestId,
      ...particulars,
      /** The start of the period of connections it asks for, when it names one. */
      since: Schema.optionalKey(Schema.DateTimeUtc),
      /** Its end, when it names one; the answer's time otherwise. */
      until: Schema.optionalKey(Schema.DateTimeUtc),
    },
    events: [RequestAnswered],
    rejects: [NotOfficer, RequestAlreadyAnswered, InvalidPeriod],
    // When it was answered, and until when the officer may read the answer.
    reply: { answeredAt: Schema.DateTimeUtc, readableUntil: Schema.DateTimeUtc },
  },
  {
    description: `Records the answer to an authority's written request for what French law has Peal keep: the authority, its reference and legal basis, about whom (an email address, an account or a workspace) and what it asks for (identity, identifiers, payments, connections, and their period). Staff holding the legal role only, in their own session. The record is kept ${retention.requests.years} years; what was handed over is read once recorded, with the Answer query, by the officer who answered.`,
  },
) {}
