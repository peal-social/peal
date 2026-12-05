import * as Domain from "@alchemy.run/domain";
import { Ads } from "./Ads.model.ts";

/**
 * What the server itself reaches, in process only: connecting an account a
 * member picked from their connection's listing, recording what the
 * network says of it, and the view the network's adapter reads to make a
 * boost. Its commands carry no session, so it must never be served over
 * the network.
 */
export class InternalApi extends Domain.Api(
  "ads-internal",
  {
    model: Ads,
    commands: [
      "RecordSignIn",
      "RejectToken",
      "ConnectAdAccount",
      "RecordAccountFacts",
      "AdjustCommitment",
    ],
    views: ["Placing"],
    streams: [],
    queries: [],
  },
  { description: "Ads as the server's sign-in, reads and network adapters reach it, in process." },
) {}
