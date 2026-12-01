import * as Docker from "@alchemy.run/docker";
import { adopt } from "alchemy/AdoptPolicy";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import { Stack } from "alchemy/Stack";
import * as Output from "alchemy/Output";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { Settings } from "./Settings.ts";

export { onServer } from "./Settings.ts";

/**
 * @deprecated The current context, whatever the stage: a server's stage
 * would put the resource on the operator's machine. Use `yield* Engine`.
 * Kept until `peal-stacks/app/src/Grafana.ts` (another owner's file) moves.
 */
export const onEngine: { readonly context?: never } = {};

/**
 * The server's SSH address as the Servers stack gives it
 * (`ssh://ops@<address>`), which the App stack provides on a server's
 * stage; `PEAL_DOCKER_HOST` wins over it, for SSH through the tunnel once
 * port 22 is closed.
 */
export const ServerHost = Context.Reference<Output.Output<string> | undefined>("peal/Docker/ServerHost", {
  defaultValue: () => undefined,
});

/** The Docker CLI context a server's stage makes, by name. */
export const contextNameOf = (stack: { readonly stage: string }): string => `peal-${stack.stage}`;

/** The `context` prop of a resource on the stage's engine, or none for the current one. */
export type OnEngine = { readonly context: Docker.Context } | { readonly context?: never };

/**
 * The props that put an image, a volume, a container or the pool on the
 * stage's engine: nothing on a developer's machine (the Docker CLI's
 * current context), or the server's `Docker.Context` over SSH.
 *
 * The server's address is a secret setting, `PEAL_DOCKER_HOST`, read at
 * deploy from the operator's environment and never from Git:
 * `ssh://ops@<host>`, where `<host>` is the tunnel's SSH host name with
 * the operator's `~/.ssh/config` carrying the `cloudflared access ssh`
 * proxy command, or the address the Servers stack gives while port 22 is
 * open. Docker refuses a password in the URL; SSH signs in with the
 * operator's keys (`alchemy.run/docker/engines-and-contexts`).
 *
 * Passing the context resource, not its name, orders every resource on the
 * engine after the context exists.
 */
export const Engine = Effect.gen(function* () {
  const settings = yield* Settings;
  if (settings.engine === "current") return {} as OnEngine;
  const stack = yield* Stack;
  const { stage } = stack;
  const configured = yield* Config.option(Config.String("PEAL_DOCKER_HOST"));
  const fromStack = yield* ServerHost;
  const host =
    configured._tag === "Some"
      ? configured.value
      : (fromStack ??
        (yield* Effect.die(new Error(`The ${stage} stage needs PEAL_DOCKER_HOST, or the Servers stack's address.`))));
  const context = yield* Docker.Context("Server", {
    name: contextNameOf(stack),
    docker: typeof host === "string" ? `host=${host}` : host.pipe(Output.map((address) => `host=${address}`)),
    description: `Peal's ${stage} server`,
  });
  return { context } as OnEngine;
});

/**
 * The one-node swarm on that engine, which every service and network takes
 * as its `context`.
 *
 * On a developer's machine the engine is shared by every stage, and a swarm
 * is the engine's: a stage creates it if it is not there, adopts it if
 * another stage did, and leaves it in place when it is destroyed, since a
 * `docker swarm leave --force` would stop every other stage's services. On
 * a server of Peal's the stage owns its swarm. A self-hoster's stage adopts
 * the swarm their engine has, as a developer's does, and leaves it too.
 */
export const Swarm = Effect.gen(function* () {
  const engine = yield* Engine;
  const settings = yield* Settings;
  const swarm = Docker.Swarm("Swarm", engine);
  return settings.kind === "local" || settings.kind === "self-host"
    ? yield* swarm.pipe(adopt(true), RemovalPolicy.retain())
    : yield* swarm;
});
