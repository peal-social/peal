import * as Domain from "@alchemy.run/domain";
import { ShortCode } from "./ShortLink.id.ts";

/** No short link was issued under this code, or not in the caller's workspace. */
export class ShortLinkNotFound extends Domain.Rejection(
  "ShortLinkNotFound",
  { code: ShortCode },
  { httpApiStatus: 404, description: "No short link was issued under this code for the caller." },
) {}
