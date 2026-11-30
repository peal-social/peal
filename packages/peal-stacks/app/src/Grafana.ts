import { fileURLToPath } from "node:url";
import * as Docker from "@alchemy.run/docker";
import { makeRandom } from "alchemy";
import * as Effect from "effect/Effect";
import { onEngine, Swarm } from "peal-server/Docker/Engine";
import { ConfigImage } from "./ConfigImage.ts";
import { Observability } from "./Observability.ts";

/** The server's dashboards, provisioned read-only in the folder Peal. */
const dashboards = fileURLToPath(new URL("../../../peal-server/grafana", import.meta.url));

/**
 * Grafana, on a port the swarm picks (the stack's `grafana` output), with
 * the data sources and the server's dashboards provisioned from its image.
 * Its `admin` password is generated once and kept in the stack's state; no
 * one signs in without it.
 */
export const Grafana = Effect.gen(function* () {
  const swarm = yield* Swarm;
  const network = yield* Observability;
  const password = yield* makeRandom("GrafanaAdminPassword", { bytes: 24 });
  const image = yield* ConfigImage("GrafanaImage", "grafana", { dashboards });
  const data = yield* Docker.Volume("GrafanaData", onEngine);
  return yield* Docker.Service("Grafana", {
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
    },
    volumes: [{ hostPath: data.name, containerPath: "/var/lib/grafana" }],
    networks: [{ name: network.name }],
    ports: [{ internal: 3000 }],
    placement: { constraints: ["node.role==manager"] },
    healthcheck: {
      cmd: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:3000/api/health"],
      interval: "10s",
      timeout: "5s",
      retries: 5,
      startPeriod: "60s",
    },
  });
});
