import * as Docker from "@alchemy.run/docker";
import { adopt } from "alchemy/AdoptPolicy";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";
import { type DevSettings, devContainers, devImages } from "./Settings.ts";

/**
 * Health checks probe every second while a service starts, so the stack is
 * ready as soon as it can be, then settle to every 10 seconds.
 */
const timing = {
  interval: "10 seconds",
  timeout: "5 seconds",
  retries: 5,
  startPeriod: "60 seconds",
  startInterval: "1 second",
} as const;

const restarted = {
  restart: "unless-stopped" as const,
  logDriver: "local",
  logOptions: { "max-size": "10m", "max-file": "3" },
  start: true,
};

/** A port on this machine's loopback only. */
const loopback = (external: number, internal: number) => ({
  external: `127.0.0.1:${external}`,
  internal,
});

/**
 * A volume by a fixed name, kept when the stack is destroyed and taken
 * back by the next deploy: `down` stops the services and keeps the data.
 */
const kept = (id: string, name: string) =>
  Docker.Volume(id, { name }).pipe(adopt(true), RemovalPolicy.retain(true));

/**
 * The development services, as plain containers on this machine's engine:
 * Postgres, the S3 store (SeaweedFS) with its bucket, Mailpit and the
 * payment provider's mock.
 */
export const DevServices = (settings: DevSettings) =>
  Effect.gen(function* () {
    const postgresData = yield* kept("PostgresData", "peal-dev-postgres");
    const postgres = yield* Docker.Container("Postgres", {
      ...restarted,
      name: devContainers.postgres,
      image: devImages.postgres,
      // One run of the server's tests holds up to about 80 connections, and
      // several share this Postgres: past PostgreSQL's 100, it refuses the
      // next.
      command: ["postgres", "-c", "max_connections=400"],
      environment: {
        POSTGRES_USER: settings.postgres.user,
        POSTGRES_PASSWORD: settings.postgres.password,
        POSTGRES_DB: settings.postgres.database,
      },
      ports: [loopback(settings.postgres.port, 5432)],
      // Postgres 18 images keep PGDATA in a versioned folder below this one.
      volumes: [{ hostPath: postgresData.name, containerPath: "/var/lib/postgresql" }],
      healthcheck: {
        cmd: [
          "CMD",
          "pg_isready",
          `--username=${settings.postgres.user}`,
          `--dbname=${settings.postgres.database}`,
        ],
        ...timing,
      },
    });

    // Master, volume server, filer and S3 gateway in one process; the key
    // pair becomes an admin identity, and the bucket is made at start.
    const storageData = yield* kept("StorageData", "peal-dev-seaweedfs");
    const seaweedfs = yield* Docker.Container("Storage", {
      ...restarted,
      name: devContainers.seaweedfs,
      image: devImages.seaweedfs,
      command: [
        "mini",
        "-dir=/data",
        `-bucket=${settings.s3.bucket}`,
        "-webdav=false",
        "-admin.ui=false",
        "-s3.port.iceberg=0",
        "-s3.port.lance=0",
      ],
      environment: {
        AWS_ACCESS_KEY_ID: settings.s3.accessKeyId,
        AWS_SECRET_ACCESS_KEY: settings.s3.secretAccessKey,
      },
      ports: [loopback(settings.s3.port, 8333), loopback(settings.s3.filerPort, 8888)],
      volumes: [{ hostPath: storageData.name, containerPath: "/data" }],
      // Healthy once the S3 gateway answers and the bucket exists.
      healthcheck: {
        cmd: [
          "CMD-SHELL",
          `curl --fail --silent --output /dev/null http://127.0.0.1:8333/healthz && curl --fail --silent --output /dev/null http://127.0.0.1:8888/buckets/${settings.s3.bucket}/`,
        ],
        ...timing,
      },
    });

    const mailData = yield* kept("MailpitData", "peal-dev-mailpit");
    const mailpit = yield* Docker.Container("Mailpit", {
      ...restarted,
      name: devContainers.mailpit,
      image: devImages.mailpit,
      environment: {
        MP_DATABASE: "/data/mailpit.db",
        MP_SMTP_AUTH_ACCEPT_ANY: "true",
        MP_SMTP_AUTH_ALLOW_INSECURE: "true",
        // Mailpit looks up each client's reverse DNS before greeting, which
        // takes about 10 seconds under a desktop engine and stalls the
        // email tests.
        MP_SMTP_DISABLE_RDNS: "true",
      },
      ports: [loopback(settings.mailpit.smtpPort, 1025), loopback(settings.mailpit.port, 8025)],
      volumes: [{ hostPath: mailData.name, containerPath: "/data" }],
      healthcheck: { cmd: ["CMD", "/mailpit", "readyz"], ...timing },
    });

    // Stripe's API as its OpenAPI document describes it, with fixed answers:
    // the billing tests check checkout and the customer portal against it,
    // and never reach Stripe. It keeps nothing.
    const stripeMock = yield* Docker.Container("PaymentMock", {
      ...restarted,
      name: devContainers.stripeMock,
      image: devImages.stripeMock,
      ports: [loopback(settings.stripeMock.port, 12_111)],
      healthcheck: {
        cmd: ["CMD-SHELL", "netstat -ltn | grep -q ':12111 '"],
        ...timing,
      },
    });

    const otelLgtm = settings.telemetry.enabled
      ? yield* Docker.Container("Telemetry", {
          ...restarted,
          name: devContainers.otelLgtm,
          image: devImages.otelLgtm,
          ports: [
            loopback(settings.telemetry.uiPort, 3000),
            loopback(settings.telemetry.grpcPort, 4317),
            loopback(settings.telemetry.httpPort, 4318),
          ],
          healthcheck: {
            cmd: [
              "CMD-SHELL",
              "curl --fail --silent --output /dev/null http://127.0.0.1:3000/api/health",
            ],
            ...timing,
          },
        })
      : undefined;

    return { postgres, seaweedfs, mailpit, stripeMock, otelLgtm };
  });
