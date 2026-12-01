import { Data, Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { Atom } from "effect/reactivity";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";

import { newCommandId } from "#api/atoms.ts";
import {
  AssistantFailureSchema,
  SuggestionSchema,
  taskOf,
} from "#assistant/suggestion.ts";
import type {
  AssistantAction,
  AssistantFailure,
} from "#assistant/suggestion.ts";

// A writing suggestion, through the server's route over `suggestAs`
// (ai-host: "POST suggestions over suggestAs, member from the session").
// The route is the server's to write; this is the shape the app expects:
//
//   POST /api/assistant/suggestions   (peal-workspace: <workspace id>)
//   { "requestId": "<uuid>", "task": <peal-ai Task>, "text": "…" }
//   200 { "_tag": "text", "text": "…" } | { "_tag": "hashtags", "hashtags": […] }
//   4xx the assistant model's refusal: { "_tag": "QuotaReached", … }
//
// The request id is the counted request's: the same intent asked again
// after a lost answer names the same one, so it is counted once.

/** Where the browser asks for a suggestion. */
export const suggestionsPath = "/api/assistant/suggestions";

/** The assistant refused, or the request failed on the way. */
export class SuggestionFailed extends Data.TaggedError("SuggestionFailed")<{
  readonly failure: AssistantFailure;
}> {}

/** Asks for one suggestion; a refusal is the model's, worded by the preview. */
export const suggestChange = Atom.fn(
  (input: {
    readonly action: AssistantAction;
    readonly requestId?: string;
    readonly text: string;
    readonly workspaceId: string;
  }) =>
    Effect.gen(function* suggest() {
      const client = yield* HttpClient.HttpClient;

      const response = yield* client.execute(
        HttpClientRequest.post(
          `${globalThis.location.origin}${suggestionsPath}`
        ).pipe(
          HttpClientRequest.setHeader(workspaceHeader, input.workspaceId),
          HttpClientRequest.bodyJsonUnsafe({
            requestId: input.requestId ?? newCommandId(),
            task: taskOf(input.action),
            text: input.text,
          })
        )
      );

      const answer: unknown = yield* response.json.pipe(
        Effect.orElseSucceed(() => null)
      );

      if (response.status >= 300) {
        const failure = yield* Schema.decodeUnknownEffect(
          AssistantFailureSchema
        )(answer).pipe(
          Effect.orElseSucceed((): AssistantFailure => ({ _tag: "Unexpected" }))
        );

        return yield* new SuggestionFailed({ failure });
      }

      return yield* Schema.decodeUnknownEffect(SuggestionSchema)(answer);
    }).pipe(
      Effect.catchIf(
        (failure) => !(failure instanceof SuggestionFailed),
        () =>
          Effect.fail(new SuggestionFailed({ failure: { _tag: "Unexpected" } }))
      ),
      Effect.provide(FetchHttpClient.layer)
    )
);
