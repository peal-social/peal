import * as Docker from "@alchemy.run/docker";
import type { Input } from "alchemy/Input";
import type * as Output from "alchemy/Output";
import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import { adminUser } from "peal-stacks-topology";
import { type EnvironmentSettings, hostOf } from "./Settings.ts";
import { sha256Hex } from "./Sha256.ts";

/**
 * The connector's image, pinned by digest: the cloudflared release the App
 * stack's connector runs (`packages/peal-docker/cloudflared.Dockerfile`), pulled by
 * the server's engine from Docker Hub.
 */
export const sshConnectorImage =
  "cloudflare/cloudflared:2026.12.0@sha256:cfe98613e211b393c5dd7dfd7adc4d302a16d87d7601b5f193edf343cc1e0254";

/**
 * Its command: the token from `TUNNEL_TOKEN`, the routes from the tunnel's
 * configuration at Cloudflare (`SshTunnelRoutes`). Its metrics listen on a
 * port of the kernel's choosing on the loopback, so a new connector can
 * start beside the old one on the host's network.
 */
export const sshConnectorCommand = [
  "tunnel",
  "--no-autoupdate",
  "--metrics",
  "127.0.0.1:0",
  "run",
] as const;

/**
 * A short digest of what the connector runs. It names the container, so a
 * new image or command is a new container, started beside the old one
 * before the old one is removed (Alchemy deletes what a deploy no longer
 * declares last, after it has made what it declares).
 */
export const sshConnectorDigest = (
  image: string = sshConnectorImage,
  command: ReadonlyArray<string> = sshConnectorCommand,
): Effect.Effect<string> =>
  Effect.map(sha256Hex(JSON.stringify([image, command])), (hex) => hex.slice(0, 8));

/** Where the deploy reaches the server's engine: SSH through the SSH name, the way the operators sign in. */
export const sshConnectorEngine = (settings: EnvironmentSettings): string =>
  `host=ssh://${adminUser}@${hostOf(settings, settings.hostnames.ssh)}`;

/** The container's props, but its engine, for the `digest` of what it runs (`sshConnectorDigest`). */
export const sshConnectorProps = (
  settings: EnvironmentSettings,
  token: Input<Redacted.Redacted<string>>,
  digest: string,
) => ({
  name: `peal-${settings.environment}-ssh-connector-${digest}`,
  image: sshConnectorImage,
  command: [...sshConnectorCommand],
  environment: { TUNNEL_TOKEN: token },
  // The host's network: `ssh://127.0.0.1:22` is the host's sshd.
  networkMode: "host",
  // Docker starts it again at boot and after any exit, without a deploy.
  restart: "always" as const,
  start: true,
  readOnlyRootFilesystem: true,
  noNewPrivileges: true,
  capDrop: ["ALL"],
  memory: "128m",
  pidsLimit: 256,
});

/**
 * SSH's own tunnel's connector: cloudflared in a container on the
 * server's own network, run from the tunnel's token, deployed by this
 * stack, which holds the token, over SSH to the server's engine. Never by
 * the App stack: its deploy runs over this SSH, and replaces the main
 * tunnel's connector, a swarm service on the stack's own networks, which
 * cannot reach the host's loopback. A plain container, not a swarm
 * service: it runs before the App stack makes the swarm, and goes on
 * whatever happens to the swarm.
 *
 * Its first deploy reaches the server through the SSH name while it still
 * points at the main tunnel (`sshTunnel: standby`); every later one rides
 * this connector. So a change to it (a cloudflared release) starts the new
 * connector beside the old one, both on the tunnel at once, and removes
 * the old one last; the removal can cut the deploy's own session, and the
 * next deploy, through the new connector, finds nothing left to do
 * (AGENTS.md, "SSH's connector").
 */
export const sshConnector = (
  settings: EnvironmentSettings,
  token: Output.Output<Redacted.Redacted<string>> | undefined,
) =>
  Effect.gen(function* () {
    if (token === undefined) {
      return yield* Effect.die(
        new Error(`The ${settings.environment} environment has no SSH tunnel to connect.`),
      );
    }
    const engine = yield* Docker.Context("SshConnectorEngine", {
      name: `peal-${settings.environment}-ssh-connector`,
      docker: sshConnectorEngine(settings),
      description: `The ${settings.environment} server's engine, for SSH's own tunnel's connector`,
    });
    const digest = yield* sshConnectorDigest();
    return yield* Docker.Container(`SshConnector-${digest}`, {
      ...sshConnectorProps(settings, token, digest),
      context: engine,
    });
  });
