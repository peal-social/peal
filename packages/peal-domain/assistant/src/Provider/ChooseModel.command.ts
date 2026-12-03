import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ImpersonationRefused } from "../ImpersonationRefused.rejection.ts";
import { ModelName, ProviderId, Use } from "./Catalogue.ts";

/** The workspace connected no such provider. */
export class ProviderNotConnected extends Domain.Rejection(
  "ProviderNotConnected",
  { provider: ProviderId },
  { httpApiStatus: 409, description: "Connect the provider before choosing it." },
) {}

/** The provider does not offer this use. */
export class UseNotOffered extends Domain.Rejection(
  "UseNotOffered",
  { provider: ProviderId, use: Use },
  { httpApiStatus: 422, description: "This provider does not offer this use." },
) {}

/** Every use but slideshows takes a model. */
export class ModelRequired extends Domain.Rejection(
  "ModelRequired",
  {},
  { httpApiStatus: 422, description: "Name the model for this use." },
) {}

/** The workspace chose a provider and a model for a use. */
export class ModelChosen extends Domain.Event("ModelChosen", {
  use: Use,
  provider: ProviderId,
  model: ModelName,
}) {}

/**
 * Choose which connected provider, and which of its models, a use asks.
 * Once chosen, the use asks the workspace's provider only, never the
 * server's model, and claims nothing of Peal's quota. Slideshows take no
 * model.
 */
export class ChooseModel extends Domain.Command(
  "ChooseModel",
  {
    middleware: [Session, Audited],
    input: {
      workspaceId: WorkspaceId,
      use: Use,
      provider: ProviderId,
      model: Schema.NullOr(ModelName),
    },
    events: [ModelChosen],
    rejects: [
      MissingPermission,
      ImpersonationRefused,
      ProviderNotConnected,
      UseNotOffered,
      ModelRequired,
    ],
  },
  {
    description:
      "Chooses the workspace's own provider and model for one use: text, image, video, speech, transcription or composition. Needs assistant:configure.",
  },
) {}
