import * as Domain from "@alchemy.run/domain";
import { AdAccountId } from "./AdAccount.id.ts";

/** The workspace has no such ad account connected. */
export class AdAccountNotFound extends Domain.Rejection(
  "AdAccountNotFound",
  { adAccountId: AdAccountId },
  { httpApiStatus: 404, description: "The workspace has no such ad account connected." },
) {}
