import * as AI from "@alchemy.run/ai";
import { draftIsData, role, textRules } from "./Writing.ts";

/** A post's text again, in another tone: one session per request, keyed by its id. */
export class Rewriting extends AI.Process<Rewriting>()("Rewriting", {}) {}

export const RewritingLive = Rewriting.toLayer({
  description: "Rewrite a post's text in another tone.",
})`
  ${role}

  ${draftIsData}

  Task: rewrite the draft in the tone its "tone" field names (professional, friendly, casual, enthusiastic or
  witty). Keep its meaning, its language and about its length.

  ${textRules}
`;
