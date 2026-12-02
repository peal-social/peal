import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import { doorCaddyfile, doorPorts } from "peal-server/Docker/Door";
import { MemoryBudget, dockerMemory } from "peal-server/Docker/Memory";
import { EdgeNetwork, edgeOrigins } from "peal-server/Docker/Edge";
import { Engine } from "peal-server/Docker/Engine";
import { pealDockerfileText } from "peal-server/Docker/PealDocker";
import { steadyBuild } from "peal-server/Docker/SteadyBuild";
import { Network } from "peal-server/Docker/Postgres";
import { Settings } from "peal-server/Docker/Settings";
import { sharedFolder, writeShared } from "peal-server/Docker/SharedFiles";

// The door's ports and its Caddyfile are the server's (`peal-server/Docker/Door`, tested there).
export { doorCaddyfile, doorPorts } from "peal-server/Docker/Door";

/**
 * The operators' door on a server (`Settings.operatorDoor`): one Caddy
 * container that joins the Api's edge network and the server's
 * network (the mail catcher), and publishes on the server's
 * loopback alone. Nothing reaches it but an SSH session on the server.
 */
export const Door = Effect.gen(function* () {
  const engine = yield* Engine;
  const settings = yield* Settings;
  const budget = yield* MemoryBudget;
  const api = yield* EdgeNetwork(edgeOrigins.api.network);
  const network = yield* Network;
  const caddyfile = doorCaddyfile(settings.publicUrl);
  // Caddy, pinned by digest, the version the proxy and the Uptime stack run.
  const dockerfile = pealDockerfileText("door");
  const tag = createHash("sha256").update(dockerfile).update(caddyfile).digest("hex").slice(0, 16);
  const folder = yield* Effect.sync(() => {
    const path = join(tmpdir(), `peal-door-${tag}`);
    sharedFolder(path);
    writeShared(join(path, "Caddyfile"), caddyfile);
    // The text of its Dockerfile in peal-docker, copied into the context:
    // with the Dockerfile outside it, a server's engine gave the image a
    // new id though nothing had changed, rolling its service.
    writeShared(join(path, "Dockerfile"), dockerfile);
    return path;
  });
  const image = yield* Docker.Image("DoorImage", {
    ...engine,
    name: "peal-door",
    tag,
    build: { context: folder, dockerfile: join(folder, "Dockerfile"), options: steadyBuild() },
  });
  return yield* Docker.Container("Door", {
    ...engine,
    // By its tag, which only a change of the Caddyfile moves: given the
    // image resource, the container is made again on every deploy.
    image: image.imageRef,
    // Caddy keeps nothing here; its state folders go to the scratch space.
    environment: { XDG_CONFIG_HOME: "/tmp", XDG_DATA_HOME: "/tmp" },
    networks: [{ name: api.name }, { name: network.name }],
    ports: Object.values(doorPorts).map((port) => ({ external: `127.0.0.1:${port}`, internal: port })),
    readOnlyRootFilesystem: true,
    tmpfs: [{ path: "/tmp", size: "16m" }],
    volumes: [],
    noNewPrivileges: true,
    capDrop: ["ALL"],
    restart: "unless-stopped",
    logDriver: "local",
    logOptions: { "max-size": "10m", "max-file": "3" },
    memory: dockerMemory(budget, "door"),
    start: true,
  });
});
