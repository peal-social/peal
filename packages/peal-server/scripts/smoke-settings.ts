/**
 * What the smoke test (`smoke.ts`) reads from its arguments and its
 * environment, apart so a test checks it.
 *
 *     bun scripts/smoke.ts <api url> [mail catcher url] [public origin]
 *
 * - `SHORT_LINK_BASE`, the server's own setting: where the stage's short
 *   links live (`https://peal.link` on production), under which an unknown
 *   code must answer 404 `not_found`. Without it, the Api's `/l/`, as the
 *   local entry and a developer's stage serve them.
 * - `PEAL_SMOKE_EMAIL`: the address the made-up person signs up at, else
 *   Resend's address that accepts every mail and reaches no one when no
 *   mail catcher is given, and a made-up one when one is.
 */
export interface SmokeSettings {
  readonly url: string;
  readonly mail: string | undefined;
  readonly origin: string;
  readonly run: string;
  readonly email: string;
  readonly unknownShortLink: string;
}

/** What a smoke key may do, and what the steps that run with it need: reading its workspace, and one file's life. */
export const smokeKeyPermissions: ReadonlyArray<string> = [
  "member:read",
  "media:read",
  "media:upload",
  "media:delete",
];

export const smokeSettings = (
  argv: ReadonlyArray<string>,
  env: Readonly<Record<string, string | undefined>>,
  now: number,
): SmokeSettings => {
  const url = (argv[0] ?? env["PEAL_URL"] ?? "http://localhost:8787").replace(/\/+$/u, "");
  const mail = argv[1] ?? env["PEAL_MAIL_URL"];
  const origin = argv[2] ?? env["PEAL_ORIGIN"] ?? new URL(url).origin;
  const run = `smoke-${now}`;
  const email =
    env["PEAL_SMOKE_EMAIL"] ??
    (mail === undefined ? `delivered+${run}@resend.dev` : `owner-${run}@example.test`);
  const base = env["SHORT_LINK_BASE"] ?? `${url}/l/`;
  const unknownShortLink = `${base.endsWith("/") ? base : `${base}/`}0000000`;
  return { url, mail, origin, run, email, unknownShortLink };
};
