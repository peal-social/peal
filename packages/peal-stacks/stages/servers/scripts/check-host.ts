import { PlatformServices } from "alchemy/Util/PlatformServices";
/**
 * Runs the `Host` configuration's checks on a server, reading only, and
 * prints each step's status: what a first deploy would change. A plan does
 * this for a configuration the state holds already; the first plan of a
 * server shows `Host` as a creation, which runs nothing on it.
 *
 *   bun scripts/check-host.ts <stage>
 *
 * The keys come from `PEAL_ADMIN_SSH_PUBLIC_KEYS`, as at deploy. The
 * server is reached as the stage's `ssh` says: the SSH name for a server
 * behind Access, or `PEAL_HOST_TARGET` (`ssh://ops@<address>`) for one
 * reached at its address. Nothing on the server changes.
 */
import * as Config from "effect/Config";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { publicKeysOf } from "../src/Hetzner/FirstBoot.ts";
import { runOnHost } from "../src/Host/Remote.ts";
import { hostSteps } from "../src/Host/Steps.ts";
import { adminUser, isServerStage, serverSettings } from "../src/Settings.ts";

/** The script was run without what it needs: its stage, the keys, or the server's address. */
class Usage extends Schema.TaggedError<Usage, { readonly brand: unique symbol }>()("Usage", {
  message: Schema.String,
}) {}

const main = Effect.gen(function* () {
  const stage = process.argv[2] ?? "";
  if (!isServerStage(stage)) {
    return yield* Usage.make({ message: "usage: bun scripts/check-host.ts sandbox|production" });
  }
  const settings = serverSettings[stage];
  const rawKeys = yield* Config.String("PEAL_ADMIN_SSH_PUBLIC_KEYS").pipe(Config.withDefault(""));
  const keys = publicKeysOf(rawKeys);
  if (keys.length === 0) {
    return yield* Usage.make({ message: "PEAL_ADMIN_SSH_PUBLIC_KEYS names no key." });
  }
  const target =
    settings.ssh.via === "access"
      ? `ssh://${adminUser}@${settings.ssh.hostname}`
      : yield* Config.String("PEAL_HOST_TARGET").pipe(Config.withDefault(""));
  if (target === "") {
    return yield* Usage.make({
      message: `The ${stage} server is reached at its address: set PEAL_HOST_TARGET.`,
    });
  }
  const { statuses, stderr } = yield* runOnHost(
    Redacted.make(target),
    hostSteps(settings.host, keys),
    "check",
  );
  for (const { status, step } of statuses) yield* Console.log(`${status.padEnd(7)} ${step}`);
  const drift = statuses.filter(({ status }) => status !== "ok").length;
  yield* Console.log(`${statuses.length} steps, ${drift} to change`);
  if (stderr.trim() !== "") yield* Console.error(stderr.trim().slice(-4000));
});

await Effect.runPromise(main.pipe(Effect.provide(PlatformServices)));
