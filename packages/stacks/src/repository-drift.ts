import * as GitHub from "@alchemy.run/github";
import { deepEqual } from "alchemy/Diff";
import * as Provider from "alchemy/Provider";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Schema from "effect/Schema";

type RepositoryProvider = Provider.ProviderService<GitHub.Repository>;

const LiveRepository = Schema.Struct({
  archived: Schema.Boolean,
  description: Schema.NullOr(Schema.String),
  has_issues: Schema.Boolean,
  has_projects: Schema.Boolean,
  has_wiki: Schema.Boolean,
  homepage: Schema.NullOr(Schema.String),
  topics: Schema.Array(Schema.String),
  visibility: Schema.String,
});

const sortTopics = Array.sort(Order.String);

const declaredSettings = (props: GitHub.RepositoryProps) => ({
  archived: props.archived ?? false,
  description: props.description,
  hasIssues: props.hasIssues,
  hasProjects: props.hasProjects,
  hasWiki: props.hasWiki,
  homepage: props.homepage,
  topics: props.topics && sortTopics(props.topics),
  visibility: props.visibility,
});

const readLiveSettings = Effect.fn(function* (repoId: number) {
  const credentials = yield* yield* GitHub.Credentials;
  const client = (yield* HttpClient.HttpClient).pipe(
    HttpClient.filterStatusOk,
    HttpClient.retryTransient({ times: 3 }),
  );
  const repository = yield* HttpClientRequest.get(
    `${credentials.apiBaseUrl}/repositories/${String(repoId)}`,
  ).pipe(
    HttpClientRequest.bearerToken(credentials.token),
    HttpClientRequest.setHeader("User-Agent", credentials.userAgent),
    client.execute,
    Effect.flatMap(HttpClientResponse.schemaBodyJson(LiveRepository)),
  );

  return {
    archived: repository.archived,
    description: repository.description,
    hasIssues: repository.has_issues,
    hasProjects: repository.has_projects,
    hasWiki: repository.has_wiki,
    homepage: repository.homepage,
    topics: sortTopics(repository.topics),
    visibility: repository.visibility,
  };
});

/**
 * The provider's `read` returns none of a repository's settings, only `updated_at`, which can't
 * tell whether they changed: GitHub also moves it when someone stars the repository, and the
 * provider saves it before it sets the topics. So keep the saved timestamp, and compare the
 * settings themselves. `changedSettings` is never saved: a repair saves what `reconcile` returns.
 */
const readWithSettings = (provider: RepositoryProvider) =>
  Effect.fn(function* (input: Parameters<NonNullable<RepositoryProvider["read"]>>[0]) {
    const observed = yield* (
      provider.read?.(input) ?? Effect.die("GitHub.Repository no longer reads repositories")
    );

    if (observed === undefined || input.output === undefined) {
      return observed;
    }

    const declared = declaredSettings(input.olds);
    const live = yield* readLiveSettings(observed.repoId);
    const changedSettings = Record.filter(
      live,
      (value, setting) => declared[setting] !== undefined && !deepEqual(value, declared[setting]),
    );
    const attributes = { ...observed, updatedAt: input.output.updatedAt };

    return Record.isEmptyRecord(changedSettings) ? attributes : { ...attributes, changedSettings };
  });

/** GitHub's providers, with a drift check that covers the settings a stack declares on a repository. */
export const gitHubProvidersWithRepositoryDrift = () =>
  Provider.effect(
    GitHub.Repository,
    Effect.map(GitHub.Repository.Provider, (provider) => ({
      ...provider,
      read: readWithSettings(provider),
    })),
  ).pipe(Layer.provide(GitHub.RepositoryProvider()), Layer.provideMerge(GitHub.providers()));
