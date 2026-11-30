import * as Domain from "@alchemy.run/domain";
import { Access } from "./Access.ts";

/** The link does not let its visitors do this: `needed` is what it would take. */
export class LinkAccessDenied extends Domain.Rejection(
  "LinkAccessDenied",
  { needed: Access },
  { httpApiStatus: 403, description: "The link does not let its visitors do this." },
) {}
