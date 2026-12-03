import * as Domain from "@alchemy.run/domain";
import { Webhooks } from "./Webhooks.model.ts";

/**
 * What the server's staff read of a workspace's webhooks when it asks for
 * help: its endpoints by host and status, and its deliveries without what
 * the receivers answered. Nothing to change: a member manages their own.
 */
export class StaffApi extends Domain.Api(
  "webhooks-staff",
  {
    model: Webhooks,
    commands: [],
    views: ["Oversight"],
    streams: [],
    queries: ["Deliveries"],
  },
  {
    description: "A workspace's webhook endpoints and deliveries, as the server's staff read them.",
  },
) {}
