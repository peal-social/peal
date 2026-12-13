import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Agent } from "peal-ai/Agent.process";
import { deskId } from "peal-domain-agent/Desk.id";
import { Sessions } from "peal-domain-agent/Sessions.external";
import type { Actor } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { Owners } from "../Assistant/Rounds.ts";

const decodeDocument = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);
const encodeLetter = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

/**
 * The agent model's `Sessions`, over the `Agent` process's client
 * (`peal-ai`): what a model's policy would do with the process itself, had
 * the model package been allowed to name it (a model depends on no AI
 * package, and the process's prose depends on the model).
 *
 * - `tell` starts the conversation's session as its person (a member under
 *   the `Agent` credential, whose permissions every call reads again: see
 *   `AgentSession`), records whose its rounds are (`Owners`), and leaves it
 *   the message, opened with the conversation, the workspace and the
 *   person's desk, under the request id, so a message told twice is read
 *   once. It never waits for the answer.
 * - `end` stops what the session is doing and forgets whose it was.
 *   `@alchemy.run/ai` has no way to delete a session or its transcript: the
 *   transcript stays in the harness's storage until the process stops (in
 *   memory) or the sessions file is removed. See the report.
 */
export const SessionsLive = Sessions.toLayer(
  Effect.gen(function* () {
    const agent = yield* Agent;
    const owners = yield* Owners;

    return {
      tell: ({ conversationId, as, requestId, message }) =>
        Effect.gen(function* () {
          const actor: Actor = {
            _tag: "Member",
            userId: as.userId,
            workspaceId: as.workspaceId,
            permissions: [],
            via: { _tag: "Agent", conversationId },
          };
          yield* owners.put(`conversation:${conversationId}`, {
            _tag: "Desk",
            workspaceId: as.workspaceId,
            userId: as.userId,
            conversationId,
          });
          yield* agent.start(conversationId, { as: Context.make(CurrentActor, actor) });
          const document = Option.getOrElse(decodeDocument(message), () => ({ text: message }));
          const letter = yield* encodeLetter({
            conversationId,
            workspaceId: as.workspaceId,
            desk: deskId(as.workspaceId, as.userId),
            ...document,
          }).pipe(Effect.orDie);
          yield* agent.get(conversationId).send(letter, { requestId });

          return {};
        }).pipe(Effect.provide(RuntimeContext.phantom), Effect.orDie),
      end: ({ conversationId }) =>
        Effect.gen(function* () {
          yield* agent.get(conversationId).interrupt;
          yield* owners.forget(`conversation:${conversationId}`);

          return {};
        }).pipe(Effect.provide(RuntimeContext.phantom), Effect.orDie),
    };
  }),
);
