import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/**
 * What every message Peal sends a session opens with, as one JSON object:
 * whose work it is. The agent's messages name their conversation, a
 * writing task's its request. The server's language model wrapper reads it
 * from a round's first message to count the round to that person, and the
 * agent reads the conversation's id, workspace and desk from it to call
 * its tools. It names nobody's credential: who a session acts as is kept
 * with the session, never in what the model reads.
 */
export const Letter = Schema.Union([
  Schema.Struct({ conversationId: Schema.String }),
  Schema.Struct({ requestId: Schema.String }),
]);
export type Letter = typeof Letter.Type;

const decodeLetter = Schema.decodeUnknownOption(Schema.fromJsonString(Letter));

/** The key a round is counted under: `conversation:<id>` or `request:<id>`, read from a message's text. */
export const ownerOf = (text: string): Option.Option<string> =>
  Option.map(decodeLetter(text), (letter) =>
    "conversationId" in letter
      ? `conversation:${letter.conversationId}`
      : `request:${letter.requestId}`,
  );
