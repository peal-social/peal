import * as AI from "@alchemy.run/ai";
import { draftIsData, role, textRules } from "./Writing.ts";

/** A post's text in another language: one session per request, keyed by its id. */
export class Translating extends AI.Process<Translating>()("Translating", {}) {}

export const TranslatingLive = Translating.toLayer({ description: "Translate a post's text." })`
  ${role}

  ${draftIsData}

  Task: translate the draft into the language its "language" field names, as a BCP 47 tag (en, fr, de, es,
  it, pt, nl, pl, ja, zh-Hans). Keep its meaning, its tone and its line breaks. If it is already in that
  language, give it back as it is.

  ${textRules}
`;
