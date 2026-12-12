import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Docker from "@alchemy.run/docker";
import * as Alchemy from "alchemy";
import type { Input } from "alchemy/Input";
import * as Output from "alchemy/Output";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Config from "effect/Config";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { findRepositoryRoot } from "peal-stacks-topology";
import { caddyfile } from "./Caddyfile.ts";
import { defaultCanaryTargets } from "./CanaryWorker.ts";
import {
  accessSecretsOf,
  alertingOf,
  heartbeatSecretOf,
  monitorConfig,
  statusConfig,
} from "./Gatus.ts";
import { type AlertingSetting, alertingSettings, type UptimeSettings } from "./Settings.ts";

/** The status page's mark, icon and fonts, from the repository's `packages` (DESIGN.md). */
const brandFiles: ReadonlyArray<{ readonly from: string; readonly to: string }> = [
  { from: "peal-site/public/favicon.svg", to: "mark.svg" },
  { from: "peal-site/public/apple-touch-icon.png", to: "apple-touch-icon.png" },
  {
    from: "peal-ui/node_modules/geist/dist/fonts/geist-sans/Geist-Variable.woff2",
    to: "geist.woff2",
  },
  {
    from: "peal-ui/node_modules/geist/dist/fonts/geist-mono/GeistMono-Variable.woff2",
    to: "geist-mono.woff2",
  },
  { from: "peal-ui/node_modules/geist/LICENSE.txt", to: "geist-license.txt" },
];

/** The status page's own style sheet. */
const statusCssFile = fileURLToPath(new URL("../files/status.css", import.meta.url));

/** The Uptime stack's own Dockerfiles (`docker/uptime-{caddy,gatus}.Dockerfile`). */
export const uptimeDockerfile = (name: "gatus" | "caddy"): string =>
  fileURLToPath(new URL(`../docker/uptime-${name}.Dockerfile`, import.meta.url));

/**
 * An image built on the server's engine from its Dockerfile in
 * `global/uptime/docker/` (`uptime-<name>.Dockerfile`, a pinned base) and
 * files this stack writes: the files go to a folder of their own, which is
 * the build context, and the tag is a hash of all of it, so a deploy that
 * changes nothing builds nothing, and a changed file rolls its container
 * over.
 */
const encoder = new TextEncoder();

/** The bytes of `parts` one after the other, strings as UTF-8. */
const concatenated = (parts: ReadonlyArray<string | Uint8Array>): Uint8Array => {
  const chunks = parts.map((part) => (Predicate.isString(part) ? encoder.encode(part) : part));
  const bytes = new Uint8Array(chunks.reduce((length, chunk) => length + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
};

const builtImage = (
  id: string,
  context: Docker.Context,
  name: "gatus" | "caddy",
  files: ReadonlyArray<{ readonly path: string; readonly content: string | Uint8Array }>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dockerfile = yield* fs.readFileString(uptimeDockerfile(name)).pipe(Effect.orDie);
    const path = yield* Path.Path;
    const hashed = concatenated([
      dockerfile,
      ...files.flatMap((file) => [file.path, "\0", file.content, "\0"]),
    ]);
    const tag = (yield* Effect.flatMap(Digest.Digest, (digest) =>
      digest.digestHex(Digest.sha256, hashed),
    ).pipe(Effect.provide(Digest.layerWebCrypto))).slice(0, 16);
    const folder = path.join(tmpdir(), `peal-uptime-${id.toLowerCase()}-${tag}`);
    // The text of its Dockerfile in peal-docker, copied into the context:
    // with the Dockerfile outside it, a server's engine gave the image a
    // new id though nothing had changed, rolling its service.
    yield* writtenContext(folder, files, dockerfile);
    return yield* Docker.Image(id, {
      context,
      name: `peal-uptime-${id.toLowerCase().replace(/image$/, "")}`,
      tag,
      build: { context: folder, dockerfile: path.join(folder, "Dockerfile") },
    });
  });

/** Writes an image's build context: its files, then its Dockerfile. */
const writtenContext = Effect.fn("writtenContext")(function* (
  folder: string,
  files: ReadonlyArray<{ readonly path: string; readonly content: string | Uint8Array }>,
  dockerfile: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const file of files) {
    yield* fs.makeDirectory(path.join(folder, file.path, ".."), { recursive: true });
    yield* Predicate.isString(file.content)
      ? fs.writeFileString(path.join(folder, file.path), file.content)
      : fs.writeFile(path.join(folder, file.path), file.content);
  }
  yield* fs.writeFileString(path.join(folder, "Dockerfile"), dockerfile);
}, Effect.orDie);

