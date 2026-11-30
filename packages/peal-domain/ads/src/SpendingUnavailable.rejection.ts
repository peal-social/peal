import * as Domain from "@alchemy.run/domain";
import { Network } from "./Network.ts";

/**
 * This server does not spend on the network: its operator did not turn
 * spending on for it, or the network is read only (Google Ads).
 */
export class SpendingUnavailable extends Domain.Rejection(
  "SpendingUnavailable",
  { network: Network },
  { httpApiStatus: 409, description: "This server does not spend on this ad network." },
) {}
