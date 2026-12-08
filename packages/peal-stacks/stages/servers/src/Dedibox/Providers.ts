import { Credentials } from "@distilled.cloud/scaleway/Credentials";
import { CredentialsStoreLive } from "alchemy/Auth/Credentials";
import { ProfileStoreLive } from "alchemy/Auth/Profile";
import { lazyCredentials } from "alchemy/Auth/Resolve";
import * as Provider from "alchemy/Provider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import {
  SCALEWAY_AUTH_PROVIDER_NAME,
  ScalewayAuth,
  type ScalewayResolvedCredentials,
} from "./AuthProvider.ts";
import { ReverseDns, ReverseDnsProvider } from "./ReverseDns.ts";
import { Server, ServerProvider } from "./Server.ts";
import { ServerTags, ServerTagsProvider } from "./ServerTags.ts";
import { SshKey, SshKeyProvider } from "./SshKey.ts";

export class Providers extends Provider.ProviderCollection<Providers>()("Peal.Dedibox") {}

/**
 * The hosting company's key, resolved when an operation first runs, not when
 * the providers are built: a plan of another stack, or a test, never asks
 * for it. It comes from the Alchemy profile (`Scaleway`, `AuthProvider.ts`),
 * or from `SCW_SECRET_KEY` in the environment, which wins; never from Git.
 */
const LazyCredentials = Layer.effect(
  Credentials,
  lazyCredentials<ScalewayResolvedCredentials>()(SCALEWAY_AUTH_PROVIDER_NAME, (resolved) => ({
    secretKey: resolved.secretKey,
    region: "fr-par",
    zone: resolved.zone,
    ...(resolved.apiUrl === undefined ? {} : { apiUrl: resolved.apiUrl }),
  })).pipe(Effect.map(Effect.orDie)),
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
    Layer.provide(
      Layer.mergeAll(
        ServerProvider(),
        ServerTagsProvider(),
        ReverseDnsProvider(),
        SshKeyProvider(),
      ),
    ),
    Layer.provideMerge(LazyCredentials),
    Layer.provideMerge(ScalewayAuth),
    Layer.provideMerge(ProfileStoreLive),
    Layer.provideMerge(CredentialsStoreLive),
    Layer.provideMerge(FetchHttpClient.layer),
    Layer.orDie,
  );
