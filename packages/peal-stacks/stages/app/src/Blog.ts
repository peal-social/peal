import * as Docker from "@alchemy.run/docker";
import { makeRandom } from "alchemy";
import * as Output from "alchemy/Output";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { EdgeNetwork, edgeOrigins } from "peal-server/Docker/Edge";
import { Engine, Swarm } from "peal-server/Docker/Engine";
import { MemoryBudget, nodeMemoryOptions } from "peal-server/Docker/Memory";
import { alias as postgresAlias, Postgres } from "peal-server/Docker/Postgres";
import { Settings } from "peal-server/Docker/Settings";
import { CollectorRuns, collectorUrl } from "peal-server/Telemetry";
import { TelemetryNetwork } from "./Collector.ts";
import type { AppInputs } from "./Inputs.ts";
import { RepositoryImage } from "./RepositoryImage.ts";
import { releaseOf } from "./Secrets.ts";

const blogRole = "peal_blog";

/**
 * Makes the blog's role and database on the stack's Postgres, or brings the
 * role's password in step: idempotent SQL, run by `psql` from Postgres's own
 * image as a one-shot container on the blog's database network. A swarm
 * service would be restarted when it exits; a container ends and stays
 * ended, and runs again only when its props change (a new password, a new
 * image).
 */
const setupScript = `
until pg_isready --host=${postgresAlias} --username=peal --dbname=peal --quiet; do sleep 2; done
psql --host=${postgresAlias} --username=peal --dbname=peal -v ON_ERROR_STOP=1 -v blog_password="$BLOG_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE ${blogRole} LOGIN PASSWORD %L', :'blog_password') WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${blogRole}') \\gexec
SELECT format('ALTER ROLE ${blogRole} PASSWORD %L', :'blog_password') \\gexec
SELECT 'CREATE DATABASE ${blogRole} OWNER ${blogRole}' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = '${blogRole}') \\gexec
SQL
`;

/** EmDash's key from 32 random bytes as hex: `emdash_enc_v1_` and the bytes in base64url. */
export const emdashKeyOf = (hex: string): string =>
  `emdash_enc_v1_${Buffer.from(hex, "hex").toString("base64url")}`;

/**
 * Peal's own blog (`packages/peal-docker/blog.Dockerfile`): EmDash on
 * Astro's Node server, its database and role on the stack's Postgres
 * (reached on a network the blog and Postgres alone share), its own bucket
 * from the Environment stack, its editors' sessions on a volume. The
 * tunnel's connector reaches it on the blog's edge network. Its mail goes
 * through Resend's SMTP relay with a key of its own,
 * `PEAL_BLOG_RESEND_API_KEY`, when that secret setting is given; never the
 * server's.
 */