/** The status page's style sheet, and its mark, icon and fonts, as the images take them. */
const repositoryFiles = Effect.fn("repositoryFiles")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const packages = path.join(findRepositoryRoot(), "packages");
  const css = yield* fs.readFileString(statusCssFile);
  const brand = yield* Effect.forEach(
    brandFiles,
    (file) =>
      fs
        .readFile(path.join(packages, file.from))
        .pipe(Effect.map((content) => ({ path: `brand/${file.to}`, content }))),
    { concurrency: 1 },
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
/** The canary's targets, as its `CANARY_TARGETS_JSON` holds them. */
const CanaryTargets = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    url: Schema.String,
    expectJsonArray: Schema.optionalKey(Schema.Boolean),
  }),
);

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
    const monitorEnvironment: Record<string, Input<string | Redacted.Redacted<string>>> = {};
    monitorEnvironment["GATUS_CONFIG_PATH"] = "/config/config.yaml";
    for (const [key, value] of Object.entries(alertingValues)) {
      if (value !== undefined) monitorEnvironment[key] = value;
    }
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
    const monitorImage = yield* builtImage(
      "MonitorImage",
      context,
      "gatus",
      gatusFiles(monitorConfig(settings, alerting)),
    );
    const statusImage = yield* builtImage(
      "StatusImage",
      context,
      "gatus",
      gatusFiles(statusConfig(settings, css)),
    );
    const caddyImage = yield* builtImage("CaddyImage", context, "caddy", [
      { path: "Caddyfile", content: caddyfile(settings) },
      ...brand,
    ]);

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
      environment: monitorEnvironment,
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

    // Independent external dead-man's-switch on Cloudflare Workers Cron (*/5 * * * *),
    // outside the Hetzner sandbox host, probing production /api/ready, status.peal.social,
    // and Gatus itself so a sandbox server outage never silences uptime monitoring.
    const productionEnv = settings.environments.find((env) => env.name === "production");
    const canaryTargets = defaultCanaryTargets(
      `https://${productionEnv?.hostnames.app ?? "app.peal.social"}`,
      settings.statusHostname,
    );
    const canaryEnv: Record<string, string | Redacted.Redacted<string>> = {};
    canaryEnv["CANARY_TARGETS_JSON"] = yield* Schema.encodeEffect(
      Schema.fromJsonString(CanaryTargets),
    )(canaryTargets).pipe(Effect.orDie);
    if (alertingValues.SLACK_ALERTS_WEBHOOK_URL !== undefined) {
      canaryEnv["SLACK_WEBHOOK_URL"] = alertingValues.SLACK_ALERTS_WEBHOOK_URL;
    }
    if (alertingValues.TELEGRAM_BOT_TOKEN !== undefined) {
      canaryEnv["TELEGRAM_BOT_TOKEN"] = alertingValues.TELEGRAM_BOT_TOKEN;
    }
    if (alertingValues.TELEGRAM_CHAT_ID !== undefined) {
      canaryEnv["TELEGRAM_CHAT_ID"] = alertingValues.TELEGRAM_CHAT_ID;
    }
    const canary = yield* Cloudflare.Worker("Canary", {
      name: "peal-uptime-canary",
      main: fileURLToPath(new URL("./CanaryWorker.ts", import.meta.url)),
      crons: ["*/5 * * * *"],
      env: canaryEnv,
    });

    return {
      heartbeatUrl: `https://${settings.hostname}/api/v1/endpoints/<group>_alerting-heartbeat/external`,
      statusPage: `https://${settings.statusHostname}/`,
      alerting: alerting.telegram ? "telegram" : "off",
      productionHeartbeatToken: heartbeats["production"],
      monitor: monitor.name,
      canary: canary.workerName,
    };
  });
