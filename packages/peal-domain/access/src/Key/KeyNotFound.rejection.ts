import * as Domain from "@alchemy.run/domain";
import { KeyId } from "./Key.id.ts";

/** No API key has this id. */
export class KeyNotFound extends Domain.Rejection(
  "KeyNotFound",
  { keyId: KeyId },
  { httpApiStatus: 404, description: "No API key has this id." },
) {}
