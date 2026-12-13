import * as Effect from "effect/Effect";
import { Drafting } from "./Drafting.process.ts";
import { Hashtagging } from "./Hashtagging.process.ts";
import { Rewriting } from "./Rewriting.process.ts";
import { Shortening } from "./Shortening.process.ts";
import { letterOf, suggestionOf, type Task } from "./Suggestion.ts";
import { CurrentAiTask } from "./Telemetry.ts";
import { Translating } from "./Translating.process.ts";

type WritingProcess =
  | typeof Rewriting
  | typeof Shortening
  | typeof Translating
  | typeof Hashtagging
  | typeof Drafting;

const processByTask: Readonly<Record<Task["_tag"], WritingProcess>> = {
  rewrite: Rewriting,
  shorten: Shortening,
  translate: Translating,
  hashtags: Hashtagging,
  write: Drafting,
};

/** The process that does a task. */
const processOf = (task: Task): WritingProcess => processByTask[task._tag];

/**
 * Ask the task's process for a suggestion on `text`, and check its answer
 * before anyone sees it: one session keyed by the request's id, sent one
 * message under that id, so a request sent again is answered once. What
 * the session's rounds cost is counted where its model answers (the
 * server's `Rounds`), not here.
 */
export const suggest = Effect.fn("Peal.AI.suggest")(function* (
  requestId: string,
  task: Task,
  text: string,
) {
  const writing = yield* processOf(task);
  const reply = yield* writing
    .get(requestId)
    .prompt(letterOf(requestId, task, text), { requestId })
    .pipe(Effect.provideService(CurrentAiTask, task._tag));
  return yield* Effect.fromResult(suggestionOf(task, reply.text));
});
