import * as Domain from "@alchemy.run/domain";
import { TagId } from "./Tag.id.ts";

/** No tag of the caller's workspace has this id: never saved, removed, or another workspace's. */
export class TagNotFound extends Domain.Rejection(
  "TagNotFound",
  { tagId: TagId },
  { httpApiStatus: 404, description: "No tag of the caller's workspace has this id." },
) {}
