import { Retry as ResendRetry } from "@distilled.cloud/resend/Retry";
import { CredentialsStoreLive } from "alchemy/Auth/Credentials";
import { ProfileStoreLive } from "alchemy/Auth/Profile";
import * as DeployRetry from "alchemy/DeployRetry";
import * as Provider from "alchemy/Provider";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import { ApiKey, ApiKeyProvider } from "./ApiKey.ts";
import { ResendAuth } from "./AuthProvider.ts";
import * as Credentials from "./Credentials.ts";
import { Domain, DomainProvider } from "./Domain.ts";

export class Providers extends Provider.ProviderCollection<Providers>()("Resend") {}

/**
 * Resend's providers, with the full-access key of the Alchemy profile that
 * deploys (`alchemy profile edit --add Resend`), or `RESEND_API_KEY` in
 * CI. A `Credentials` provided from outside wins.
 */
export const providers = () =>
  Layer.effect(Providers, Provider.collection([Domain, ApiKey])).pipe(
    Layer.provide(Layer.mergeAll(DomainProvider(), ApiKeyProvider())),
    Layer.provideMerge(Layer.succeed(ResendRetry, DeployRetry.policy)),
    Layer.provideMerge(Credentials.providedOrDefault()),
    Layer.provideMerge(FetchHttpClient.layer),
    Layer.provideMerge(ResendAuth),
    Layer.provideMerge(ProfileStoreLive),
    Layer.provideMerge(CredentialsStoreLive),
    Layer.orDie,
  );
