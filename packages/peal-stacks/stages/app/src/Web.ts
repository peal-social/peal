import * as Docker from "@alchemy.run/docker";
import type * as Output from "alchemy/Output";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { EdgeNetwork, edgeOrigins } from "peal-server/Docker/Edge";
import { Swarm } from "peal-server/Docker/Engine";
import { MemoryBudget, nodeMemoryOptions } from "peal-server/Docker/Memory";
import { Settings } from "peal-server/Docker/Settings";
import { CollectorRuns, collectorUrl } from "peal-server/Telemetry";
import { TelemetryNetwork } from "./Collector.ts";
import { RepositoryImage, repositoryRoot } from "./RepositoryImage.ts";
import { releaseOf } from "./Secrets.ts";

const ProjectSchema = Schema.fromJsonString(
  Schema.Struct({ tags: Schema.String.pipe(Schema.Array, Schema.optional) }),
);

/**
 * Whether `packages/peal-web` is parked: tagged `parked` in its
 * `project.json`, because it calls the old server and does not build
 * (`MIGRATION.md`, "Parked").
 */
export const webParked = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const project = yield* fs
    .readFileString(`${repositoryRoot}packages/peal-web/project.json`)
    .pipe(Effect.flatMap(Schema.decodeUnknownEffect(ProjectSchema)), Effect.orDie);
  return project.tags?.includes("parked") ?? false;
});

/**
 * The web app (`packages/peal-docker/web.Dockerfile`), a Next.js server the
 * tunnel's connector reaches beside the Api, on the Api's edge network,
 * forwarding `/api/*` to the Api by its alias. While the package is parked
 * the stage declares nothing for it and says so, rather than failing the
 * deploy on a build that cannot succeed; unparking the package is what
 * brings the service.
 */
export const Web = (after?: Output.Output<unknown>) =>
  Effect.gen(function* () {
    if (yield* webParked) {
      yield* Effect.logWarning(
        "The web app is skipped: packages/peal-web is parked (tagged `parked` in its project.json) and does not build against the new server.",
      );
      return undefined;
    }
    const swarm = yield* Swarm;
    const settings = yield* Settings;
    const budget = yield* MemoryBudget;
    const network = yield* EdgeNetwork(edgeOrigins.web.network);
    const exportsTelemetry = yield* CollectorRuns;
    const telemetry = exportsTelemetry ? yield* TelemetryNetwork : undefined;
    const release = yield* releaseOf;
    const posthogProjectId = yield* Config.option(Config.String("PEAL_POSTHOG_PROJECT_ID")).pipe(
      Effect.orDie,
    );
    const posthogCliKey = yield* Config.option(Config.Redacted("POSTHOG_CLI_API_KEY")).pipe(
      Effect.orDie,
    );
    const projectId = Option.isSome(posthogProjectId) ? posthogProjectId.value.trim() : "";
    const hasCliKey =
      Option.isSome(posthogCliKey) && Redacted.value(posthogCliKey.value).trim() !== "";
    const uploadsSourceMaps = projectId !== "" && hasCliKey;
    const image = yield* RepositoryImage(
      "WebImage",
      "web",
      uploadsSourceMaps
        ? {
            POSTHOG_CLI_HOST: "https://eu.i.posthog.com",
            POSTHOG_CLI_PROJECT_ID: projectId,
          }
        : {},
      uploadsSourceMaps ? { OTEL_SERVICE_VERSION: release } : {},
      uploadsSourceMaps
        ? ["--secret", "id=posthog_cli_api_key,env=POSTHOG_CLI_API_KEY"]
        : undefined,
      after,
    );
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
        OTEL_SERVICE_NAME: "peal-web",
        OTEL_SERVICE_VERSION: release,
        ...(exportsTelemetry ? { OTEL_EXPORTER_OTLP_ENDPOINT: collectorUrl } : {}),
        // Its heap, within its share of the server (`Memory.ts`).
        NODE_OPTIONS: nodeMemoryOptions(budget, "web"),
      },
      networks: [
        { name: network.name, aliases: [edgeOrigins.web.alias] },
        ...(telemetry === undefined ? [] : [{ name: telemetry.name }]),
      ],
      readOnlyRootFs: true,
      healthcheck: {
        cmd: [
          "CMD",
          "node",
          "--eval",
          "fetch(`http://127.0.0.1:3001/healthz`, { redirect: 'manual' }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1));",
        ],
        interval: "10s",
        timeout: "5s",
        retries: 3,
        startPeriod: "30s",
      },
      updateConfig: { parallelism: 1, order: "start-first", failureAction: "rollback" },
    });
  });
