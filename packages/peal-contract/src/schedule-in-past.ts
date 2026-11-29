import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class ScheduleInPast extends Schema.TaggedError<ScheduleInPast>()(
  "ScheduleInPast",
  { ...errorEnvelope },
  {
    description:
      "The time asked for has passed. A time up to a minute ago publishes now.",
    httpApiStatus: 422,
  }
) {}
