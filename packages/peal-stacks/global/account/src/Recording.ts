import * as Cloudflare from "@alchemy.run/cloudflare";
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
import * as Resend from "peal-stacks-providers/Resend/Providers";

/**
 * A resource a stack program declared, as the engine persisted it once
 * applied: its type, its logical id, its props (resolved: what it reads of
 * another resource is that resource's synthetic identifiers) and its
 * removal policy.
 */
export interface Recorded {
  readonly type: string;
  readonly id: string;
  readonly props: unknown;
  readonly removalPolicy: string | undefined;
}

/** The synthetic account every recording runs in. */
export const syntheticAccountId = "account-synthetic";

const synthetic = (id: string, value: string) => Redacted.make(`${id}-${value}-synthetic`);

type RecordedValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | Redacted.Redacted<string>
  | ReadonlyArray<RecordedValue>
  | RecordedProps;

interface RecordedProps {
  readonly [key: string]: RecordedValue;
}

const isRecordedProps = (value: RecordedValue): value is RecordedProps =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  !Redacted.isRedacted(value);

const labelOf = (value: RecordedValue): string =>
  Predicate.isString(value) || Predicate.isNumber(value) || Predicate.isBoolean(value)
    ? String(value)
    : "undefined";

interface IdentifierRegistry {
  readonly [type: string]: (id: string, props: RecordedProps) => RecordedProps;
}

/**
 * The identifiers a recorded resource answers with, by type: what the
 * stacks read of each Cloudflare resource, named after its logical id.
 */
const identifiers: IdentifierRegistry = {
  "Cloudflare.Zone.Zone": (id, props) => ({
    zoneId: `${id}-zone-id`,
    name: props["name"],
    accountId: syntheticAccountId,
  }),
  "Cloudflare.Email.Routing": (id, props) => {
    const zone = props["zone"];
    return {
      routingId: `${id}-id`,
      zoneId: isRecordedProps(zone) ? zone["zoneId"] : undefined,
    };
  },
  "Cloudflare.Access.Policy": (id) => ({ policyId: `${id}-id` }),
  "Cloudflare.Access.IdentityProvider": (id) => ({
    identityProviderId: `${id}-id`,
  }),
  "Cloudflare.Access.Application": (id) => ({
    applicationId: `${id}-id`,
    aud: `${id}-aud`,
  }),
  "Cloudflare.Access.ServiceToken": (id) => ({
    serviceTokenId: `${id}-id`,
    clientId: `${id}-client-id`,
    clientSecret: synthetic(id, "client-secret"),
    expiresAt: "2027-11-30T00:00:00Z",
  }),
  "Cloudflare.Tunnel.Tunnel": (id) => ({
    tunnelId: `${id}-id`,
    token: synthetic(id, "token"),
  }),
  "Cloudflare.R2.Bucket": (_id, props) => ({
    bucketName: props["name"],
    accountId: syntheticAccountId,
  }),
  "Cloudflare.ApiToken.AccountApiToken": (id) => ({
    tokenId: `${id}-id`,
    value: synthetic(id, "value"),
  }),
  "Cloudflare.Turnstile.Widget": (id) => ({
    sitekey: `${id}-sitekey`,
    secret: synthetic(id, "secret"),
  }),
  "Resend.Domain": (id, props) => ({
    domainId: `${id}-id`,
    name: props["name"],
    region: props["region"] ?? "eu-west-1",
    status: "not_started",
    openTracking: false,
    clickTracking: false,
    records: [
      {
        record: "DKIM",
        name: "resend._domainkey.updates",
        type: "TXT",
        value: `p=synthetic-${id}`,
        ttl: "Auto",
        status: "not_started",
      },
      {
        record: "SPF",
        name: "send.updates",
        type: "MX",
        value: "feedback-smtp.eu-west-1.amazonses.com",
        priority: 10,
        ttl: "Auto",
        status: "not_started",
      },
      {
        record: "SPF",
        name: "send.updates",
        type: "TXT",
        value: "v=spf1 include:amazonses.com ~all",
        ttl: "Auto",
        status: "not_started",
      },
      {
        record: "SPF",
        name: "rsend.updates",
        type: "CNAME",
        value: "send.forge.rmta.net",
        ttl: "Auto",
        status: "not_started",
      },
    ],
  }),
};

/** What a recorded resource answers with: its props and its identifiers. */
const attributesOf = (type: string, id: string, props: RecordedProps): RecordedProps => ({
  ...props,
  ...identifiers[type]?.(id, props),
});

/**
 * A provider that records instead of calling Cloudflare: nothing exists
 * before (no adoption), every reconcile answers with the identifiers above,
 * and a lookup finds what it is asked for.
 */
const recordingProvider = <R extends ResourceLike>(type: string): ProviderService<R> => ({
  list: () => Effect.succeed([]),
  read: () => Effect.undefined,
  lookup: (props) => {
    const record = (props ?? {}) as RecordedProps;
    return Effect.succeed(
      attributesOf(
        type,
        `lookup-${type.split(".").at(-1)}-${labelOf(record["name"])}`,
        record,
      ) as any,
    );
  },
  reconcile: ({ id, news }) =>
    Effect.succeed(attributesOf(type, id, (news ?? {}) as RecordedProps) as any),
  delete: () => Effect.void,
});

const recordingCollection: ProviderCollectionService = {
  kind: "ProviderCollection",
  // SAFETY: the engine hands each provider its own resource's props and
  // reads back attributes it only stores and resolves outputs from; a
  // recording provider answers every type with its props and identifiers,
  // which is all the stacks read, and the tests pin what they read.
  get: <R extends ResourceLike>(type: string) => recordingProvider<R>(type),
  providers: {},
};

/**
 * Cloudflare's providers, every one recording instead of calling the API,
 * in an account that is no one's.
 */
export const recordingCloudflare = Layer.mergeAll(
  Layer.succeed(Cloudflare.Providers, recordingCollection),
  Layer.succeed(Resend.Providers, recordingCollection),
  Layer.succeed(
    Cloudflare.CloudflareEnvironment,
    Effect.succeed({
      type: "apiToken" as const,
      apiToken: Redacted.make("api-token-synthetic"),
      accountId: syntheticAccountId,
      source: { type: "env" as const },
    }),
  ),
);

const toRecorded = (row: ResourceState): Recorded => ({
  type: row.resourceType,
  id: row.logicalId,
  props: row.props,
  removalPolicy: row.removalPolicy,
});

/**
 * Plans and applies a stack program as `alchemy deploy` does, against
 * {@link recordingCloudflare} and a state held in memory, and returns what
 * it declared and what it output. The engine resolves every output one
 * resource reads of another, so what is recorded is what Cloudflare would
 * be sent, up to the synthetic identifiers. Nothing leaves the process.
 */
export const recordStack = <A, E>(
  program: Effect.Effect<A, E, Layer.Success<typeof recordingCloudflare> | Stage>,
  options: { readonly stack: string; readonly stage: string },
) => {
  const rows: Record<string, Record<string, Record<string, ResourceState>>> = {};

  return Effect.gen(function* () {
    const compiled = yield* makeStack({
      name: options.stack,
      providers: recordingCloudflare,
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
    ]),
    Effect.scoped,
  );
};
