import * as Domain from "@alchemy.run/domain";
import { KeyId } from "../Key/Key.id.ts";

/** No partner key has this id. */
export class PartnerKeyNotFound extends Domain.Rejection(
  "PartnerKeyNotFound",
  { keyId: KeyId },
  { httpApiStatus: 404, description: "No partner key has this id." },
) {}
