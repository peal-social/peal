import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

/**
 * Where the monitor's Docker context reaches the server's engine:
 * `PEAL_UPTIME_DOCKER_HOST` when the operator sets one, otherwise where the
 * Servers stack says SSH reaches the server (its `sshTarget`), which for the
 * sandbox is SSH's own tunnel behind Access, since port 22 is closed there.
 */
export const dockerHostOf = (
  configured: Option.Option<string>,
  sshTarget: Redacted.Redacted<string>,
): string => Option.getOrElse(configured, () => Redacted.value(sshTarget));
