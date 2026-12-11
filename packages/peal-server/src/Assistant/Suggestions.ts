import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { suggest } from "peal-ai/Suggest";
import type { Task } from "peal-ai/Suggestion";
import type { Actor } from "peal-domain-shared/Actor";
import { Owners } from "./Rounds.ts";

/** The assistant refused the request (quota, no model, busy, permission): its rejection, as the route answers it. */
export class SuggestionRefused extends Schema.TaggedError<
  SuggestionRefused,
  { readonly brand: unique symbol }
>()("SuggestionRefused", {
  refusal: Schema.StructWithRest(Schema.Struct({ _tag: Schema.String }), [
    Schema.Record(Schema.String, Schema.Unknown),
  ]),
}) {}

/**
 * A writing suggestion for `actor`, the member the route judged: the
 * request is theirs (`Owners`), so the round its session asks of the
 * `Writer` is counted to them; then the task's process is asked and its
 * answer checked (`peal-ai/Suggest`). A refusal of the assistant met by
 * the round is the answer, whatever the session said after it.
 *
 * What the route that serves it needs (not mounted: `Http.ts` is the
 * wiring's): the member's session, `assistant:use` (checked by
 * `OpenRequest`), a request id of the caller's, and the task's limits from
 * publishing's `PostText` rules for `shorten` and `write`.
 */
export const suggestAs = Effect.fn("Peal.Assistant.suggest")(function* (
  actor: Actor,
  requestId: string,
  task: Task,
  text: string,
) {
  const owners = yield* Owners;
  const key = `request:${requestId}`;
  yield* owners.put(key, { _tag: "Member", actor });
  const exit = yield* Effect.exit(
    suggest(requestId, task, text).pipe(Effect.provide(RuntimeContext.phantom)),
  );
  const refusal = yield* owners.take(key);
  yield* owners.forget(key);
  if (Option.isSome(refusal)) return yield* new SuggestionRefused({ refusal: refusal.value });
  return yield* exit;
});
