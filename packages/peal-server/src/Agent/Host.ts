import * as AI from "@alchemy.run/ai";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AgentLive } from "peal-ai/Agent.process";
import { DraftingLive } from "peal-ai/Drafting.process";
import { HarnessLive } from "peal-ai/Harness";
import { HashtaggingLive } from "peal-ai/Hashtagging.process";
import { AgentHost, PublishingHost } from "peal-ai/Hosts";
import { Writer, writerOptions } from "peal-ai/Models";
import { RewritingLive } from "peal-ai/Rewriting.process";
import { ShorteningLive } from "peal-ai/Shortening.process";
import { TranslatingLive } from "peal-ai/Translating.process";
import { Agent, AgentHandlers } from "peal-domain-agent/Agent.model";
import { grants as agentGrants } from "peal-domain-agent/Grants";
import { InternalApi as AgentInternalApi } from "peal-domain-agent/InternalApi.api";
import { MemberApi as AgentApi } from "peal-domain-agent/MemberApi.api";
import { Session } from "peal-domain-shared/Session.middleware";
import { RoundsLive, ServerWriterLive } from "../Assistant/Rounds.ts";
import { ServerModelsFromConfig } from "../Assistant/ServerModels.ts";
import { AgentSession, AgentSessionLive } from "./AgentSession.ts";
import { ChangesLive } from "./ChangesLive.ts";
import { SessionsLive } from "./SessionsLive.ts";

/** The Api the agent's routes serve, to the web app alone (never MCP or the command line). */
export const agentApis = { member: AgentApi } as const;

export { agentGrants };

/**
 * A host's context, with the agent's `Session` in place of the server's:
 * what a session's mentions of that model run in (`peal-ai/Hosts`).
 */
const asSeenBySessions = <H>(key: Context.Key<H, Context.Context<never>>) =>
  Layer.effect(
    key,
    Effect.gen(function* () {
      const context = yield* Effect.context<never>();
      const session = yield* AgentSession;

      return Context.add(context, Session, session) as Context.Context<never>;
    }),
  );

/**
 * What the processes' sessions run on in the server: the Pi harness
 * (`peal-ai/Harness`, its conversations in memory or a sessions file), on
 * the `Writer` backed by `Rounds`, which counts each round as a request of
 * the assistant and asks the server's model or the workspace's own.
 */
export const ServerHarness = HarnessLive.pipe(
  Layer.provide(
    Writer.layer(RoundsLive, writerOptions).pipe(
      Layer.provide(ServerWriterLive),
      Layer.provide(ServerModelsFromConfig),
    ),
  ),
);

/**
 * The agent model and Peal's processes, hosted together.
 *
 * - The agent model behind the server's `Session` and `Audited`
 *   (`member`), with its ports: `Sessions` over the `Agent` process,
 *   `Changes` over publishing's member Api in process.
 * - The processes (the agent and the five writing tasks) on `harness`,
 *   in this process's memory (`AI.MemorySessions`): `@alchemy.run/ai` hosts
 *   sessions on Effect Cluster entities, but no harness keeps a
 *   conversation in an entity's storage yet (see `peal-ai/Harness`).
 * - Each model the agent's prose mentions is reached in its own host's
 *   context, with `AgentSession` as its `Session` (`peal-ai/Hosts`).
 *
 * `access` gives access's internal client, `publishing` publishing's host
 * (as `hostPeal` builds it), `assistant` the assistant's host context and
 * the `Writer`'s needs (`hostAssistant`'s `host`, `keys`, `owners`, and
 * `billing`'s and `access`'s clients). `harness` is {@link ServerHarness}
 * in the server; a test gives a harness on a scripted model.
 */
export const hostAgent = <MS, EM, RM, SS, ES, RS, AS, EA, RA, PS, EP, RP, HS, EH, RH>(
  member: Layer.Layer<MS, EM, RM>,
  shared: Layer.Layer<SS, ES, RS>,
  access: Layer.Layer<AS, EA, RA>,
  publishing: Layer.Layer<PS, EP, RP>,
  harness: Layer.Layer<HS, EH, RH>,
) => {
  const agentSession = AgentSessionLive.pipe(Layer.provide(access));
  const core = member.pipe(
    Layer.provideMerge(Agent.layer(AgentHandlers)),
    Layer.provide(Layer.mergeAll(SessionsLive, ChangesLive)),
    Layer.provide(
      asSeenBySessions(PublishingHost).pipe(
        Layer.provide(Layer.mergeAll(publishing, agentSession)),
      ),
    ),
    Layer.provide(access),
    Layer.provide(shared),
  );
  const hosts = Layer.mergeAll(
    asSeenBySessions(PublishingHost).pipe(Layer.provide(Layer.mergeAll(publishing, agentSession))),
    asSeenBySessions(AgentHost).pipe(Layer.provide(Layer.mergeAll(core, agentSession))),
  );
  const processes = AI.MemorySessions(
    Layer.mergeAll(
      AgentLive,
      RewritingLive,
      ShorteningLive,
      TranslatingLive,
      HashtaggingLive,
      DraftingLive,
    ).pipe(Layer.provide(hosts), Layer.provide(harness)),
  );
  const agent = core.pipe(Layer.provideMerge(processes));
  const clients = AgentApi.layerClientInProcess.pipe(Layer.provide(agent));
  /** The internal client, for the erasures alone (`src/Access/ErasureLive.ts`). */
  const internal = AgentInternalApi.layerClientInProcess.pipe(Layer.provide(agent));
  return { agent, clients, internal };
};
