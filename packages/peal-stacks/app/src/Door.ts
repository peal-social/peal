import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import { EdgeNetwork, edgeOrigins, originUrl } from "peal-server/Docker/Edge";
import { Engine } from "peal-server/Docker/Engine";
import { Network } from "peal-server/Docker/Postgres";
import { Settings } from "peal-server/Docker/Settings";

/** Caddy, pinned by digest: the version the uptime stack and the self-host compose file run. */
const caddyImage = "caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0";

/** The door's ports on the server's loopback: `ssh -L 13000:127.0.0.1:13000 …`. */
export const doorPorts = { api: 13000, grafana: 13001, mail: 13002 } as const;

/**
 * The door's Caddyfile. The Api answers as at its public name: the host,
 * the scheme and a browser's origin are the public address's, so sign-in's
 * origin checks and its cookies behave as through the tunnel.
 */
export const doorCaddyfile = (publicUrl: string): string => {
  const { host } = new URL(publicUrl);
  return `{
	auto_https off
	admin off
}

:${doorPorts.api} {
	reverse_proxy ${originUrl("api")} {
		header_up Host ${host}
		header_up Origin ${new URL(publicUrl).origin}
		header_up X-Forwarded-Proto https
	}
}

:${doorPorts.grafana} {
	reverse_proxy ${originUrl("grafana")}
}

:${doorPorts.mail} {
	reverse_proxy mailpit:8025
}
`;
};

/**
 * The operators' door on a server (`Settings.operatorDoor`): one Caddy
 * container that joins the Api's and Grafana's edge networks and the
 * server's network (the mail catcher), and publishes on the server's
 * loopback alone. Nothing reaches it but an SSH session on the server.
 */
export const Door = Effect.gen(function* () {
  const engine = yield* Engine;
  const settings = yield* Settings;
  const api = yield* EdgeNetwork(edgeOrigins.api.network);
  const grafana = yield* EdgeNetwork(edgeOrigins.grafana.network);
  const network = yield* Network;
  const caddyfile = doorCaddyfile(settings.publicUrl);
  const dockerfile = [`FROM ${caddyImage}`, "COPY Caddyfile /etc/caddy/Caddyfile", ""].join("\n");
  const tag = createHash("sha256").update(dockerfile).update(caddyfile).digest("hex").slice(0, 16);
  const folder = yield* Effect.sync(() => {
    const path = join(tmpdir(), `peal-door-${tag}`);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "Caddyfile"), caddyfile);
    writeFileSync(join(path, "Dockerfile"), dockerfile);
    return path;
  });
  const image = yield* Docker.Image("DoorImage", {
    ...engine,
    name: "peal-door",
    tag,
    build: { context: folder, dockerfile: join(folder, "Dockerfile") },
  });
  return yield* Docker.Container("Door", {
    ...engine,
    // By its tag, which only a change of the Caddyfile moves: given the
    // image resource, the container is made again on every deploy.
    image: image.imageRef,
    // Caddy keeps nothing here; its state folders go to the scratch space.
    environment: { XDG_CONFIG_HOME: "/tmp", XDG_DATA_HOME: "/tmp" },
    networks: [{ name: api.name }, { name: grafana.name }, { name: network.name }],
    ports: Object.values(doorPorts).map((port) => ({ external: `127.0.0.1:${port}`, internal: port })),
    readOnlyRootFilesystem: true,
    tmpfs: [{ path: "/tmp", size: "16m" }],
    volumes: [],
    noNewPrivileges: true,
    capDrop: ["ALL"],
    restart: "unless-stopped",
    logDriver: "local",
    logOptions: { "max-size": "10m", "max-file": "3" },
    memory: "64m",
    start: true,
  });
});
