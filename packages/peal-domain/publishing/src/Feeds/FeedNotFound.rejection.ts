import * as Domain from "@alchemy.run/domain";
import { FeedId } from "./Feed.id.ts";

/** The workspace follows no feed with this id: never added, removed, or another workspace's. */
export class FeedNotFound extends Domain.Rejection(
  "FeedNotFound",
  { feedId: FeedId },
  { httpApiStatus: 404, description: "The workspace follows no feed with this id." },
) {}
