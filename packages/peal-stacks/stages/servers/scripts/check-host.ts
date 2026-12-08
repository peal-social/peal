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
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { publicKeysOf } from "../src/Hetzner/FirstBoot.ts";
import { runOnHost } from "../src/Host/Remote.ts";
import { hostSteps } from "../src/Host/Steps.ts";
import { adminUser, isServerStage, serverSettings } from "../src/Settings.ts";

const stage = process.argv[2] ?? "";
if (!isServerStage(stage)) throw new Error("usage: bun scripts/check-host.ts sandbox|production");
const settings = serverSettings[stage];
const keys = publicKeysOf(process.env["PEAL_ADMIN_SSH_PUBLIC_KEYS"] ?? "");
if (keys.length === 0) throw new Error("PEAL_ADMIN_SSH_PUBLIC_KEYS names no key.");
const target =
  settings.ssh.via === "access"
    ? `ssh://${adminUser}@${settings.ssh.hostname}`
    : process.env["PEAL_HOST_TARGET"];
if (target === undefined || target === "")
  throw new Error(`The ${stage} server is reached at its address: set PEAL_HOST_TARGET.`);

const { statuses, stderr } = await Effect.runPromise(
  runOnHost(Redacted.make(target), hostSteps(settings.host, keys), "check").pipe(
    Effect.provide(PlatformServices),
  ),
);
for (const { status, step } of statuses) console.log(`${status.padEnd(7)} ${step}`);
const drift = statuses.filter(({ status }) => status !== "ok").length;
console.log(`${statuses.length} steps, ${drift} to change`);
if (stderr.trim() !== "") console.error(stderr.trim().slice(-4000));
