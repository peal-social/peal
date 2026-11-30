import * as Domain from "@alchemy.run/domain";
import { Review } from "./Review.aggregate.ts";

/** Removes a review's history: the replies written to it, their texts and authors. */
export class DropReview extends Domain.Rewrite(
  "DropReview",
  { of: Review, delete: true },
  { description: "Removes a review's history: its replies, their texts and authors." },
) {}
