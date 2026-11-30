import * as Domain from "@alchemy.run/domain";
import { Webhooks } from "./Webhooks.model.ts";

/**
 * What other models and the server reach, in process only: `PublishEvent`,
 * which every model's webhook policy sends, and `EraseWebhooks`, which the
 * workspace's erasure sends. It has no middleware, so it must never be
 * served over the network.
 */
export class InternalApi extends Domain.Api(
  "webhooks-internal",
  {
    model: Webhooks,
    commands: ["PublishEvent", "EraseWebhooks"],
    views: [],
    streams: [],
    queries: [],
  },
  { description: "Webhooks as other models reach them, in process: publish an event, erase a workspace." },
) {}
