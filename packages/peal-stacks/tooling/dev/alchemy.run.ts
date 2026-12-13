import * as Docker from "@alchemy.run/docker";
import * as Alchemy from "alchemy";
import { localState } from "alchemy/State";
import * as Effect from "effect/Effect";
import { DevServices } from "./src/Services.ts";
import { readDevSettings } from "./src/Settings.ts";

/**
 * The development stack: Postgres, the S3 store (SeaweedFS), Mailpit and
 * the payment provider's mock on this machine's engine, their ports on
 * 127.0.0.1 (../AGENTS.md). Its state is this checkout's own (`.alchemy/`).
 */
export default Alchemy.Stack(
  "Dev",
  {
    providers: Docker.providers(),
    state: localState(),
    secrets: [Alchemy.Secrets.DotEnv(), Alchemy.Secrets.ProcessEnv()],
  },
  Effect.gen(function* () {
    const settings = yield* readDevSettings;
    yield* DevServices(settings);

    return {
      databaseUrl: `postgres://${settings.postgres.user}:${settings.postgres.password}@127.0.0.1:${settings.postgres.port}/${settings.postgres.database}`,
      s3Endpoint: `http://127.0.0.1:${settings.s3.port}`,
      smtpUrl: `smtp://127.0.0.1:${settings.mailpit.smtpPort}`,
      mailpitUrl: `http://127.0.0.1:${settings.mailpit.port}`,
      stripeMockUrl: `http://127.0.0.1:${settings.stripeMock.port}`,
      ...(settings.telemetry.enabled
        ? {
            telemetryUi: `http://127.0.0.1:${settings.telemetry.uiPort}`,
            otlpEndpoint: `http://127.0.0.1:${settings.telemetry.httpPort}`,
          }
        : {}),
    };
  }),
);
