import * as Domain from "@alchemy.run/domain";
import { Media } from "./Media.model.ts";

/**
 * What the server and the other models reach, in process only: publishing
 * and articles hold and release files and take ready ones to platforms;
 * the workspace's erasure empties its folder; billing and the allowance read
 * a workspace's usage. None of it has middleware but the usage view's, so it
 * must never be served over the network.
 */
export class InternalApi extends Domain.Api(
  "media-internal",
  {
    model: Media,
    commands: ["HoldAsset", "ReleaseAsset", "EraseFolder"],
    views: ["Usage"],
    streams: [],
    queries: ["Delivery"],
  },
  { description: "Files as publishing, articles, erasure and billing reach them, in process." },
) {}
