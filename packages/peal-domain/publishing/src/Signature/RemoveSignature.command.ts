import * as Domain from "@alchemy.run/domain";
import { Audited } from "peal-domain-shared/Audit.middleware";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { Session } from "peal-domain-shared/Session.middleware";
import { NameKey } from "../Saved/Name.id.ts";
import { SignatureId } from "./Signature.id.ts";
import { SignatureNotFound } from "./SignatureNotFound.rejection.ts";

/**
 * A member removed a signature. `SignatureTidying` lets its name go and
 * stops counting it, which also ends its being a default.
 */
export class SignatureRemoved extends Domain.Event("SignatureRemoved", { freedName: NameKey }) {}

/** Remove a signature. Posts it signed keep their text. */
export class RemoveSignature extends Domain.Command(
  "RemoveSignature",
  {
    middleware: [Session, Audited],
    input: { signatureId: SignatureId },
    events: [SignatureRemoved],
    rejects: [MissingPermission, SignatureNotFound],
  },
  { description: "Removes a signature. Posts it signed keep their text. Needs post:update." },
) {}
