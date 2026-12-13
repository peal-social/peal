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
import { Providers } from "peal-stacks-providers/GoogleWorkspace/Providers";

export interface Recorded {
  readonly type: string;
  readonly id: string;
  readonly props: unknown;
  readonly removalPolicy: string | undefined;
}

type RecordedValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | ReadonlyArray<RecordedValue>
  | RecordedProps;

interface RecordedProps {
  readonly [key: string]: RecordedValue;
}

interface IdentifierRegistry {
  readonly [type: string]: (id: string, props: RecordedProps) => RecordedProps;
}

const identifiers: IdentifierRegistry = {
  "GoogleWorkspace.GmailForwarding": () => ({
    verificationStatus: "accepted",
    enabled: true,
  }),
  "GoogleWorkspace.GmailLabel": (id) => ({
    labelId: `${id}-id`,
  }),
  "GoogleWorkspace.GmailFilter": (id) => ({
    filterId: `${id}-id`,
  }),
};

const attributesOf = (type: string, id: string, props: RecordedProps): RecordedProps => ({
  ...props,
  ...identifiers[type]?.(id, props),
});

const recordingProvider = <R extends ResourceLike>(type: string): ProviderService<R> => ({
  list: () => Effect.succeed([]),
  read: () => Effect.undefined,
  reconcile: ({ id, news }) =>
    Effect.succeed(attributesOf(type, id, (news ?? {}) as RecordedProps) as any),
  delete: () => Effect.void,
});

const recordingCollection: ProviderCollectionService = {
  kind: "ProviderCollection",
  // SAFETY: the engine hands each provider its own resource's props and
  // stores what it answers; a recording provider answers with the props
  // and the outputs the program reads, which the tests pin.
  get: <R extends ResourceLike>(type: string) => recordingProvider<R>(type),
  providers: {},
};

const toRecorded = (row: ResourceState): Recorded => ({
  type: row.resourceType,
  id: row.logicalId,
  props: row.props,
  removalPolicy: row.removalPolicy,
});

export const recordStack = <A, E>(
  program: Effect.Effect<A, E, Providers | Stage>,
  options: { readonly stack: string; readonly stage: string },
) => {
  const rows: Record<string, Record<string, Record<string, ResourceState>>> = {};
  const providers = Layer.succeed(Providers, recordingCollection);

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
