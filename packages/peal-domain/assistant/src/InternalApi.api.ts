import * as Domain from "@alchemy.run/domain";
import { Assistant } from "./Assistant.model.ts";

/**
 * What the server reaches in process only: every request to a model opened
 * before it is made and closed after, by the suggestion, image and audio
 * routes and by the agent's language model; and the views its `Terms`
 * middleware and status route read. `OpenRequest` carries the member's
 * session; the rest carry none, so this Api must never be served over the
 * network.
 */
export class InternalApi extends Domain.Api(
  "assistant-internal",
  {
    model: Assistant,
    commands: ["OpenRequest", "CloseRequest"],
    views: ["Choices", "Usage"],
    streams: [],
    queries: [],
  },
  { description: "The assistant's quota as the server reaches it, in process." },
) {}