export const Blog = (inputs: AppInputs) =>
  Effect.gen(function* () {
    const engine = yield* Engine;
    const swarm = yield* Swarm;
    const settings = yield* Settings;
    const budget = yield* MemoryBudget;
    const postgres = yield* Postgres;
    if (postgres.blogNetwork === undefined) {
      return yield* Effect.die(
        new Error("The blog needs its database network: the stage's settings turn the blog off."),
      );
    }
    const password = yield* makeRandom("BlogDatabasePassword", { bytes: 24 });
    // EmDash's key for the secrets saved in its admin, `emdash_enc_v1_` and
    // 32 random bytes in base64url, generated once in the stack's state;
    // `PEAL_BLOG_ENCRYPTION_KEY` from the operator's environment wins (a
    // move that keeps what the admin saved, CUTOVER.md).
    const givenKey = yield* Config.option(Config.Redacted("PEAL_BLOG_ENCRYPTION_KEY"));
    const encryptionKey = Option.isSome(givenKey)
      ? givenKey.value
      : Output.map(yield* makeRandom("BlogEncryptionKey", { bytes: 32 }), (hex) =>
          hex.pipe(Redacted.value, emdashKeyOf, Redacted.make),
        );
    const mailKey = yield* Config.option(Config.Redacted("PEAL_BLOG_RESEND_API_KEY"));

    yield* Docker.Container("BlogDatabaseSetup", {
      ...engine,
      image: postgres.image.imageRef,
      command: ["sh", "-c", setupScript],
      environment: { PGPASSWORD: postgres.password, BLOG_PASSWORD: password },
      networks: [{ name: postgres.blogNetwork.name }],
      readOnlyRootFilesystem: true,
      tmpfs: [{ path: "/tmp", size: "16m" }],
      noNewPrivileges: true,
      restart: "no",
      start: true,
    });

    const network = yield* EdgeNetwork(edgeOrigins.blog.network);
    const exportsTelemetry = yield* CollectorRuns;
    const telemetry = exportsTelemetry ? yield* TelemetryNetwork : undefined;
    const image = yield* RepositoryImage("BlogImage", "blog", { BLOG_SITE_URL: settings.siteUrl });
    const sessions = yield* Docker.Volume("BlogSessions", engine);
    const scratch = yield* Docker.Volume("BlogScratch", engine);
    const release = yield* releaseOf;
    return yield* Docker.Service("Blog", {
      context: swarm,
      image: image.imageRef,
      replicas: 1,
      environment: {
        PGHOST: postgresAlias,
        PGPORT: "5432",
        PGDATABASE: blogRole,
        PGUSER: blogRole,
        PGPASSWORD: password,
        BLOG_SITE_URL: settings.siteUrl,
        EMDASH_SITE_URL: settings.siteUrl,
        EMDASH_ENCRYPTION_KEY: encryptionKey,
        EMDASH_TRUSTED_PROXY_HEADERS: "cf-connecting-ip",
        S3_ENDPOINT: inputs.r2Endpoint,
        S3_BUCKET: inputs.blog.bucket,
        S3_ACCESS_KEY_ID: inputs.blog.key.accessKeyId,
        S3_SECRET_ACCESS_KEY: inputs.blog.key.secretAccessKey,
        S3_REGION: "auto",
        BLOG_APP_URL: settings.publicUrl,
        BLOG_DOCS_URL: settings.docsUrl,
        OTEL_SERVICE_NAME: "peal-blog",
        OTEL_SERVICE_VERSION: release,
        ...(exportsTelemetry ? { OTEL_EXPORTER_OTLP_ENDPOINT: collectorUrl } : {}),
        NODE_OPTIONS: nodeMemoryOptions(budget, "blog"),
        ...(mailKey._tag === "Some"
          ? {
              EMAIL_SMTP_HOST: "smtp.resend.com",
              EMAIL_SMTP_PORT: "465",
              EMAIL_SMTP_SECURE: "tls",
              EMAIL_SMTP_USER: "resend",
              EMAIL_SMTP_PASS: mailKey.value,
              EMAIL_SMTP_FROM: settings.mailFrom,
            }
          : {}),
      },
      networks: [
        { name: network.name, aliases: [edgeOrigins.blog.alias] },
        { name: postgres.blogNetwork.name },
        ...(telemetry === undefined ? [] : [{ name: telemetry.name }]),
      ],
      volumes: [
        // Signed-in editors' sessions, kept across releases.
        {
          hostPath: sessions.name,
          containerPath: "/app/packages/peal-blog/node_modules/.astro/sessions",
        },
        { hostPath: scratch.name, containerPath: "/tmp" },
      ],
      readOnlyRootFs: true,
      healthcheck: {
        cmd: [
          "CMD",
          "node",
          "--eval",
          'fetch("http://127.0.0.1:4324/_emdash/api/health").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1));',
        ],
        interval: "10s",
        timeout: "5s",
        retries: 3,
        startPeriod: "60s",
      },
      updateConfig: { parallelism: 1, order: "start-first", failureAction: "rollback" },
      stopGracePeriod: "30s",
    });
  });
