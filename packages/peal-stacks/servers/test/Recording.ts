import { Providers as HetznerProviders } from "@alchemy.run/hetzner/Providers";
import type { Stage } from "alchemy/Stage";
import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { makeRecordingCollection, runRecordedStack } from "../../providers/src/Recording.ts";
import { Providers } from "../src/Dedibox/Providers.ts";
import type { ServerAttributes } from "../src/Dedibox/Server.ts";
import { Providers as HostProviders } from "../src/Host/Providers.ts";

/** The server a lookup finds: synthetic, at a documentation address. */
const syntheticServer = (hostname: string): ServerAttributes => ({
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

const recordingCollection = makeRecordingCollection({
  lookup: (type, props) =>
    type === "Peal.Dedibox.Server" ? syntheticServer(String(props["hostname"])) : undefined,
  reconcile: (type, _id, news) =>
    type === "Hetzner.Server"
      ? {
          ...news,
          id: 3003,
          serverId: 3003,
          ipv4: "192.0.2.20",
          firewallIds: [],
          labels: news["labels"],
        }
      : type === "Hetzner.Firewall" || type === "Hetzner.SshKey"
        ? { ...news, id: type === "Hetzner.Firewall" ? 4004 : 5005 }
        : news,
});

const recordingProviders = Layer.mergeAll(
  Layer.succeed(Providers, recordingCollection),
  Layer.succeed(HetznerProviders, recordingCollection),
  Layer.succeed(HostProviders, recordingCollection),
);

/**
 * Plans and applies a stack program as `alchemy deploy` does, against the
 * recording providers and a state held in memory, and returns what it
 * declared and what it output. Nothing leaves the process.
 */
export const recordStack = <A, E>(
  program: Effect.Effect<A, E, Layer.Success<typeof recordingProviders> | Stage>,
  options: { readonly stack: string; readonly stage: string },
) => runRecordedStack(program, { ...options, providers: recordingProviders });
