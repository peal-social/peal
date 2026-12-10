import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";

// What the agent wrote in a conversation. The agent model keeps the
// person's messages and the changes asked for (`Details`); the agent's own
// answers are its session's transcript, which the server reads beside the
// model (`packages/peal-server/src/Agent/Routes.ts`):
//
//   GET /api/agent/conversations/<conversationId>/transcript?after=<seq>
//   peal-workspace: <workspaceId>
//   200 { status: "idle" | "working",
//         messages: [{ role: "agent", text, seq } | { role: "person", seq }],
//         next? }
//
// The session keeps no time per item: `seq` orders them, and each of the
// person's messages the session received is a mark without its text, so
// the page places each answer after the message it followed. `next` is the
// `after` of the next page. A 404 is a conversation the session has not
// started yet (or one gone): no answer yet.

/** One of the agent's answers, in the session's order. */
export const AgentMessageSchema = Schema.Struct({
  role: Schema.Literal("agent"),
  seq: Schema.Int,
  text: Schema.String,
});

/** Where one of the person's messages reached the session. */
export const PersonMarkSchema = Schema.Struct({
  role: Schema.Literal("person"),
  seq: Schema.Int,
});

/** One item of the session's transcript. */
export const TranscriptMessageSchema = Schema.Union([AgentMessageSchema, PersonMarkSchema]);

export type TranscriptMessage = typeof TranscriptMessageSchema.Type;

/** A conversation's transcript: whether its session works, and what it wrote. */
export const TranscriptSchema = Schema.Struct({
  messages: Schema.Array(TranscriptMessageSchema),
  status: Schema.Literals(["idle", "working"]),
});

export type Transcript = typeof TranscriptSchema.Type;

/** One page of the transcript, as the server answers it. */
export const TranscriptPageSchema = Schema.Struct({
  messages: Schema.Array(TranscriptMessageSchema),
  next: Schema.optionalKey(Schema.Int),
  status: Schema.Literals(["idle", "working"]),
});

/** The most pages one read follows, so a session that keeps writing cannot hold it. */
export const pagesRead = 20;

/** A conversation the session has written nothing in yet. */
export const noTranscript: Transcript = { messages: [], status: "idle" };

/** Where the app reads a conversation's transcript, on its own origin, from after `after`. */
export const transcriptPath = (conversationId: string, after = 0): string =>
  `/api/agent/conversations/${encodeURIComponent(conversationId)}/transcript${after > 0 ? `?after=${after}` : ""}`;

const decodePage = Schema.decodeUnknownEffect(TranscriptPageSchema);

/** A transcript the server refused or could not be read. */
export class TranscriptUnread extends Schema.TaggedError<
  TranscriptUnread,
  { readonly brand: unique symbol }
>()("TranscriptUnread", {
  status: Schema.NullOr(Schema.Finite),
}) {}

/**
 * Reads a conversation's transcript in the browser, as its person, every
 * page of it: none yet for a 404, the server's answers decoded otherwise.
 */
export const readTranscript = (workspaceId: string, conversationId: string) =>
  Effect.gen(function* read() {
    const client = yield* HttpClient.HttpClient;

    const page = (after: number) =>
      Effect.gen(function* readPage() {
        const response = yield* client
          .execute(
            HttpClientRequest.get(
              `${globalThis.location.origin}${transcriptPath(conversationId, after)}`,
            ).pipe(HttpClientRequest.setHeader(workspaceHeader, workspaceId)),
          )
          .pipe(Effect.mapError(() => new TranscriptUnread({ status: null })));

        if (response.status === 404) {
          return null;
        }

        if (response.status !== 200) {
          return yield* new TranscriptUnread({ status: response.status });
        }

        const body = yield* response.json.pipe(
          Effect.mapError(() => new TranscriptUnread({ status: response.status })),
        );

        return yield* decodePage(body).pipe(
          Effect.mapError(() => new TranscriptUnread({ status: response.status })),
        );
      });

    const first = yield* page(0);

    if (first === null) {
      return noTranscript;
    }

    const messages = [...first.messages];
    let { next, status } = first;

    for (let pages = 1; pages < pagesRead && next !== undefined; pages += 1) {
      const more = yield* page(next);

      if (more === null) {
        break;
      }

      messages.push(...more.messages);
      ({ next, status } = more);
    }

    return { messages, status } satisfies Transcript;
  }).pipe(Effect.provide(FetchHttpClient.layer));
