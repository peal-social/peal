import * as Domain from "@alchemy.run/domain";
import { ShortCode } from "./Link.id.ts";

/** No short link was created under this code, or not in the caller's workspace. */
export class LinkNotFound extends Domain.Rejection(
  "LinkNotFound",
  { code: ShortCode },
  { httpApiStatus: 404, description: "No short link was created under this code for the caller." },
) {}
