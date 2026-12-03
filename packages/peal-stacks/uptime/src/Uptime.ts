import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Docker from "@alchemy.run/docker";
import * as Alchemy from "alchemy";
import type { Input } from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import type * as Redacted from "effect/Redacted";
import { brandRoot, caddyfile } from "./Caddyfile.ts";
import {
  accessSecretsOf,
  alertingOf,
  heartbeatSecretOf,
  monitorConfig,
  statusConfig,
} from "./Gatus.ts";
import { type AlertingSetting, alertingSettings, type UptimeSettings } from "./Settings.ts";

/** Each image, pinned by digest. */
export const images = {
  gatus:
    "twinproduction/gatus:v5.38.0@sha256:085ed63da963728965d00a3c78aa6167e3bf135218485b893201758e079e8415",
  caddy:
    "caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0",
} as const;

const packages = fileURLToPath(new URL("../../../", import.meta.url));

/** The status page's mark, icon and fonts, from the repository (DESIGN.md). */
const brandFiles: ReadonlyArray<{ readonly from: string; readonly to: string }> = [
  { from: join(packages, "peal-web/src/app/icon.svg"), to: "mark.svg" },
  { from: join(packages, "peal-web/src/app/apple-icon.png"), to: "apple-touch-icon.png" },
  {
    from: join(packages, "peal-ui/node_modules/geist/dist/fonts/geist-sans/Geist-Variable.woff2"),
    to: "geist.woff2",
  },
  {
    from: join(
      packages,
      "peal-ui/node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2",
    ),
    to: "geist-mono.woff2",
  },
  { from: join(packages, "peal-ui/node_modules/geist/LICENSE.txt"), to: "geist-license.txt" },
];

/** The status page's own style sheet. */
const statusCssFile = fileURLToPath(new URL("../files/status.css", import.meta.url));

/**
 * An image built on the server's engine from a pinned base and files this
 * stack writes: the files go to a folder of their own, which is the build
 * context, and the tag is a hash of all of it, so a deploy that changes
 * nothing builds nothing, and a changed file rolls its container over.
 */
const builtImage = (
  id: string,
  context: Docker.Context,
  base: string,
  files: ReadonlyArray<{ readonly path: string; readonly content: string | Uint8Array }>,
  lines: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const dockerfile = [`FROM ${base}`, ...lines, ""].join("\n");
    const hash = createHash("sha256").update(dockerfile);
    for (const file of files) hash.update(file.path).update("\0").update(file.content).update("\0");
    const tag = hash.digest("hex").slice(0, 16);
    const folder = join(tmpdir(), `peal-uptime-${id.toLowerCase()}-${tag}`);
    yield* writtenContext(folder, files, dockerfile);
    return yield* Docker.Image(id, {
      context,
      name: `peal-uptime-${id.toLowerCase().replace(/image$/, "")}`,
      tag,
      build: { context: folder, dockerfile: join(folder, "Dockerfile") },
    });
  });

/** Writes an image's build context: its files, then its Dockerfile. */
const writtenContext = Effect.fn("writtenContext")(function* (
  folder: string,
  files: ReadonlyArray<{ readonly path: string; readonly content: string | Uint8Array }>,
  dockerfile: string,
) {
  const fs = yield* FileSystem.FileSystem;
  for (const file of files) {
    yield* fs.makeDirectory(join(folder, file.path, ".."), { recursive: true });
    yield* typeof file.content === "string"
      ? fs.writeFileString(join(folder, file.path), file.content)
      : fs.writeFile(join(folder, file.path), file.content);
  }
  yield* fs.writeFileString(join(folder, "Dockerfile"), dockerfile);
}, Effect.orDie);

/** The status page's style sheet, and its mark, icon and fonts, as the images take them. */
const repositoryFiles = Effect.fn("repositoryFiles")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const css = yield* fs.readFileString(statusCssFile);
  const brand = yield* Effect.forEach(brandFiles, (file) =>
    fs.readFile(file.from).pipe(Effect.map((content) => ({ path: `brand/${file.to}`, content }))),
  );
  return { css, brand };
}, Effect.orDie);

/** What every container shares: a read-only root, no capability, no new privilege, rotated logs. */
const hardened = {
  readOnlyRootFilesystem: true,
  tmpfs: [{ path: "/tmp", size: "16m" }],
  noNewPrivileges: true,
  capDrop: ["ALL"],
  restart: "unless-stopped" as const,
  logDriver: "local",
  logOptions: { "max-size": "10m", "max-file": "3" },
  start: true,
};

/** What the monitor reads of the stacks before it. */
export interface UptimeInputs {
  /** `ssh://ops@<host>` of the server it runs on: the Servers stack's `sshTarget`. */
  readonly host: Input<string>;
  /** Each environment's uptime service token, for the environments behind Access. */
  readonly accessTokens: Readonly<
    Record<
      string,
      { readonly clientId: Input<string>; readonly clientSecret: Input<Redacted.Redacted<string>> }
    >
  >;
}

/**
 * The uptime monitor, as plain containers on the server's engine: the
 * monitor's Gatus (every check, the heartbeats, the alerts), the status
 * page's Gatus (the public checks alone) and Caddy in front of both, the one
 * container that publishes a port to the world, 443.
 */
