import * as Axiom from "@alchemy.run/axiom";
import { AlchemyContext } from "alchemy/AlchemyContext";
import * as Apply from "alchemy/Apply";
import { provideFreshArtifactStore } from "alchemy/Artifacts";
import { AuthProviders } from "alchemy/Auth/AuthProvider";
import { CredentialsStoreLive } from "alchemy/Auth/Credentials";
import { ProfileStoreLive } from "alchemy/Auth/Profile";
import * as Interaction from "alchemy/Interaction";
import * as Plan from "alchemy/Plan";
import type { ProviderCollectionService, ProviderService } from "alchemy/Provider";
import type { ResourceLike } from "alchemy/Resource";
import { make as makeStack } from "alchemy/Stack";
import { Stage } from "alchemy/Stage";
import { InMemoryService, State } from "alchemy/State";
import type { ResourceState } from "alchemy/State/ResourceState";
import { PlatformServices } from "alchemy/Util/PlatformServices";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as PostHog from "peal-stacks-providers/PostHog/Providers";

/**
 * A resource the program declared, as the engine persisted it once
 * applied: its type, logical id, resolved props and removal policy.
 */
export interface Recorded {
  readonly type: string;
  readonly id: string;
  readonly props: unknown;
  readonly removalPolicy: string | undefined;
}

type PropValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | Redacted.Redacted<string>
  | ReadonlyArray<PropValue>
  | Props;

interface Props {
  readonly [key: string]: PropValue;
}

/** The edge a recorded dataset answers it is on; a test may move it. */
export interface RecordingOptions {
  readonly edgeUrl: string;
}

/** What a recorded resource answers with: its props and the outputs the program reads. */
const attributesOf = (options: RecordingOptions, type: string, id: string, props: Props) => {
  if (type === "Axiom.Dataset") {
    const name = props["name"];
    return {
      ...props,
      id: Predicate.isString(name) ? name : "",
      edgeDeploymentUrl: options.edgeUrl,
    };
  }
  if (type === "Axiom.ApiToken")
    return { ...props, id: `${id}-id`, token: Redacted.make(`synthetic-${id}-token`) };
  if (type === "Axiom.Dashboard")
    return {
      ...props,
      id: `${id}-id`,
      uid: `${id}-uid`,
      createdAt: undefined,
      createdBy: undefined,
      updatedAt: undefined,
      updatedBy: undefined,
      dashboard: props["dashboard"],
    };
  if (type === "PostHog.ProjectSettings") return { ...props, name: `Peal ${id}`, initial: {} };
  if (type === "PostHog.Cohort" || type === "PostHog.Dashboard")
    return { ...props, id: id.length * 100 + 1 };
  if (type === "PostHog.Insight")
    return { ...props, id: id.length * 100 + 2, shortId: `${id}-short` };
  return { ...props, id: `${id}-id` };
};

const recordingProvider = <R extends ResourceLike>(
  options: RecordingOptions,
  type: string,
): ProviderService<R> => ({
  list: () => Effect.succeed([]),
  read: () => Effect.undefined,
  reconcile: ({ id, news }) =>
    Effect.succeed(attributesOf(options, type, id, (news ?? {}) as Props) as any),
  delete: () => Effect.void,
});

const recordingCollection = (options: RecordingOptions): ProviderCollectionService => ({
  kind: "ProviderCollection",
  // SAFETY: the engine hands each provider its own resource's props and
  // stores what it answers; a recording provider answers with the props
  // and the outputs the program reads, which the tests pin.
  get: <R extends ResourceLike>(type: string) => recordingProvider<R>(options, type),
  providers: {},
});

const toRecorded = (row: ResourceState): Recorded => ({
  type: row.resourceType,
  id: row.logicalId,
  props: row.props,
  removalPolicy: row.removalPolicy,
});

/**
 * Plans and applies a program as `alchemy deploy` does, against recording
 * Axiom providers and a state in memory. Nothing leaves the process.
 */
export const recordStack = <A, E>(
  program: Effect.Effect<A, E, Axiom.Providers | PostHog.Providers | Stage>,
  options: { readonly stack: string; readonly stage: string; readonly edgeUrl: string },
) => {
  const rows: Record<string, Record<string, Record<string, ResourceState>>> = {};
  const providers = Layer.mergeAll(
    Layer.succeed(Axiom.Providers, recordingCollection(options)),
    Layer.succeed(PostHog.Providers, recordingCollection(options)),
  );

  return Effect.gen(function* () {
    const compiled = yield* makeStack({
      name: options.stack,
      providers,
      state: Layer.succeed(State, InMemoryService(rows)),
    })(program);
    const output = yield* Plan.make(compiled).pipe(
      Effect.flatMap((plan) => Apply.apply(plan)),
      Effect.provide(compiled.services),
    );
    const recorded = Object.values(rows[options.stack]?.[options.stage] ?? {}).map(toRecorded);

    return { output, recorded };
  }).pipe(
    provideFreshArtifactStore,
    Effect.provide([
      Layer.succeed(Stage, options.stage),
      Layer.succeed(State, InMemoryService(rows)),
      Layer.succeed(AuthProviders, {}),
      Layer.succeed(AlchemyContext, {
        dotAlchemy: "/nonexistent/.alchemy",
        dev: false,
        adopt: false,
      }),
      Interaction.layerNonInteractive(),
      PlatformServices,
      FetchHttpClient.layer,
      Layer.provide(ProfileStoreLive, PlatformServices),
      Layer.provide(CredentialsStoreLive, PlatformServices),
    ]),
    Effect.scoped,
  );
};
