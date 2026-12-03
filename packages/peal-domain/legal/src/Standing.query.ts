import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Session } from "peal-domain-shared/Session.middleware";
import { NotOfficer } from "./NotOfficer.rejection.ts";
import { Officer } from "./Officer.middleware.ts";
import { officerInPerson } from "./Officer.ts";

/** Whether the caller answers authorities' requests, so the staff console shows the way to. */
export class Standing extends Domain.Query(
  "Standing",
  {
    success: Schema.Struct({ staffId: Schema.String }),
    middleware: [Session, Officer],
    rejects: [NotOfficer],
  },
  {
    description:
      "Answers for staff holding the legal role, who handle authorities' requests, with their staff id; anyone else finds nothing there.",
  },
) {}

export const StandingLive = Standing.toLayer(
  Effect.succeed(
    Effect.fn(function* () {
      return { staffId: yield* officerInPerson() };
    }),
  ),
);
