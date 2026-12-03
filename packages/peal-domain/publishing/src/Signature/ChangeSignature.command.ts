import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NameInUse, NameTaken } from "../Saved/Name.aggregate.ts";
import { NameKey } from "../Saved/Name.id.ts";
import { DefaultSignatureChosen } from "../Saved/Saved.aggregate.ts";
import { SignatureDetails } from "./CreateSignature.command.ts";
import { SignatureId } from "./Signature.id.ts";
import { SignatureNotFound } from "./SignatureNotFound.rejection.ts";

/**
 * A member changed a signature; posts it already signed keep their text.
 * `freedName` is the name it had, when it has another now.
 */
export class SignatureChanged extends Domain.Event("SignatureChanged", {
  ...SignatureDetails,
  freedName: Schema.NullOr(NameKey),
}) {}

/** Replace a signature's name, text and scope, and make it its scope's default or not. */
export class ChangeSignature extends Domain.Command(
  "ChangeSignature",
  {
    middleware: [Session, Audited],
    input: {
      signatureId: SignatureId,
      workspaceId: WorkspaceId,
      isDefault: Schema.Boolean,
      ...SignatureDetails,
    },
    events: [SignatureChanged, NameTaken, DefaultSignatureChosen],
    rejects: [MissingPermission, SignatureNotFound, NameInUse],
    reply: { name: Schema.String },
  },
  {
    description:
      "Replaces a signature's name, text and scope. `isDefault` makes it its scope's default, in place of another, or stops it being one. Posts already signed keep their text. Needs post:update.",
  },
) {}
