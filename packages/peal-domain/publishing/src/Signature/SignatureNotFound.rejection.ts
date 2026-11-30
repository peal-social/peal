import * as Domain from "@alchemy.run/domain";
import { SignatureId } from "./Signature.id.ts";

/** No signature of the caller's workspace has this id: never saved, removed, or another workspace's. */
export class SignatureNotFound extends Domain.Rejection(
  "SignatureNotFound",
  { signatureId: SignatureId },
  { httpApiStatus: 404, description: "No signature of the caller's workspace has this id." },
) {}
