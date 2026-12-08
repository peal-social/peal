import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Docker from "@alchemy.run/docker";
import * as Provider from "alchemy/Provider";
import { Random, RandomProvider } from "alchemy/Random";
import * as Layer from "effect/Layer";
import { SteadyBuilds } from "peal-server/Docker/SteadyBuild";

/** Alchemy's random secrets, which no package of this stack's registers. */
export class Providers extends Provider.ProviderCollection<Providers>()("Peal.Uptime") {}

/**
 * Docker's providers, for the containers and their images on the server's
 * engine, and Alchemy's random secret, for the heartbeat tokens.
 * SteadyBuilds, as the App stack has: every build without BuildKit's default
 * attestations, whose build time gave the three images a new id at each
 * plan, so every plan showed them and their containers to update though
 * nothing had changed (2026-12-01).
 */
export const providers = () =>
  Layer.mergeAll(
    Cloudflare.providers(),
    Docker.providers(),
    Layer.effect(Providers, Provider.collection([Random])).pipe(Layer.provide(RandomProvider())),
    SteadyBuilds,
  );
