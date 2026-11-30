import * as Domain from "@alchemy.run/domain";
import { Articles } from "./Articles.model.ts";

/**
 * What the server itself reaches, in process only: the sites' adapters read
 * what to send, media's deletions take a file off the articles that may
 * still be sent, and a workspace's erasure deletes its articles. It has no
 * middleware, so it must never be served over the network.
 */
export class InternalApi extends Domain.Api(
  "articles-internal",
  {
    model: Articles,
    commands: ["ForgetAsset", "EraseArticle"],
    views: ["Outgoing"],
    streams: [],
    queries: [],
  },
  { description: "Articles as the server reaches them, in process: what to send, files deleted, erasure." },
) {}
