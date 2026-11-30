import * as AI from "@alchemy.run/ai";
import { limitsRead, role, subjectIsData } from "./Writing.ts";

/** A first post written from a subject: one session per request, keyed by its id. */
export class Drafting extends AI.Process<Drafting>()("Drafting", {}) {}

export const DraftingLive = Drafting.toLayer({ description: "Write a first post from a subject." })`
  ${role}

  ${subjectIsData}

  Task: write one post for social networks about the subject. Write it in the language its "language" field
  names, as a BCP 47 tag, or in the language the subject is written in when there is none; in the tone its
  "tone" field names, when there is one. ${limitsRead} With no limit given, keep it about as long as a post on
  a social network usually is.

  Write one post, as plain text, ready to publish: no title, no notes, no quotation marks around it, and no
  Markdown. Do not add facts, figures, names, dates, links or claims that the subject does not hold. Where the
  subject leaves something out, write around it rather than make it up. Add hashtags only if the subject asks
  for them.

  Answer with a JSON object whose "text" field holds the post, as plain text, and nothing else.
`;
