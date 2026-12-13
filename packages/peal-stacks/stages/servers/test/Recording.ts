import { Providers as HetznerProviders } from "@alchemy.run/hetzner/Providers";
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
import type * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import { Providers } from "../src/Dedibox/Providers.ts";
import type { ServerAttributes } from "../src/Dedibox/Server.ts";
import { Providers as HostProviders } from "../src/Host/Providers.ts";

/** A resource the program declared, as the engine persisted it once applied. */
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

/** The server a lookup finds: synthetic, at a documentation address. */
export const syntheticServer = (hostname: string): ServerAttributes => ({
  serverId: hostname === "peal-production" ? 1001 : 1002,
  hostname,
  zone: "fr-par-1",
  ipv4: Redacted.make("192.0.2.10"),
  ipv4Id: hostname === "peal-production" ? 2001 : 2002,
  architecture: "amd64",
  datacenter: "DC-synthetic",
  tags: ["by-hand"],
  projectId: "project-synthetic",
  bmc: false,
});

/**
 * A provider that records instead of calling the hosting company: nothing
 * exists before, every reconcile answers with its props, and a server
 * lookup finds the synthetic server of that name.
 */
const recordingProvider = <R extends ResourceLike>(type: string): ProviderService<R> => ({
  list: () => Effect.succeed([]),
  read: () => Effect.undefined,
  lookup: (props) => {
    const record = (props ?? {}) as Props;
    const hostname = record["hostname"];
    return Effect.succeed(
      (type === "Peal.Dedibox.Server"
        ? syntheticServer(Predicate.isString(hostname) ? hostname : "")
        : undefined) as any,
    );
  },
  reconcile: ({ news }) => {
    const record = (news ?? {}) as Props;
    let output: Props = record;
    if (type === "Hetzner.Server") {
      output = {
        ...record,
        id: 3003,
        serverId: 3003,
        ipv4: "192.0.2.20",
        firewallIds: [],
        labels: record["labels"],
      };
    } else if (type === "Hetzner.Firewall") {
      output = { ...record, id: 4004 };
    } else if (type === "Hetzner.SshKey") {
      output = { ...record, id: 5005 };
    }
    return Effect.succeed(output as any);
  },
  delete: () => Effect.void,
});

const recordingCollection: ProviderCollectionService = {
  kind: "ProviderCollection",
  // SAFETY: the engine hands each provider its own resource's props and
  // stores what it answers; a recording provider answers with the props,
  // or the synthetic server for a lookup, which is all the stack reads.
  get: <R extends ResourceLike>(type: string) => recordingProvider<R>(type),
  providers: {},
};

const recordingProviders = Layer.mergeAll(
  Layer.succeed(Providers, recordingCollection),
  Layer.succeed(HetznerProviders, recordingCollection),
  Layer.succeed(HostProviders, recordingCollection),
);

const toRecorded = (row: ResourceState): Recorded => ({
  type: row.resourceType,
  id: row.logicalId,
  props: row.props,
  removalPolicy: row.removalPolicy,
});

/**
 * Plans and applies a stack program as `alchemy deploy` does, against the
 * recording providers and a state held in memory, and returns what it
 * declared and what it output. Nothing leaves the process.
 */
export const recordStack = <A, E>(
  program: Effect.Effect<
    A,
    E,
    Layer.Success<typeof recordingProviders> | FileSystem.FileSystem | Stage
  >,
  options: { readonly stack: string; readonly stage: string },
) => {
  const rows: Record<string, Record<string, Record<string, ResourceState>>> = {};
  return Effect.gen(function* () {
    const compiled = yield* makeStack({
      name: options.stack,
      providers: recordingProviders,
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
