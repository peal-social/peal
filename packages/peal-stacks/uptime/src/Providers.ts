import * as Docker from "@alchemy.run/docker";
import * as Provider from "alchemy/Provider";
import { Random, RandomProvider } from "alchemy/Random";
import * as Layer from "effect/Layer";

/** Alchemy's random secrets, which no package of this stack's registers. */
export class Providers extends Provider.ProviderCollection<Providers>()("Peal.Uptime") {}

/**
 * Docker's providers, for the containers and their images on the server's
 * engine, and Alchemy's random secret, for the heartbeat tokens.
 */
export const providers = () =>
  Layer.mergeAll(
    Docker.providers(),
    Layer.effect(Providers, Provider.collection([Random])).pipe(Layer.provide(RandomProvider())),
  );
