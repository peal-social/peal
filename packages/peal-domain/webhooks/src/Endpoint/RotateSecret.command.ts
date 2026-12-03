import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { EndpointId } from "./Endpoint.id.ts";
import { EndpointNotFound } from "./EndpointNotFound.rejection.ts";
import { Listing } from "./Listing.ts";
import { Secret, SecretId } from "./Secret.ts";

/** The endpoint signs with a new secret; the one before signs beside it until `secret.previous.until`. */
export class SecretRotated extends Domain.Event("SecretRotated", { secret: Secret }) {}

/**
 * Replace an endpoint's signing secret with one the sender drew, sealed
 * and shows once, as `CreateEndpoint`'s. The old secret signs beside the
 * new one for a day, so the receiver changes its own without missing a
 * delivery. Needs webhooks:manage.
 */
export class RotateSecret extends Domain.Command(
  "RotateSecret",
  {
    middleware: [Session, Audited],
    input: { endpointId: EndpointId, workspaceId: WorkspaceId, secretId: SecretId },
    events: [SecretRotated],
    rejects: [MissingPermission, EndpointNotFound],
    // The handles of the secrets the endpoint now holds, which the store keeps: never a secret.
    reply: { endpoint: Schema.NullOr(Listing), secretIds: Schema.Array(SecretId) },
  },
  {
    description:
      "Replaces an endpoint's signing secret, shown once. The old one still signs beside it for 24 hours. Needs webhooks:manage.",
  },
) {}
