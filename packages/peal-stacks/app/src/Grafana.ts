import { rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Docker from "@alchemy.run/docker";
import { makeRandom } from "alchemy";
import * as Output from "alchemy/Output";
import { Stack } from "alchemy/Stack";
import * as Effect from "effect/Effect";
import { EdgeNetwork, edgeOrigins } from "peal-server/Docker/Edge";
import { Engine, Swarm } from "peal-server/Docker/Engine";
import { goMemoryLimit } from "peal-server/Docker/Memory";
import { sharedFolder, writeShared } from "peal-server/Docker/SharedFiles";
import { Settings } from "peal-server/Docker/Settings";
import { DataSource } from "peal-stacks-providers/Grafana/DataSource";
import { ConfigImage } from "./ConfigImage.ts";
import { GrafanaAlerting } from "./GrafanaAlerting.ts";
import { dataSources, provisioningFile } from "./GrafanaDataSources.ts";
import { Observability } from "./Observability.ts";

/** The server's dashboards, provisioned read-only in the folder Peal. */
const dashboards = fileURLToPath(new URL("../../../peal-server/grafana", import.meta.url));

/**
 * The data sources' provisioning folder of a stage, given to the image as
 * the `datasources` build context: the data sources as a file where Grafana
 * provisions them itself, nothing where the stack declares them through
 * Grafana's API.
 */
const provisioningFolder = (stage: string, provisioned: boolean) =>
  Effect.sync(() => {
    const folder = fileURLToPath(new URL(`../.alchemy/grafana/${stage}/datasources`, import.meta.url));
    rmSync(folder, { recursive: true, force: true });
    sharedFolder(folder);
    if (provisioned) writeShared(join(folder, "datasources.yaml"), provisioningFile(dataSources));
    return folder;
  });

/**
 * Grafana, with the server's dashboards provisioned from its image (in the
 * folder Peal) and its `admin` password generated once and kept in the
 * stack's state; no one signs in without it.
 *
 * Its data sources (`GrafanaDataSources.ts`) are `Grafana.DataSource`
 * resources, made and kept in sync through Grafana's API with
 * `peal-stacks-providers`, where the stage publishes Grafana on a port of
 * the deploying machine (a developer's stage). A server's stage publishes
 * nothing, so the deploying machine cannot reach its Grafana: there Grafana
 * provisions the same data sources from a file in its image, until the
 * deploy reaches it through the tunnel. The dashboards and the folder stay
 * provisioning files on every stage: the Grafana SDK has no call that makes
 * a folder or reads or deletes a dashboard.
 */
export const Grafana = Effect.gen(function* () {
  const swarm = yield* Swarm;
  const engine = yield* Engine;
  const settings = yield* Settings;
  const { stage } = yield* Stack;
  const network = yield* Observability;
  const edge = settings.tunnel ? yield* EdgeNetwork(edgeOrigins.grafana.network) : undefined;
  const viaApi = settings.publishGrafana;
  const password = yield* makeRandom("GrafanaAdminPassword", { bytes: 24 });
  const datasources = yield* provisioningFolder(stage, !viaApi);
  // The alert rules, and where alerts go as the stage's settings say
  // (`GrafanaAlerting.ts`), where Grafana provisions its data sources
  // itself: rules provisioned before their data sources exist would stop
  // its start, and a developer's stage makes them through the API after.
  const alerting = yield* GrafanaAlerting(stage, settings.kind, !viaApi);
  const image = yield* ConfigImage("GrafanaImage", "grafana", { dashboards, datasources, alerting: alerting.folder });
  const data = yield* Docker.Volume("GrafanaData", engine);
  const service = yield* Docker.Service("Grafana", {
    context: swarm,
    image: image.imageRef,
    replicas: 1,
    environment: {
      GF_SECURITY_ADMIN_USER: "admin",
      GF_SECURITY_ADMIN_PASSWORD: password,
      GF_AUTH_ANONYMOUS_ENABLED: "false",
      GF_USERS_ALLOW_SIGN_UP: "false",
      GF_ANALYTICS_REPORTING_ENABLED: "false",
      GF_ANALYTICS_CHECK_FOR_UPDATES: "false",
      GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES: "false",
      GF_PLUGINS_PREINSTALL_AUTO_UPDATE: "false",
      GF_NEWS_NEWS_FEED_ENABLED: "false",
      ...goMemoryLimit("grafana"),
      ...alerting.environment,
    },
    volumes: [{ hostPath: data.name, containerPath: "/var/lib/grafana" }],
    networks: [
      { name: network.name },
      // On a server, the tunnel's connector reaches it as `grafana` here.
      ...(edge === undefined ? [] : [{ name: edge.name, aliases: [edgeOrigins.grafana.alias] }]),
    ],
    // On a server nothing is published: the tunnel reaches it.
    ports: viaApi ? [{ internal: 3000 }] : [],
    placement: { constraints: ["node.role==manager"] },
    healthcheck: {
      cmd: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:3000/api/health"],
      interval: "10s",
      timeout: "5s",
      retries: 5,
      startPeriod: "60s",
    },
  });

  if (viaApi) {
    const url = service.ports.pipe(Output.map((ports) => `http://localhost:${ports[0]?.external ?? 3000}`));
    const declare = (definition: (typeof dataSources)[number], at: Output.Output<string>) =>
      DataSource(`GrafanaDataSource${definition.name}`, {
        grafana: { url: at, user: "admin", password },
        ...definition,
        access: "proxy",
      });
    // Grafana makes a data source the default when there is none yet, and
    // has one default at most: the default one is made first, and the
    // others wait for it (their address is read through it), or a race
    // among them could leave none.
    const byDefault = dataSources.filter((definition) => definition.isDefault);
    const made = yield* Effect.forEach(byDefault, (definition) => declare(definition, url));
    const after = Output.all(url, ...made.map((source) => source.uid)).pipe(Output.map(([address]) => address ?? ""));
    for (const definition of dataSources.filter((each) => !each.isDefault)) {
      yield* declare(definition, after);
    }
  }
  return service;
});
