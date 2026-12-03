import * as Domain from "@alchemy.run/domain";

/** A call to the site is under way for the article: whether it made the post is not known yet. */
export class CallInFlight extends Domain.Rejection(
  "CallInFlight",
  {},
  {
    httpApiStatus: 409,
    description: "A call to the site is under way for this article. Try again in a moment.",
  },
) {}
