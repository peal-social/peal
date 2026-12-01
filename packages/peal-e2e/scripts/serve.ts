// Serves Peal for the end-to-end tests: the server's local entry
// (`src/Dev.ts`: every model in memory, the fakes standing in for the
// platforms, the payment provider and the bucket, the test routes on) on a
// free port, and the web app's production build on the port given as the
// first argument, with /api pointed at that server. The e2e runner starts
// this script with the environment in e2e.config.ts and stops it when the
// run ends. A signal stops every process, and either one exiting stops the
// other.
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";

import { Schema } from "effect";

import { projectToken, startPostHog } from "./posthog.ts";
import { mailpitUrlFile, serverUrlFile } from "./run-files.ts";
import { startSite } from "./site.ts";

const packages = path.join(import.meta.dirname, "..", "..");

const PortSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 65_535, minimum: 1 })
);

const webPort = Schema.decodeUnknownSync(
  Schema.NumberFromString.pipe(Schema.decodeTo(PortSchema))
)(process.argv[2]);

const webUrl = `http://127.0.0.1:${String(webPort)}`;

// A port nothing listens on now, for the server. Another process could take
// it before the server binds it: the run then fails to start, and is rerun.
const freePort = async (): Promise<number> => {
  const probe = createServer();

  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");

  const { port } = Schema.decodeUnknownSync(
    Schema.Struct({ port: PortSchema })
  )(probe.address());

  probe.close();
  await once(probe, "close");

  return port;
};

// The emails go to a Mailpit: the one SMTP_URL and MAILPIT_URL name, as CI
// gives its own, or one this script starts in Docker on free ports and
// removes when the run ends. Its address is written for the journeys.
/** The Mailpit the run sends to: its SMTP and API addresses, and the container to remove, if it started one. */
interface Mailpit {
  readonly container: string | null;
  readonly smtp: string;
  readonly url: string;
}

const startMailpit = (): Mailpit => {
  const smtp = process.env["SMTP_URL"];
  const url = process.env["MAILPIT_URL"];

  if (smtp !== undefined && url !== undefined) {
    return { container: null, smtp, url };
  }

  const name = `peal-e2e-mailpit-${String(process.pid)}`;

  const started = spawnSync(
    "docker",
    [
      "run",
      "--detach",
      "--rm",
      "--name",
      name,
      "--env",
      "MP_SMTP_DISABLE_RDNS=true",
      "--publish",
      "127.0.0.1::1025",
      "--publish",
      "127.0.0.1::8025",
      "axllent/mailpit:v1.34.0",
    ],
    { encoding: "utf-8", timeout: 60_000 }
  );

  if (started.status !== 0) {
    throw new Error(`Mailpit did not start: ${started.stderr}`);
  }

  const portOf = (inner: number): string => {
    const answer = spawnSync("docker", ["port", name, String(inner)], {
      encoding: "utf-8",
      timeout: 10_000,
    });

    return (
      /:(?<port>\d+)\s*$/u.exec(answer.stdout.split("\n")[0] ?? "")?.groups?.[
        "port"
      ] ?? ""
    );
  };

  return {
    container: name,
    smtp: `smtp://127.0.0.1:${portOf(1025)}`,
    url: `http://127.0.0.1:${portOf(8025)}`,
  };
};

const mailpit = startMailpit();

// Product analytics is on, the web app's included, against a stand-in for
// PostHog (scripts/posthog.ts): the whole run measures, and asks each
// member on their home.
const posthog = await startPostHog();

// Picked once Mailpit's and the stand-in's ports are taken, so neither
// takes the server's.
const serverPort = await freePort();

mkdirSync(path.dirname(mailpitUrlFile), { recursive: true });

writeFileSync(mailpitUrlFile, mailpit.url);

writeFileSync(serverUrlFile, `http://127.0.0.1:${String(serverPort)}`);

const measured = {
  PEAL_POSTHOG_HOST: posthog.url,
  PEAL_POSTHOG_KEY: projectToken,
  // The site's events too, through the relay's site mode, and the link
  // a sign-up makes to the site's visitor.
  PEAL_POSTHOG_SITE: "on",
  PEAL_POSTHOG_WEB: "on",
};

// The server gets every variable the runner passed (PUBLIC_URL, the
// synthetic secrets and the rest), runs as `nx run peal-server:dev` does,
// and confirms each new address by email, as a deployed server does.
const server = spawn(process.execPath, ["src/Dev.ts"], {
  cwd: path.join(packages, "peal-server"),
  env: {
    ...process.env,
    ...measured,
    AUTH_IP_HEADERS: "cf-connecting-ip",
    AUTH_REQUIRE_EMAIL_VERIFICATION: "true",
    PEAL_POSTHOG_ENVIRONMENT: "e2e",
    // The in-memory bucket takes and serves files on the server's own
    // test route.
    PEAL_LOCAL_BUCKET_URL: `http://127.0.0.1:${String(serverPort)}/test/bucket/`,
    PEAL_TEST_ROUTES: "on",
    PORT: String(serverPort),
    PUBLIC_URL: webUrl,
    SMTP_URL: mailpit.smtp,
    TRUSTED_ORIGINS: webUrl,
  },
  stdio: "inherit",
});

// `next start` rather than the standalone server, which needs the static
// files copied beside it. Without --hostname it listens on every interface:
// bound to 127.0.0.1, Next rewrites each page to localhost, as an external
// URL, and the page redirects to itself.
const web = spawn(
  path.join(packages, "peal-web", "node_modules", ".bin", "next"),
  ["start", "--port", String(webPort)],
  {
    cwd: path.join(packages, "peal-web"),
    env: {
      HOME: process.env["HOME"] ?? "",
      NEXT_TELEMETRY_DISABLED: "1",
      PATH: process.env["PATH"] ?? "",
      PEAL_API_URL: `http://127.0.0.1:${String(serverPort)}`,
      ...measured,
      // The header the run's site gives the visitor's address in, as the
      // tunnel does in production.
      AUTH_IP_HEADERS: "cf-connecting-ip",
    },
    stdio: "inherit",
  }
);

// The marketing site, measured, its /pulse/ forwarded to the web app.
const site = await startSite(webPort);

const children: readonly ChildProcess[] = [server, web];

let stopping = false;

const stopAll = () => {
  stopping = true;

  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
    }
  }
};

process.once("SIGINT", stopAll);

process.once("SIGTERM", stopAll);

const exited = children.map(async (child) => {
  if (child.exitCode === null && child.signalCode === null) {
    await once(child, "exit");
  }
});

await Promise.race(exited);

// A process that exits before the runner asks is a failure.
process.exitCode = stopping ? 0 : 1;

stopAll();

await Promise.all(exited);

if (mailpit.container !== null) {
  spawnSync("docker", ["rm", "--force", mailpit.container], {
    timeout: 30_000,
  });
}

site.server.closeAllConnections();

site.server.close();

posthog.server.closeAllConnections();

posthog.server.close();
