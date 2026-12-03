import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import { contentTag } from "peal-server/Docker/ContentTag";
import { EdgeNetwork, type EdgeNetworkId } from "peal-server/Docker/Edge";
import { Engine, Swarm } from "peal-server/Docker/Engine";
import { MemoryBudget, goMemoryLimit } from "peal-server/Docker/Memory";
import { pealDockerFolder, pealDockerfile } from "peal-server/Docker/PealDocker";
import { steadyBuild } from "peal-server/Docker/SteadyBuild";
import type { AppInputs } from "./Inputs.ts";

/**
 * The tunnel's connector, the one way in on a server: a swarm service fed
 * by the tunnel's token (the Environment stack's output, kept `Redacted`),
 * reading its routes from the tunnel's configuration at Cloudflare. It
 * joins each origin's edge network and reaches each origin by its alias
 * (`peal-server/Docker/Edge`), so no service publishes a port.
 *
 * SSH is not among its routes: the App stack itself deploys over SSH, so
 * the connector that carries SSH is SSH's own tunnel's, a container on the
 * host's network that the Environment stack runs, outside any stack it
 * could break (`environment/src/SshConnector.ts`).
 */
export const Tunnel = (token: AppInputs["tunnelToken"], networks: ReadonlyArray<EdgeNetworkId>) =>
  Effect.gen(function* () {
    const swarm = yield* Swarm;
    const engine = yield* Engine;
    const budget = yield* MemoryBudget;
    // `packages/peal-docker/cloudflared.Dockerfile`, which copies nothing in.
    const dockerfile = pealDockerfile("cloudflared");
    const image = yield* Docker.Image("CloudflaredImage", {
      ...engine,
      tag: yield* contentTag(dockerfile),
      build: { context: pealDockerFolder, dockerfile, options: steadyBuild() },
    });
    const attached = [];
    for (const id of new Set(networks)) {
      const network = yield* EdgeNetwork(id);
      attached.push({ name: network.name });
    }
    return yield* Docker.Service("Tunnel", {
      context: swarm,
      image: image.imageRef,
      replicas: 1,
      environment: { TUNNEL_TOKEN: token, ...goMemoryLimit(budget, "tunnel") },
      networks: attached,
      readOnlyRootFs: true,
      healthcheck: {
        cmd: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:20241/ready"],
        interval: "10s",
        timeout: "5s",
        retries: 5,
        startPeriod: "30s",
      },
      // A new connector registers before the old one leaves.
      updateConfig: { parallelism: 1, order: "start-first", failureAction: "rollback" },
    });
  });
