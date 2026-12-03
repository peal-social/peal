import * as Redacted from "effect/Redacted";
import { adminUser, type SshRoute } from "./Settings.ts";

/**
 * The SSH target a deploy's Docker context names (`host=ssh://…`): the
 * server's address while port 22 is open, or the tunnel's host name, which
 * the operator's `~/.ssh/config` proxies through `cloudflared access ssh`.
 */
export const sshTargetOf = (
  route: SshRoute,
  address: Redacted.Redacted<string>,
): Redacted.Redacted<string> =>
  Redacted.make(
    `ssh://${adminUser}@${route.via === "access" ? route.hostname : Redacted.value(address)}`,
  );
