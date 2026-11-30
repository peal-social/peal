import { Stage } from "alchemy/Stage";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import { kindOf, localSecrets, serverEnvironment, settingsOf } from "peal-server/Docker/Settings";

/**
 * The stage's plain settings as a source of `Config`, first in the stack's
 * `secrets` list: the server's `Config` reads at deploy find them, and
 * Alchemy binds what they read into the services
 * (`alchemy.run/environments/secret-providers`, "Bring your own source").
 * A developer's stage adds the synthetic secrets it derives from its name
 * (`localSecrets`). A `.env` file and the process environment come after
 * it, so either overrides a setting for one deploy, and they hold a
 * server's secret settings (`PEAL_DOCKER_HOST`, `PEAL_TOKEN_KEYS`,
 * `DOCS_ANTHROPIC_API_KEY`, …), which never are here.
 */
export const StageSettings = ConfigProvider.layerAdd(
  Effect.gen(function* () {
    const stage = yield* Stage;
    return ConfigProvider.fromEnv({
      env: {
        ...serverEnvironment(settingsOf(stage)),
        ...(kindOf(stage) === "local" ? localSecrets(stage) : {}),
      },
    });
  }),
  { asPrimary: true },
);
