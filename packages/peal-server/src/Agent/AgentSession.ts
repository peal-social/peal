import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Actor } from "peal-domain-shared/Actor";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { type Session, Unauthorized } from "peal-domain-shared/Session.middleware";
import { WorkspaceNotFound } from "peal-domain-shared/WorkspaceNotFound.rejection";
import { agentMember } from "./Acting.ts";

/**
 * The header `@alchemy.run/domain`'s mentions carry what a session acts as
 * under, as the session was started (`RequestContext.capture`): the one
 * way a middleware that runs where the process runs can read it.
 * Alchemy's own name, not exported by the package (see the report).
 */
const actingHeader = "x-alchemy-acting";

const Stored = Schema.fromJsonString(Schema.Struct({ "Peal/CurrentActor": Actor }));
const storedOf = Schema.decodeUnknownOption(Stored);

/**
 * The `Session` middleware for the agent's sessions, in place of the
 * server's (which reads a cookie or a key a session does not have): who the
 * session was started as, a member under the `Agent` credential, with what
 * their role holds at this call, read again from the access model each
 * time. A person who left the workspace is `WorkspaceNotFound` from that
 * call on; a session started as anything else is `Unauthorized`.
 */
export class AgentSession extends Context.Service<AgentSession, Session["Service"]>()(
  "Peal/Agent/AgentSession",
) {}

export const AgentSessionLive = Layer.effect(
  AgentSession,
  Effect.gen(function* () {
    const context = yield* Effect.context<Domain.Api.ClientKey<"access-internal">>();

    return AgentSession.of((effect, { headers }) =>
      Effect.gen(function* () {
        const stored = storedOf(headers[actingHeader]);
        if (Option.isNone(stored)) return yield* Unauthorized.make();
        const actor = stored.value["Peal/CurrentActor"];
        if (actor._tag !== "Member" || actor.via?._tag !== "Agent")
          return yield* Unauthorized.make();
        const now = yield* agentMember(
          actor.workspaceId,
          actor.userId,
          actor.via.conversationId,
        ).pipe(Effect.provide(context));
        if (Option.isNone(now)) return yield* WorkspaceNotFound.make();
        return yield* Effect.provideService(effect, CurrentActor, now.value);
      }),
    );
  }),
);
