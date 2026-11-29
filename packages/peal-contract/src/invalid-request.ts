import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

/** How many problems an `InvalidRequest` lists at most. */
export const maxRequestIssues = 20;

export const RequestIssueSchema = Schema.Struct({
  message: Schema.String.annotateKey({
    description: "What was expected at that place, in English.",
  }),
  path: Schema.Array(Schema.Union([Schema.String, Schema.Number])).annotateKey({
    description:
      "Where the problem is: the part of the request that holds it (`path`, `query`, `headers` or `body`), then each field name or array index down to the value.",
  }),
}).annotate({
  description:
    "One thing wrong with a request: where it is, and what was expected there.",
  identifier: "RequestIssue",
});

export type RequestIssue = typeof RequestIssueSchema.Type;

export class InvalidRequest extends Schema.TaggedError<InvalidRequest>()(
  "InvalidRequest",
  {
    ...errorEnvelope,
    field: Schema.optionalKey(Schema.String).annotateKey({
      description:
        "The first problem's place, dotted (`body.targets.0.channelId`), for a client that shows one.",
    }),
    issues: Schema.Array(RequestIssueSchema).annotateKey({
      description: `The problems found, ${String(maxRequestIssues)} at most. Reading a request may stop at its first problem, so fixing what is listed can show more.`,
    }),
  },
  {
    description:
      "The request does not match what the endpoint takes: `issues` lists what was found wrong, each with its place in the request (`path`, `query`, `headers` or `body`, then the field), and `field` names the first. Reading may stop at the first problem. Nothing was done.",
    httpApiStatus: 400,
  }
) {}
