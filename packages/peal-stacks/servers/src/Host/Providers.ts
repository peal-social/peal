import * as Provider from "alchemy/Provider";
import * as Layer from "effect/Layer";
import { Configuration, ConfigurationProvider } from "./Configuration.ts";

export class Providers extends Provider.ProviderCollection<Providers>()("Peal.Host") {}

/**
 * The provider of Peal's own over SSH: the configuration of a server Peal
 * does not create. It needs no credential of its own: the operator's
 * `ssh` signs in with the operator's keys.
 */
export const providers = () =>
  Layer.effect(Providers, Provider.collection([Configuration])).pipe(
    Layer.provide(ConfigurationProvider()),
  );
