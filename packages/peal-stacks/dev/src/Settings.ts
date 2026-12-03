import * as Config from "effect/Config";
import * as Effect from "effect/Effect";

/**
 * The images of the development services, pinned by tag and digest. The
 * App stack's developer stage runs the same ones (`app/src/DevServices.ts`).
 */
export const devImages = {
  postgres:
    "postgres:18.7-alpine@sha256:0115267ab5a509022df9319c77be365cef335adb71556c75f60f5360ee247e71",
  seaweedfs:
    "chrislusf/seaweedfs:4.54@sha256:4b42c212543a0acd4c0e675215ecdcaf62a186ef98def76c7e12701871222d15",
  mailpit:
    "axllent/mailpit:v1.34.0@sha256:23a2ef85bc50853ab3093645d1d64679afd8887e89da5e48a88940c172591a4e",
  stripeMock:
    "stripe/stripe-mock:v0.206.0@sha256:aeb96b83e87a893d2ac005e363ac01ffa6e59a5ad85b49c155dfc9129de02e78",
  otelLgtm:
    "grafana/otel-lgtm:0.11.4@sha256:518d264f8f57afd9f0f73b9b85a4e6440afec0254ea1d78a8333330070d40175",
} as const;

/** The containers' names: one development stack per machine, as its ports are. */
export const devContainers = {
  postgres: "peal-dev-postgres",
  seaweedfs: "peal-dev-seaweedfs",
  mailpit: "peal-dev-mailpit",
  stripeMock: "peal-dev-stripe-mock",
  otelLgtm: "peal-dev-otel-lgtm",
} as const;

/**
 * The ports, published on 127.0.0.1 only, and the synthetic credentials.
 * Each port is the service's usual one with a leading 1, clear of other
 * local stacks; each setting may change it.
 */
export interface DevSettings {
  readonly postgres: {
    readonly port: number;
    readonly user: string;
    readonly password: string;
    readonly database: string;
  };
  readonly s3: {
    readonly port: number;
    readonly filerPort: number;
    readonly bucket: string;
    readonly accessKeyId: string;
    readonly secretAccessKey: string;
  };
  readonly mailpit: { readonly smtpPort: number; readonly port: number };
  readonly stripeMock: { readonly port: number };
  /** Opt-in local OTLP stack (`PEAL_DEV_TELEMETRY=on`); off by default. */
  readonly telemetry: {
    readonly enabled: boolean;
    readonly uiPort: number;
    readonly grpcPort: number;
    readonly httpPort: number;
  };
}

const port = (name: string, fallback: number) =>
  Config.Port(name).pipe(Config.withDefault(fallback));
const text = (name: string, fallback: string) =>
  Config.String(name).pipe(Config.withDefault(fallback));

/** The development stack's settings, from the environment, with their defaults. */
export const readDevSettings = Effect.gen(function* () {
  return {
    postgres: {
      port: yield* port("PEAL_POSTGRES_PORT", 15_432),
      user: yield* text("PEAL_POSTGRES_USER", "peal"),
      password: yield* text("PEAL_POSTGRES_PASSWORD", "peal"),
      database: yield* text("PEAL_POSTGRES_DB", "peal"),
    },
    s3: {
      port: yield* port("PEAL_S3_PORT", 18_333),
      filerPort: yield* port("PEAL_SEAWEEDFS_FILER_PORT", 18_888),
      bucket: yield* text("PEAL_S3_BUCKET", "peal-media"),
      accessKeyId: yield* text("PEAL_S3_ACCESS_KEY_ID", "peal"),
      secretAccessKey: yield* text("PEAL_S3_SECRET_ACCESS_KEY", "peal-development-secret"),
    },
    mailpit: {
      smtpPort: yield* port("PEAL_SMTP_PORT", 11_025),
      port: yield* port("PEAL_MAILPIT_PORT", 18_025),
    },
    stripeMock: { port: yield* port("PEAL_STRIPE_MOCK_PORT", 12_111) },
    telemetry: {
      enabled:
        (yield* text("PEAL_DEV_TELEMETRY", "off")).trim().toLowerCase() === "on" ||
        (yield* text("PEAL_DEV_TELEMETRY", "off")).trim().toLowerCase() === "true",
      uiPort: yield* port("PEAL_OTEL_UI_PORT", 13_000),
      grpcPort: yield* port("PEAL_OTEL_GRPC_PORT", 14_317),
      httpPort: yield* port("PEAL_OTEL_HTTP_PORT", 14_318),
    },
  } satisfies DevSettings;
}).pipe(Effect.orDie);
