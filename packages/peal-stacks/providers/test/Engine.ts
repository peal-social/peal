import { AlchemyContext } from "alchemy/AlchemyContext";
import * as Apply from "alchemy/Apply";
import { provideFreshArtifactStore } from "alchemy/Artifacts";
import { AuthProviders } from "alchemy/Auth/AuthProvider";
import { CredentialsStoreLive } from "alchemy/Auth/Credentials";
import { ProfileStoreLive } from "alchemy/Auth/Profile";
import * as Interaction from "alchemy/Interaction";
import * as Plan from "alchemy/Plan";
import { make as makeStack, Stack, type StackServices } from "alchemy/Stack";
import { Stage } from "alchemy/Stage";
import { InMemoryService, State } from "alchemy/State";
import type { ResourceState } from "alchemy/State/ResourceState";
import { PlatformServices } from "alchemy/Util/PlatformServices";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";

type Rows = Record<string, Record<string, Record<string, ResourceState>>>;

/**
 * Alchemy's engine, as `alchemy deploy` and `alchemy destroy` run it, with
 * the providers under test and a state held in memory across calls: the
 * second deploy of a program updates what the first made, and `destroy`
 * deletes everything the state holds. `adopt` is the `--adopt` flag.
 */
export const engine = <ROut>(
  providers: Layer.Layer<ROut, never, StackServices>,
  options: { readonly stack: string; readonly stage: string },
) => {
  const rows: Rows = {};
  const state = Layer.succeed(State, InMemoryService(rows));

  const services = (adopt: boolean) =>
    Layer.mergeAll(
      Layer.succeed(Stage, options.stage),
      state,
      Layer.succeed(AuthProviders, {}),
      // Nothing is written to disk.
      Layer.succeed(AlchemyContext, { dotAlchemy: "/nonexistent/.alchemy", dev: false, adopt }),
      Interaction.layerNonInteractive(),
      PlatformServices,
      FetchHttpClient.layer,
      Layer.provide(ProfileStoreLive, PlatformServices),
      Layer.provide(CredentialsStoreLive, PlatformServices),
    );

  const deploy = <A, E, Req extends ROut | StackServices>(
    program: Effect.Effect<A, E, Req>,
    { adopt = false }: { readonly adopt?: boolean } = {},
  ) =>
    Effect.gen(function* () {
      const compiled = yield* makeStack({ name: options.stack, providers, state })(program);
      return yield* Plan.make(compiled).pipe(
        Effect.flatMap((plan) => Apply.apply(plan)),
        Effect.provide(compiled.services),
      );
    }).pipe(provideFreshArtifactStore, Effect.provide(services(adopt)), Effect.scoped);

  const destroy = () =>
    Plan.destroy({ name: options.stack, stage: options.stage }).pipe(
      Effect.flatMap((plan) => Apply.apply(plan)),
      Effect.asVoid,
      Effect.provide(
        providers.pipe(
          Layer.provideMerge(
            Layer.succeed(Stack, {
              name: options.stack,
              stage: options.stage,
              resources: {},
              bindings: {},
              actions: {},
            }),
          ),
        ),
      ),
      provideFreshArtifactStore,
      Effect.provide(services(false)),
      Effect.scoped,
    );

  /** The resources the state holds, by logical id. */
  const resources = () => Object.keys(rows[options.stack]?.[options.stage] ?? {});

  /** Forgets the state, as a lost state file would: the next deploy starts cold. */
  const forget = () => {
    delete rows[options.stack];
  };

  return { deploy, destroy, resources, forget };
};
