import { execFileSync } from "node:child_process";
import { Stage } from "alchemy/Stage";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { kindOf, localSecrets, serverEnvironment, settingsOf } from "peal-server/Docker/Settings";
import { repositoryRoot } from "./RepositoryImage.ts";

/**
 * The release a deploy gives the server's processes (`OTEL_SERVICE_VERSION`,
 * which staff's health page shows): the commit it deploys, its first twelve
 * characters. A server's stage deploys commits, so the same commit deployed
 * twice changes nothing.
 */
export const releaseOf = (): string =>
  execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { cwd: repositoryRoot, encoding: "utf8" }).trim();

/**
 * The stage's plain settings as a source of `Config`, first in the stack's
 * `secrets` list: the server's `Config` reads at deploy find them, and
 * Alchemy binds what they read into the services
 * (`alchemy.run/environments/secret-providers`, "Bring your own source").
 * A developer's stage adds the synthetic secrets it derives from its name
 * (`localSecrets`); a server's stage generates its own in its state
 * (`peal-server/Docker/StageSecrets`). A `.env` file and the process
 * environment come after it, so either overrides a setting for one deploy,
 * and they hold the secrets outside services issue (`PEAL_S3_*`,
 * `RESEND_API_KEY`, `STRIPE_*`, …), which never are here.
 */
export const StageSettings = ConfigProvider.layerAdd(
  Effect.gen(function* () {
    const stage = yield* Stage;
    return ConfigProvider.fromEnv({
      env: {
        ...serverEnvironment(settingsOf(stage)),
        ...(kindOf(stage) === "local" ? localSecrets(stage) : {}),
        OTEL_SERVICE_VERSION: releaseOf(),
      },
    });
  }),
  { asPrimary: true },
);
