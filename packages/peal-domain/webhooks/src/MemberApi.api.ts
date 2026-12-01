import * as Domain from "@alchemy.run/domain";
import { Webhooks } from "./Webhooks.model.ts";

/** What a workspace's members, their API keys and agents reach. */
export class MemberApi extends Domain.Api(
  "webhooks",
  {
    model: Webhooks,
    commands: [
      "CreateEndpoint",
      "UpdateEndpoint",
      "DeleteEndpoint",
      "RotateSecret",
      "SendTest",
      "ResendDelivery",
      "ResendDeliveries",
    ],
    views: ["Endpoints", "Standing"],
    streams: [],
    queries: ["List"],
  },
  { description: "A workspace's webhook endpoints, their tests, and the log of their deliveries." },
) {}
