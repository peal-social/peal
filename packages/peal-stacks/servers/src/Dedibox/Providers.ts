import { Credentials } from "@distilled.cloud/scaleway/Credentials";
import * as Provider from "alchemy/Provider";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import { ReverseDns, ReverseDnsProvider } from "./ReverseDns.ts";
import { Server, ServerProvider } from "./Server.ts";
import { ServerTags, ServerTagsProvider } from "./ServerTags.ts";
import { SshKey, SshKeyProvider } from "./SshKey.ts";

export class Providers extends Provider.ProviderCollection<Providers>()("Peal.Dedibox") {}

/**
 * The hosting company's key, read when an operation first runs, not when
 * the providers are built: a plan of another stack, or a test, never asks
 * for it. `SCW_SECRET_KEY` comes from the stack's secret sources (the
 * operator's environment), never from Git; `SCW_DEFAULT_ZONE` and
 * `SCW_API_URL` as the SDK reads them.
 */
const LazyCredentials = Layer.succeed(
  Credentials,
  Effect.gen(function* () {
    const secretKey = yield* Config.Redacted("SCW_SECRET_KEY");
    const zone = yield* Config.String("SCW_DEFAULT_ZONE").pipe(Config.withDefault("fr-par-1"));
    const apiUrl = yield* Config.option(Config.String("SCW_API_URL"));
    return {
      secretKey,
      region: "fr-par",
      zone,
      ...(apiUrl._tag === "Some" ? { apiUrl: apiUrl.value } : {}),
    };
  }).pipe(Effect.orDie),
);

/**
 * The providers of Peal's own over `@distilled.cloud/scaleway`'s Dedibox
 * API, for what that API changes on a running dedicated server without a
 * reinstall or a reboot: its tags and its address's reverse DNS; the
 * administrators' SSH keys an install authorizes (the project's IAM keys);
 * and the lookup of the server itself.
 */
export const providers = () =>
  Layer.effect(Providers, Provider.collection([Server, ServerTags, ReverseDns, SshKey])).pipe(
    Layer.provide(Layer.mergeAll(ServerProvider(), ServerTagsProvider(), ReverseDnsProvider(), SshKeyProvider())),
    Layer.provideMerge(LazyCredentials),
    Layer.provideMerge(FetchHttpClient.layer),
  );