export const uptime = (settings: UptimeSettings, inputs: UptimeInputs) =>
  Effect.gen(function* () {
    const { css, brand } = yield* repositoryFiles();
    const context = yield* Docker.Context("Server", {
      name: "peal-uptime",
      docker: Output.interpolate`host=${inputs.host}`,
      description: "The uptime monitor's server",
    });

    // The alerting credentials that hold a value, by name.
    const alertingValues: Partial<Record<AlertingSetting, Redacted.Redacted<string>>> = {};
    for (const name of alertingSettings) {
      const value = yield* Config.option(Config.Redacted(name));
      if (value._tag === "Some") alertingValues[name] = value.value;
    }
    const alerting = alertingOf(
      settings,
      new Set(Object.keys(alertingValues) as Array<AlertingSetting>),
    );

    // Each heartbeat's token, generated once and kept in the stack's
    // encrypted state; the environment's alerting is given it.
    const heartbeats: Record<string, Input<Redacted.Redacted<string>>> = {};
    const monitorEnvironment: Record<string, Input<string | Redacted.Redacted<string>>> = {
      GATUS_CONFIG_PATH: "/config/config.yaml",
      ...alertingValues,
    };
    for (const environment of settings.environments) {
      if (environment.heartbeat) {
        const token = yield* Alchemy.makeRandom(`${environment.name}-heartbeat-token`);
        heartbeats[environment.name] = token;
        monitorEnvironment[heartbeatSecretOf(environment)] = token;
      }
      const access = accessSecretsOf(environment);
      if (access !== undefined) {
        const token = inputs.accessTokens[environment.name];
        if (token === undefined) {
          return yield* Effect.die(
            new Error(`${environment.name} is behind Access, and its uptime token is not known.`),
          );
        }
        monitorEnvironment[access.id] = token.clientId;
        monitorEnvironment[access.secret] = token.clientSecret;
      }
    }

    const network = yield* Docker.Network("Network", { context, name: "peal-uptime" });
    const on = (alias: string) => [{ name: network.name, aliases: [alias] }];

    const gatusFiles = (config: string) => [{ path: "config.yaml", content: config }];
    const gatusLines = ["COPY config.yaml /config/config.yaml"];
    const monitorImage = yield* builtImage(
      "MonitorImage",
      context,
      images.gatus,
      gatusFiles(monitorConfig(settings, alerting)),
      gatusLines,
    );
    const statusImage = yield* builtImage(
      "StatusImage",
      context,
      images.gatus,
      gatusFiles(statusConfig(settings, css)),
      gatusLines,
    );
    const caddyImage = yield* builtImage(
      "CaddyImage",
      context,
      images.caddy,
      [{ path: "Caddyfile", content: caddyfile(settings) }, ...brand],
      ["COPY Caddyfile /etc/caddy/Caddyfile", `COPY brand/ ${brandRoot}/`],
    );

    const monitorData = yield* Docker.Volume("MonitorData", {
      context,
      name: "peal-uptime-monitor",
    }).pipe(RemovalPolicy.retain());
    // Each container takes its image by its tag (content-addressed above):
    // given the image resource, it would be made again on every deploy.
    const monitor = yield* Docker.Container("Monitor", {
      ...hardened,
      context,
      name: "peal-uptime-monitor",
      image: monitorImage.imageRef,
      environment: monitorEnvironment as Record<string, string | Redacted.Redacted<string>>,
      volumes: [{ hostPath: monitorData.name, containerPath: "/data" }],
      networks: on("monitor"),
      // The private dashboard, on the loopback: `ssh -L 18080:127.0.0.1:18080`.
      ports: [{ external: `127.0.0.1:${settings.dashboardPort}`, internal: 8080 }],
      memory: "128m",
    });

    const statusData = yield* Docker.Volume("StatusData", { context, name: "peal-uptime-status" });
    yield* Docker.Container("Status", {
      ...hardened,
      context,
      name: "peal-uptime-status",
      image: statusImage.imageRef,
      environment: { GATUS_CONFIG_PATH: "/config/config.yaml" },
      volumes: [{ hostPath: statusData.name, containerPath: "/data" }],
      networks: on("status"),
      memory: "128m",
    });

    // The certificates, kept across deploys: Let's Encrypt limits how many
    // a name gets a week.
    const caddyData = yield* Docker.Volume("CaddyData", {
      context,
      name: "peal-uptime-caddy-data",
    }).pipe(RemovalPolicy.retain());
    const caddyConfig = yield* Docker.Volume("CaddyConfig", {
      context,
      name: "peal-uptime-caddy-config",
    });
    yield* Docker.Container("Caddy", {
      ...hardened,
      context,
      name: "peal-uptime-caddy",
      image: caddyImage.imageRef,
      capAdd: ["NET_BIND_SERVICE"],
      volumes: [
        { hostPath: caddyData.name, containerPath: "/data" },
        { hostPath: caddyConfig.name, containerPath: "/config" },
      ],
      networks: on("caddy"),
      ports: [{ external: 443, internal: 443 }],
      memory: "128m",
      healthcheck: {
        cmd: ["CMD", "wget", "-q", "-O", "/dev/null", "http://127.0.0.1:2019/config/"],
        interval: "10 seconds",
        timeout: "5 seconds",
        retries: 5,
        startPeriod: "30 seconds",
      },
    });

    return {
      heartbeatUrl: `https://${settings.hostname}/api/v1/endpoints/<group>_alerting-heartbeat/external`,
      statusPage: `https://${settings.statusHostname}/`,
      alerting: alerting.telegram ? "telegram" : "off",
      productionHeartbeatToken: heartbeats["production"],
      monitor: monitor.name,
    };
  });
