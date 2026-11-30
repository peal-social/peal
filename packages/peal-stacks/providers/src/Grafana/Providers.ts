import * as Provider from "alchemy/Provider";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import { DataSource, DataSourceProvider } from "./DataSource.ts";

export class Providers extends Provider.ProviderCollection<Providers>()("Grafana") {}

/**
 * Grafana's providers. Each resource names its Grafana instance in its
 * props (`GrafanaConnection`), so no credentials are configured here.
 */
export const providers = () =>
  Layer.effect(Providers, Provider.collection([DataSource])).pipe(
    Layer.provide(DataSourceProvider()),
    Layer.provideMerge(FetchHttpClient.layer),
  );
