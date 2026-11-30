import * as Docker from "@alchemy.run/docker";
import { adopt } from "alchemy/AdoptPolicy";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import { Stack } from "alchemy/Stack";
import * as Effect from "effect/Effect";

/**
 * The stages that run on a server of their own. Every other stage (a
 * developer's, a worktree's, a test's) runs on this machine's engine, which
 * they all share.
 */
export const serverStages: ReadonlyArray<string> = ["sandbox", "production"];

/** Whether the current stage runs on a server of its own. */
export const onServer = Effect.gen(function* () {
  const stack = yield* Stack;
  return serverStages.includes(stack.stage);
});

/**
 * The Docker CLI context of the engine every resource lands on, by name:
 * `undefined` for the CLI's current context. A server's stage changes this
 * one thing, to the name of a `Docker.Context` over SSH declared in
 * `Swarm` below (`alchemy.run/docker/engines-and-contexts`, "One target for
 * dev, another for production"):
 *
 * ```ts
 * yield* Docker.Context("Server", { name: "peal-<stage>", docker: "host=ssh://deploy@…" });
 * ```
 *
 * Images, volumes and the pool take the engine by this name; services and
 * networks take the swarm itself, which also orders them after it.
 */
export const contextName: string | undefined = undefined;

/** The props that put an image, a volume or a pool on the engine. */
export const onEngine: { readonly context?: string } = contextName === undefined ? {} : { context: contextName };

/**
 * The one-node swarm on that engine, which every service and network takes
 * as its `context`.
 *
 * On this machine the engine is shared by every stage, and a swarm is the
 * engine's: a stage creates it if it is not there, adopts it if another
 * stage did, and leaves it in place when it is destroyed, since a
 * `docker swarm leave --force` would stop every other stage's services. On
 * a server the stage owns its swarm.
 */
export const Swarm = Effect.gen(function* () {
  const swarm = Docker.Swarm("Swarm", onEngine);
  return (yield* onServer) ? yield* swarm : yield* swarm.pipe(adopt(true), RemovalPolicy.retain());
});
