import { Schema } from "effect";

// Apart from `#auth/account-facts.ts`, which reads the request's cookies on
// the server: a client component decodes a kept choice with this schema.

/** The person's choice about the web app's measurement, and when they made it. */
export const MeasurementChoiceSchema = Schema.Struct({
  choice: Schema.Literals(["granted", "refused"]),
  decidedAt: Schema.String,
});

export type StandingChoice = typeof MeasurementChoiceSchema.Type;
