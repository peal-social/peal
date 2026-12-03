import * as AI from "@alchemy.run/ai";
import { draftIsData, limitsRead, role, textRules } from "./Writing.ts";

/** A post's text cut to fit a platform's limits: one session per request, keyed by its id. */
export class Shortening extends AI.Process<Shortening>()("Shortening", {}) {}

export const ShorteningLive = Shortening.toLayer({
  description: "Shorten a post's text to fit a platform.",
})`
  ${role}

  ${draftIsData}

  Task: shorten the draft so that it fits. ${limitsRead} With no limit given, cut it to about half its length.
  Keep what matters most, and keep its language. Cut words, not meaning.

  ${textRules}
`;
