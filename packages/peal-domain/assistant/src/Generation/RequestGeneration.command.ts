import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ImpersonationRefused } from "../ImpersonationRefused.rejection.ts";
import { Use } from "../Provider/Catalogue.ts";
import { Brief, BriefProblem, Kind } from "./Brief.ts";
import { GenerationId } from "./Generation.id.ts";
import { Standing } from "./Standing.middleware.ts";

/** A generation with this id was asked for already. */
export class GenerationExists extends Domain.Rejection(
  "GenerationExists",
  {},
  { httpApiStatus: 409, description: "A generation with this id was asked for already." },
) {}

/** The brief is refused before anything is asked: a prompt of 1 to 1,000 characters, slides of 2 to 10 seconds, 90 in all. */
export class BriefRejected extends Domain.Rejection(
  "BriefRejected",
  { problem: BriefProblem },
  { httpApiStatus: 422, description: "The brief is refused before anything is asked." },
) {}

/** The workspace chose no provider for this use: videos and slideshows are its own provider's alone. */
export class GenerationUnavailable extends Domain.Rejection(
  "GenerationUnavailable",
  { use: Use },
  { httpApiStatus: 409, description: "Choose the workspace's own provider for this use first." },
) {}

/** One of this kind is on its way in the workspace already. */
export class GenerationBusy extends Domain.Rejection(
  "GenerationBusy",
  { generationId: GenerationId },
  {
    httpApiStatus: 409,
    description: "One of this kind is on its way in the workspace. Wait for it to end.",
  },
) {}

/** The workspace asked for as many of this kind as a day allows. */
export class GenerationsExhausted extends Domain.Rejection(
  "GenerationsExhausted",
  { limit: Schema.Int, resetsAt: Schema.DateTimeUtc },
  { httpApiStatus: 429, description: "The workspace asked for as many of these as a day allows." },
) {}

/** A slideshow on a server that bills needs a payment method on the customer. */
export class PaymentMethodRequired extends Domain.Rejection(
  "PaymentMethodRequired",
  {},
  { httpApiStatus: 402, description: "Add a payment method to the workspace's billing first." },
) {}

/**
 * A member asked for a generation. The brief (the prompt, the captions, the
 * edit) is kept only while the generation is on its way, and erased from
 * this event once it ends.
 */
export class GenerationRequested extends Domain.Event("GenerationRequested", {
  workspaceId: WorkspaceId,
  requestedBy: UserId,
  brief: Brief,
}) {}

/** A generation took the workspace's place for its kind, and one of the day's. */
export class GenerationAdmitted extends Domain.Event("GenerationAdmitted", {
  generationId: GenerationId,
  kind: Kind,
  day: CalendarDay,
}) {}

/**
 * Ask for a video, or a slideshow, made by the workspace's own provider.
 * Nothing is metered; one of each kind is on its way at a time, 20 a day.
 * Whether the files it names are ready, and whether the workspace has room
 * for what comes back, are checked when it runs: it then fails, and says
 * why.
 */
export class RequestGeneration extends Domain.Command(
  "RequestGeneration",
  {
    middleware: [Session, Audited, Standing],
    input: { generationId: GenerationId, workspaceId: WorkspaceId, brief: Brief },
    events: [GenerationRequested, GenerationAdmitted],
    rejects: [
      MissingPermission,
      ImpersonationRefused,
      GenerationExists,
      BriefRejected,
      GenerationUnavailable,
      GenerationBusy,
      GenerationsExhausted,
      PaymentMethodRequired,
    ],
    reply: { status: Schema.Literals(["queued"]) },
  },
  {
    description:
      "Asks the workspace's own provider for a video from a prompt, or composes a slideshow from the workspace's images, captions and voice-over. It runs in the background; read its progress. Needs assistant:use and media:upload.",
  },
) {}
