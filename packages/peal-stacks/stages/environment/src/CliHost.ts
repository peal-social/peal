import * as Cloudflare from "@alchemy.run/cloudflare";
import type { Input } from "alchemy/Input";
import * as RemovalPolicy from "alchemy/RemovalPolicy";
import * as Effect from "effect/Effect";
import { type EnvironmentSettings, hostOf } from "./Settings.ts";

/**
 * Where the install scripts are: the assets of the command line's latest
 * release, which carries the scripts it was built with (the Release
 * workflow puts them beside the executables, in SHA256SUMS and the
 * attestation). The repository's latest release is always the command
 * line's: the SDK's are never marked latest.
 */
export const cliReleaseDownloads = "https://github.com/peal-social/peal/releases/latest/download";

/** The command line's install page, where a browser lands. */
export const cliDocs = "https://docs.peal.social/peal-api/cli";

/**
 * The Worker's module: plain JavaScript, uploaded as it is (no bundling).
 * It holds no script itself, so what a reader runs is always a reviewed,
 * released file, never a branch:
 *
 * - `/install.sh` and `/install.ps1` redirect (302) to the latest
 *   release's copy;
 * - `/` redirects curl and Wget to `install.sh`, PowerShell to
 *   `install.ps1`, and anything else (a browser) to the docs;
 * - anything else is 404, and any method but GET and HEAD 405.
 *
 * Redirects are cached five minutes at most, so a new release is picked up
 * soon after it is published.
 */
export const cliWorkerSource = (downloads: string, docs: string): string => `
const downloads = ${JSON.stringify(downloads)};
const docs = ${JSON.stringify(docs)};
const scripts = new Set(["install.sh", "install.ps1"]);

const redirect = (location) =>
  new Response(null, {
    status: 302,
    headers: { location, "cache-control": "public, max-age=300" },
  });

const scriptFor = (userAgent) => {
  if (/^(curl|wget)\\//i.test(userAgent)) return "install.sh";
  if (/powershell/i.test(userAgent)) return "install.ps1";
  return undefined;
};

export default {
  fetch(request) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed\\n", {
        status: 405,
        headers: { allow: "GET, HEAD", "content-type": "text/plain; charset=utf-8" },
      });
    }
    const path = new URL(request.url).pathname.replace(/^\\/+/, "");
    if (scripts.has(path)) return redirect(downloads + "/" + path);
    if (path === "") {
      const script = scriptFor(request.headers.get("user-agent") ?? "");
      return redirect(script === undefined ? docs : downloads + "/" + script);
    }
    return new Response("Not found: the install scripts are /install.sh and /install.ps1\\n", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};
`;

/**
 * The command line's install host (`cli.<domain>`, where the settings name
 * one): a Worker on its custom domain, which Cloudflare gives its DNS
 * record and certificate, and no workers.dev address. The Workers free
 * plan covers it (100,000 requests a day).
 *
 * Marked `RemovalPolicy.retain()` as Step 1 of migrating ownership from
 * `Environment` to `Sites` without deleting `peal-production-cli` or dropping
 * `cli.peal.social` during the handoff.
 */
export const cliHost = (settings: EnvironmentSettings, label: string, zoneId: Input<string>) =>
  Cloudflare.Worker("CliHost", {
    name: `peal-${settings.environment}-cli`,
    script: cliWorkerSource(cliReleaseDownloads, cliDocs),
    compatibility: { date: "2026-11-01" },
    workersDev: false,
    domain: { name: hostOf(settings, label), zoneId },
  }).pipe(RemovalPolicy.retain(), Effect.as(hostOf(settings, label)));
