import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import type { AppInputs } from "./Inputs.ts";
import { EdgeNetwork, type EdgeNetworkId } from "peal-server/Docker/Edge";
import { Swarm } from "peal-server/Docker/Engine";
import { ConfigImage } from "./ConfigImage.ts";
import { goMemoryLimit } from "peal-server/Docker/Memory";

/**
 * The tunnel's connector, the one way in on a server: a swarm service fed
 * by the tunnel's token (the Environment stack's output, kept `Redacted`),
 * reading its routes from the tunnel's configuration at Cloudflare. It
 * joins each origin's edge network and reaches each origin by its alias
 * (`peal-server/Docker/Edge`), so no service publishes a port.
 *
 * SSH is not among its routes: the App stack itself deploys over SSH
 * through the tunnel, so the connector that carries SSH stays on the host,
 * outside any stack it could break (the Ansible role `cloudflared`).
 */
export const Tunnel = (token: AppInputs["tunnelToken"], networks: ReadonlyArray<EdgeNetworkId>) =>
  Effect.gen(function* () {
    const swarm = yield* Swarm;
    const image = yield* ConfigImage("CloudflaredImage", "cloudflared");
    const attached = [];
    for (const id of new Set(networks)) {
      const network = yield* EdgeNetwork(id);
      attached.push({ name: network.name });
    }
    return yield* Docker.Service("Tunnel", {
      context: swarm,
      image: image.imageRef,
      replicas: 1,
      environment: { TUNNEL_TOKEN: token, ...goMemoryLimit("tunnel") },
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
