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

/**
 * A resource a stack program declared, as the engine persisted it once
 * applied: its type, its logical id, its resolved props and its removal policy.
 */
export interface Recorded {
  readonly type: string;
  readonly id: string;
  readonly props: unknown;
  readonly removalPolicy: string | undefined;
}

export type RecordedProps = Readonly<Record<string, unknown>>;

/**
 * A recording provider collection: nothing exists before (no adoption),
 * deletes are no-ops, every reconcile answers with `reconcile`, and an
 * optional `lookup` resolves unmanaged resources.
 */
export const makeRecordingCollection = (handlers: {
  readonly reconcile: (type: string, id: string, props: RecordedProps) => RecordedProps;
  readonly lookup?: (type: string, props: RecordedProps) => unknown;
}): ProviderCollectionService => {
  const { lookup, reconcile } = handlers;
  const providerFor = (type: string) => ({
    list: () => Effect.succeed([]),
    read: () => Effect.undefined,
    ...(lookup === undefined
      ? {}
      : { lookup: (props: RecordedProps) => Effect.succeed(lookup(type, props)) }),
    reconcile: ({ id, news }: { readonly id: string; readonly news: RecordedProps }) =>
      Effect.succeed(reconcile(type, id, news)),
    delete: () => Effect.void,
  });

  return {
    kind: "ProviderCollection",
    // SAFETY: the engine hands each provider its own resource's props and
    // reads back attributes it only stores and resolves outputs from; a
    // recording provider answers every type with its props and synthetic
    // identifiers, which is all the stacks read and the tests pin.
    get: <R extends ResourceLike>(type: string) =>
      providerFor(type) as unknown as ProviderService<R>,
    providers: {},
  };
};

const toRecorded = (row: ResourceState): Recorded => ({
  type: row.resourceType,
  id: row.logicalId,
  props: row.props,
  removalPolicy: row.removalPolicy,
});

/**
 * Plans and applies a stack program as `alchemy deploy` does, against the
 * recording `providers` and an in-memory state, and returns its output and
 * every resource persisted. Nothing leaves the process.
 */
export const runRecordedStack = <A, E, P>(
  program: Effect.Effect<A, E, P | Stage>,
  options: {
    readonly stack: string;
    readonly stage: string;
    readonly providers: Layer.Layer<P>;
  },
) => {
  const rows: Record<string, Record<string, Record<string, ResourceState>>> = {};

  return Effect.gen(function* () {
    const compiled = yield* makeStack({
      name: options.stack,
      providers: options.providers,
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
    Effect.provide(
      Layer.mergeAll(
        Layer.succeed(Stage, options.stage),
        Layer.succeed(State, InMemoryService(rows)),
        Layer.succeed(AuthProviders, {}),
        // Nothing is written: no state on disk, no artifact, no profile.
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
      ),
    ),
    Effect.scoped,
  );
};
