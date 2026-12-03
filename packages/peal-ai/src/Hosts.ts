import type { Mention } from "@alchemy.run/domain/Mention";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { CurrentActor } from "peal-domain-shared/CurrentActor.context";

/**
 * Where a model the agent's prose mentions is hosted: the context its host
 * was built in, with the `Session` middleware a session's calls run
 * through (the server's `AgentSession`, which reads the person's role
 * again on each call) and the `Audited` middleware that records them.
 *
 * Why a context of its own per model: a mention's tools call the model
 * through its in-process client, which reads the hosted model from the one
 * `Model.Internals` service of the context it is built in. A process that
 * mentions two models (publishing and the agent's own) would find only one
 * of them there. Each mention is therefore built in its own model's
 * context (see {@link on}).
 */
export class PublishingHost extends Context.Service<PublishingHost, Context.Context<never>>()(
  "Peal/AI/PublishingHost",
) {}

/** Where the agent model is hosted, as {@link PublishingHost} says for publishing. */
export class AgentHost extends Context.Service<AgentHost, Context.Context<never>>()(
  "Peal/AI/AgentHost",
) {}

/** What a mention of a member a process may mention looks like, read by its well-known key. */
interface Mentioned {
  readonly "~alchemy/AI/Mention": {
    readonly name: string;
    readonly tools: Effect.Effect<ReadonlyArray<never>, never, any>;
    readonly as:
      | ((context: Context.Context<never>) => Effect.Effect<Readonly<Record<string, unknown>>>)
      | undefined;
  };
}

/**
 * The same mention, its tools built in the context the `host` service
 * holds: the model's own host, with what a session's calls run through. A
 * process that mentions it requires `host`, not the model.
 */
export const on = <H>(
  host: Context.Key<H, Context.Context<never>>,
  mention: Mentioned,
): Mention<H, CurrentActor> => {
  const inner = mention["~alchemy/AI/Mention"];
  return {
    "~alchemy/AI/Mention": {
      get name() {
        return inner.name;
      },
      get as() {
        return inner.as;
      },
      tools: Effect.flatMap(Effect.service(host), (context) =>
        Effect.provideContext(inner.tools as Effect.Effect<ReadonlyArray<never>>, context),
      ),
    },
  };
};
