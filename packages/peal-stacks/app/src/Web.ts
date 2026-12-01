import { readFileSync } from "node:fs";
import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { EdgeNetwork, edgeOrigins } from "peal-server/Docker/Edge";
import { Engine, Swarm } from "peal-server/Docker/Engine";
import { nodeMemoryOptions } from "peal-server/Docker/Memory";
import { Settings } from "peal-server/Docker/Settings";
import { RepositoryImage, repositoryRoot } from "./RepositoryImage.ts";

const ProjectSchema = Schema.Struct({ tags: Schema.optional(Schema.Array(Schema.String)) });

/**
 * Whether `packages/peal-web` is parked: tagged `parked` in its
 * `project.json`, because it calls the old server and does not build
 * (`MIGRATION.md`, "Parked").
 */
export const webParked = (): boolean => {
  const project = Schema.decodeUnknownSync(ProjectSchema)(
    JSON.parse(readFileSync(`${repositoryRoot}packages/peal-web/project.json`, "utf8")),
  );
  return project.tags?.includes("parked") ?? false;
};

/**
 * The web app (`packages/peal-docker/web.Dockerfile`), a Next.js server the
 * tunnel's connector reaches beside the Api, on the Api's edge network,
 * forwarding `/api/*` to the Api by its alias. While the package is parked
 * the stage declares nothing for it and says so, rather than failing the
 * deploy on a build that cannot succeed; unparking the package is what
 * brings the service.
 */
export const Web = Effect.gen(function* () {
  if (webParked()) {
    yield* Effect.logWarning(
      "The web app is skipped: packages/peal-web is parked (tagged `parked` in its project.json) and does not build against the new server.",
    );
    return undefined;
  }
  const swarm = yield* Swarm;
  const settings = yield* Settings;
  const network = yield* EdgeNetwork(edgeOrigins.web.network);
  const image = yield* RepositoryImage("WebImage", "web", [
    "packages/peal-web",
    "packages/peal-ui",
    "packages/peal-contract",
    "packages/peal-domain",
  ]);
  const cache = yield* Docker.Volume("WebCache", yield* Engine);
  return yield* Docker.Service("Web", {
    context: swarm,
    image: image.imageRef,
    replicas: 1,
    environment: {
      PEAL_API_URL: `http://${edgeOrigins.api.alias}:${edgeOrigins.api.port}`,
      KEEP_ALIVE_TIMEOUT: "125000",
      // The reader's address: the tunnel's header, or the one Caddy sets (replacing a client's).
      AUTH_IP_HEADERS: settings.tunnel ? "cf-connecting-ip" : "x-forwarded-for",
      PEAL_DOCS_URL: settings.docsUrl,
      // Its heap, within its share of the server (`Memory.ts`).
      NODE_OPTIONS: nodeMemoryOptions("web"),
    },
    networks: [{ name: network.name, aliases: [edgeOrigins.web.alias] }],
    // Next's cache is its one writable place.
    volumes: [{ hostPath: cache.name, containerPath: "/app/packages/peal-web/.next/cache" }],
    readOnlyRootFs: true,
    healthcheck: {
      cmd: [
        "CMD",
        "node",
        "--eval",
        "fetch(`http://127.0.0.1:3001/login`, { redirect: 'manual' }).then((r) => process.exit(r.status < 500 ? 0 : 1), () => process.exit(1));",
      ],
      interval: "10s",
      timeout: "5s",
      retries: 3,
      startPeriod: "30s",
    },
    updateConfig: { parallelism: 1, order: "start-first", failureAction: "rollback" },
  });
});
