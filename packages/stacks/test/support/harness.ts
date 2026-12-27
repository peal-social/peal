import { assert } from "@effect/vitest";
import type * as Alchemy from "alchemy";
import { AlchemyContextLive } from "alchemy/AlchemyContext";
import { ArtifactStore, createArtifactStore } from "alchemy/Artifacts";
import { CredentialsStoreLive } from "alchemy/Auth/Credentials";
import { ProfileStoreLive } from "alchemy/Auth/Profile";
import * as Interaction from "alchemy/Interaction";
import * as Output from "alchemy/Output";
import { Stage } from "alchemy/Stage";
import { PlatformServices } from "alchemy/Util/PlatformServices";
import * as ConfigProvider from "effect/ConfigProvider";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";

/** Synthetic secrets every `PealApp` stage needs. */
export const STAGE_SECRETS = {
  BETTER_AUTH_SECRET: "synthetic-stage-better-auth-3f9c2b7a6d5e4f10",
  PEAL_ENCRYPTION_KEY: "synthetic-stage-encryption-7a1d9e8c5b4f3a20",
  PEAL_POSTGRES_PASSWORD: "synthetic-stage-postgres-52b8",
};

export const makeTestHarness = (stage: string, env: Record<string, string>) => {
  const base = Layer.mergeAll(
    PlatformServices,
    FetchHttpClient.layer,
    Layer.succeed(Stage, stage),
    ConfigProvider.layer(ConfigProvider.fromUnknown(env)),
    Layer.succeed(ArtifactStore, createArtifactStore()),
    Interaction.layerNonInteractive(),
  );

  return Layer.mergeAll(AlchemyContextLive, ProfileStoreLive, CredentialsStoreLive).pipe(
    Layer.provideMerge(base),
  );
};

export const readProp = (
  resources: Record<string, Alchemy.ResourceLike>,
  { key, logicalId }: { readonly key: string; readonly logicalId: string },
): unknown => {
  const rawProps: unknown = resources[logicalId]?.Props;
  assert.isTrue(Predicate.isObject(rawProps), `Expected object Props for ${logicalId}`);

  return Predicate.isObject(rawProps) ? rawProps[key] : undefined;
};

/** The logical IDs of the resources whose outputs a prop reads. */
export const upstreamResourceIds = <const A>(value: A): readonly string[] => {
  const resolved: unknown = Output.resolveUpstream(value);

  return Predicate.isObject(resolved) ? Object.keys(resolved) : [];
};
