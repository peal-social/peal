import * as Docker from "@alchemy.run/docker";
import * as Effect from "effect/Effect";
import { Engine } from "peal-server/Docker/Engine";
import { MemoryBudget, dockerMemory } from "peal-server/Docker/Memory";
import { Network } from "peal-server/Docker/Postgres";
import { devServices, Settings } from "peal-server/Docker/Settings";

/**
 * The hardening every development service shares, as the production
 * services have it: a read-only root with a small scratch space, no new
 * privileges, restarted unless stopped, logs rotated.
 */
const hardened = {
  readOnlyRootFilesystem: true,
  tmpfs: [{ path: "/tmp", size: "64m" }],
  noNewPrivileges: true,
  restart: "unless-stopped" as const,
  logDriver: "local",
  logOptions: { "max-size": "10m", "max-file": "3" },
  start: true,
};

/** A health check's timing, as `packages/peal-docker/compose.yaml` has it. */
const timing = {
  interval: "10 seconds",
  timeout: "5 seconds",
  retries: 5,
  startPeriod: "60 seconds",
} as const;

/**
 * Ports on this machine's loopback only, each picked by Docker, so two
 * checkouts never collide; the stack's outputs read them back.
 */
const loopback = (internal: number) => ({ external: "127.0.0.1:0", internal });

/**
 * Mailpit, the SMTP server a stage's mail goes to when it must reach no
 * one: a developer's stage, and a server's stage without a mail credential
 * (`Settings.mailCatcher`). A plain container on the server's network, as
 * `mailpit`, its ports on this engine's loopback alone: on a server, read
 * through an SSH port forward or the operators' door.
 */
export const MailCatcher = Effect.gen(function* () {
  const engine = yield* Engine;
  const budget = yield* MemoryBudget;
  const network = yield* Network;
  const on = (alias: string) => [{ name: network.name, aliases: [alias] }];
  const mailData = yield* Docker.Volume("MailpitData", engine);
  const mailpit = yield* Docker.Container("Mailpit", {
    ...engine,
    ...hardened,
    image:
      "axllent/mailpit:v1.34.0@sha256:23a2ef85bc50853ab3093645d1d64679afd8887e89da5e48a88940c172591a4e",
    environment: {
      MP_DATABASE: "/data/mailpit.db",
      MP_SMTP_AUTH_ACCEPT_ANY: "true",
      MP_SMTP_AUTH_ALLOW_INSECURE: "true",
      // Mailpit looks up each client's reverse DNS before greeting, which
      // takes seconds under a desktop engine.
      MP_SMTP_DISABLE_RDNS: "true",
    },
    volumes: [{ hostPath: mailData.name, containerPath: "/data" }],
    networks: on("mailpit"),
    ports: [loopback(1025), loopback(8025)],
    healthcheck: { cmd: ["CMD", "/mailpit", "readyz"], ...timing },
    memory: dockerMemory(budget, "mailCatcher"),
  });
  return mailpit;
});

/**
 * The development services, beside the server on a developer's engine, as
 * `packages/peal-docker/compose.yaml` runs them: Mailpit, the S3 store
 * (SeaweedFS) with its bucket, and the payment provider's mock. Plain
 * containers, not swarm services: a container publishes on the loopback
 * address alone, and takes the hardening options a service does not. They
 * join the server's network (attachable on these stages), where the server
 * reaches them by the aliases `Settings.devServices` names.
 */
export const DevServices = Effect.gen(function* () {
  const engine = yield* Engine;
  const settings = yield* Settings;
  const network = yield* Network;
  const on = (alias: string) => [{ name: network.name, aliases: [alias] }];

  const mailpit = yield* MailCatcher;

  // Master, volume server, filer and S3 gateway in one process; the key
  // pair becomes an admin identity, and the bucket is made at start.
  const storageData = yield* Docker.Volume("StorageData", engine);
  const storage = yield* Docker.Container("Storage", {
    ...engine,
    ...hardened,
    image:
      "chrislusf/seaweedfs:4.54@sha256:4b42c212543a0acd4c0e675215ecdcaf62a186ef98def76c7e12701871222d15",
    command: [
      "mini",
      "-dir=/data",
      `-bucket=${devServices.s3Bucket}`,
      "-webdav=false",
      "-admin.ui=false",
      "-s3.port.iceberg=0",
      "-s3.port.lance=0",
    ],
    environment: {
      AWS_ACCESS_KEY_ID: devServices.s3AccessKeyId,
      AWS_SECRET_ACCESS_KEY: devServices.s3SecretAccessKey,
    },
    volumes: [{ hostPath: storageData.name, containerPath: "/data" }],
    networks: on("seaweedfs"),
    // On the stage's own port: the URLs the server signs name it
    // (`PEAL_S3_PUBLIC_ENDPOINT`), so it is known before the deploy.
    ports: [
      settings.storagePort === undefined
        ? loopback(8333)
        : { external: `127.0.0.1:${settings.storagePort}`, internal: 8333 },
    ],
    // Healthy once the S3 gateway answers and the bucket exists.
    healthcheck: {
      cmd: [
        "CMD-SHELL",
        `curl --fail --silent --output /dev/null http://127.0.0.1:8333/healthz && curl --fail --silent --output /dev/null http://127.0.0.1:8888/buckets/${devServices.s3Bucket}/`,
      ],
      ...timing,
    },
  });

  // The payment provider's API with fixed answers. It keeps nothing.
  const paymentMock = yield* Docker.Container("PaymentMock", {
    ...engine,
    ...hardened,
    image:
      "stripe/stripe-mock:v0.206.0@sha256:aeb96b83e87a893d2ac005e363ac01ffa6e59a5ad85b49c155dfc9129de02e78",
    networks: on("stripe-mock"),
    ports: [loopback(12111)],
    healthcheck: { cmd: ["CMD-SHELL", "netstat -ltn | grep -q ':12111 '"], ...timing },
  });

  return { mailpit, storage, paymentMock };
});
