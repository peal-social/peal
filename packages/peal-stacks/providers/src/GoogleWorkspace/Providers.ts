import * as Endpoint from "@distilled.cloud/gcp/Endpoint";
import { Retry as GcpRetry } from "@distilled.cloud/gcp/Retry";
import { CredentialsStoreLive } from "alchemy/Auth/Credentials";
import { ProfileStoreLive } from "alchemy/Auth/Profile";
import * as DeployRetry from "alchemy/DeployRetry";
import * as Provider from "alchemy/Provider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { GoogleWorkspaceAuth } from "./AuthProvider.ts";
import * as Credentials from "./Credentials.ts";
import { GmailFilter, GmailFilterProvider } from "./GmailFilter.ts";
import { GmailForwarding, GmailForwardingProvider } from "./GmailForwarding.ts";
import { GmailLabel, GmailLabelProvider } from "./GmailLabel.ts";
import { UserAlias, UserAliasProvider } from "./UserAlias.ts";

export class Providers extends Provider.ProviderCollection<Providers>()("GoogleWorkspace") {}

const endpointOrEnv = () =>
  Endpoint.Endpoint.pipe(
    Effect.serviceOption,
    Effect.map((provided) =>
      Option.isSome(provided)
        ? Layer.succeed(Endpoint.Endpoint, provided.value)
        : Endpoint.fromEnv(),
    ),
    Layer.unwrap,
  );

/**
 * Google Workspace & Gmail providers, using the service account key and
 * delegated subject from the Alchemy profile (`alchemy profile edit --add
 * GoogleWorkspace`) or `GOOGLE_WORKSPACE_SERVICE_ACCOUNT_JSON` /
 * `GOOGLE_WORKSPACE_SUBJECT`. A `Credentials` layer provided from outside
 * (e.g. `fromAuthorizedUser` for a personal `@gmail.com` mailbox, or
 * `fromAccessToken` in tests) wins.
 */
export const providers = () =>
  Layer.effect(
    Providers,
    Provider.collection([UserAlias, GmailForwarding, GmailLabel, GmailFilter]),
  ).pipe(
    Layer.provide(
      Layer.mergeAll(
        UserAliasProvider(),
        GmailForwardingProvider(),
        GmailLabelProvider(),
        GmailFilterProvider(),
      ),
    ),
    Layer.provideMerge(Layer.succeed(GcpRetry, DeployRetry.policy)),
    Layer.provideMerge(Credentials.providedOrDefault()),
    Layer.provideMerge(endpointOrEnv()),
    Layer.provideMerge(FetchHttpClient.layer),
    Layer.provideMerge(GoogleWorkspaceAuth),
    Layer.provideMerge(ProfileStoreLive),
    Layer.provideMerge(CredentialsStoreLive),
    Layer.orDie,
  );
