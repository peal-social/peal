import * as AI from "@alchemy.run/ai";
import { maxHashtags } from "./Suggestion.ts";
import { draftIsData, role } from "./Writing.ts";

/** Hashtags for a post, to add to it: one session per request, keyed by its id. */
export class Hashtagging extends AI.Process<Hashtagging>()("Hashtagging", {}) {}

export const HashtaggingLive = Hashtagging.toLayer({ description: "Suggest hashtags for a post." })`
  ${role}

  ${draftIsData}

  Task: suggest hashtags for the draft that people on social networks follow or search for. Write them in the
  draft's language, and leave out the hashtags the draft already has.

  Answer with a JSON object whose "hashtags" field lists between 3 and ${String(maxHashtags)} hashtags, and nothing
  else. Write each hashtag as # followed by letters, numbers or underscores, with no spaces or punctuation.
`;
