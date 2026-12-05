import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { PlatformName } from "../Rules/PlatformName.ts";

/**
 * One or more of the post's target platforms disallow automated evergreen
 * reposts of identical content (currently YouTube and TikTok).
 */
export class RecyclingPlatformNotSupported extends Domain.Rejection(
  "RecyclingPlatformNotSupported",
  {
    postId: PostId,
    platforms: Schema.Array(PlatformName),
  },
  {
    httpApiStatus: 422,
    description:
      "Evergreen recycling is not supported on one or more of the post's target platforms (youtube, tiktok).",
  },
) {}
