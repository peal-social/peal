import * as Cloudflare from "@alchemy.run/cloudflare";
import type { Stage } from "alchemy/Stage";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import {
  makeRecordingCollection,
  runRecordedStack,
  type Recorded,
  type RecordedProps,
} from "../../providers/src/Recording.ts";

export type { Recorded };

/** The synthetic account every recording runs in. */
const syntheticAccountId = "account-synthetic";

const synthetic = (id: string, value: string) => Redacted.make(`${id}-${value}-synthetic`);

/**
 * The identifiers a recorded resource answers with, by type: what the
 * stacks read of each Cloudflare resource, named after its logical id.
 */
const identifiers: Readonly<Record<string, (id: string, props: RecordedProps) => RecordedProps>> = {
  "Cloudflare.Zone.Zone": (id, props) => ({
    zoneId: `${id}-zone-id`,
    name: props["name"],
    accountId: syntheticAccountId,
  }),
  "Cloudflare.Email.Routing": (id, props) => {
    const zone = props["zone"];
    return {
      routingId: `${id}-id`,
      zoneId:
        typeof zone === "object" && zone !== null && "zoneId" in zone ? zone.zoneId : undefined,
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
};

/** What a recorded resource answers with: its props and its identifiers. */
const attributesOf = (type: string, id: string, props: RecordedProps): RecordedProps => ({
  ...props,
  ...identifiers[type]?.(id, props),
});

const recordingCollection = makeRecordingCollection({
  reconcile: attributesOf,
  lookup: (type, props) =>
    attributesOf(type, `lookup-${type.split(".").at(-1)}-${String(props["name"])}`, props),
});

/**
 * Cloudflare's providers, every one recording instead of calling the API,
 * in an account that is no one's.
 */
const recordingCloudflare = Layer.mergeAll(
  Layer.succeed(Cloudflare.Providers, recordingCollection),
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
) => runRecordedStack(program, { ...options, providers: recordingCloudflare });
