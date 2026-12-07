import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
// Docker container, volume, tarball install and local Peal server lifecycle
// for the n8n end-to-end run (`n8n.mts`).
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { chmodSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { Effect, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";

// n8n's `latest` release, the line `n8n-workflow` and `@n8n/node-cli`
// follow in package.json, pinned by the digest of its index.
const image =
  "n8nio/n8n:2.50.6@sha256:ef1beab04097e3200cc9a595b23ae98aa8922da6b1ee63908482eaae139ab0df";

const nodeRoot = path.resolve(import.meta.dirname, "..");
const serverRoot = path.resolve(import.meta.dirname, "../../peal-server");

const AddressSchema = Schema.Struct({ port: Schema.Number });

export const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

export interface LocalResponse {
  readonly body: string;
  readonly headers: Record<string, string | undefined>;
  readonly ok: boolean;
  readonly status: number;
}

export const localRequest = async (
  request: HttpClientRequest.HttpClientRequest
): Promise<LocalResponse> =>
  await Effect.runPromise(
    Effect.gen(function* executed() {
      const client = yield* HttpClient.HttpClient;
      const response = yield* client.execute(request);
      const body = yield* response.text;

      return {
        body,
        headers: response.headers,
        ok: response.status >= 200 && response.status < 300,
        status: response.status,
      };
    }).pipe(Effect.provide(FetchHttpClient.layer))
  );

/** Whether a request to `url` succeeds. */
export const answersOk = async (
  url: string,
  body?: { readonly headers: Record<string, string>; readonly json: string }
): Promise<boolean> => {
  const request =
    body === undefined
      ? HttpClientRequest.get(url)
      : HttpClientRequest.post(url).pipe(
          HttpClientRequest.setHeaders(body.headers),
          HttpClientRequest.bodyText(body.json, "application/json")
        );

  const response = await localRequest(request);

  return response.ok;
};

export const cookiesOf = (
  headers: Record<string, string | undefined>
): string => {
  const raw = headers["set-cookie"] ?? "";

  return raw
    .split(/,(?=[^;]+=)/u)
    .map((header) => header.trim().split(";")[0] ?? "")
    .filter((pair) => pair !== "" && !pair.endsWith("="))
    .join("; ");
};

export const jsonPost = async (
  url: string,
  headers: Record<string, string>,
  body: string
): Promise<LocalResponse> =>
  await localRequest(
    HttpClientRequest.post(url).pipe(
      HttpClientRequest.setHeaders(headers),
      HttpClientRequest.bodyText(body, "application/json")
    )
  );

/** The answer's JSON, read with `schema`, once the request succeeded. */
export const answered = <S extends Schema.Decoder<unknown>>(
  answer: LocalResponse,
  what: string,
  schema: S
): S["Type"] => {
  if (!answer.ok) {
    throw new Error(
      `${what} answered ${String(answer.status)}: ${answer.body.slice(0, 300)}`
    );
  }

  return Schema.decodeUnknownSync(Schema.fromJsonString(schema))(answer.body);
};

export const docker = (args: readonly string[]): string => {
  const result = spawnSync("docker", args, { encoding: "utf-8" });

  if (result.status !== 0) {
    throw new Error(`docker ${args[0] ?? ""} failed: ${result.stderr}`);
  }

  return result.stdout.trim();
};

/** A port nothing listens on, from the system. */
export const freePort = async (): Promise<number> => {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const { port } = Schema.decodeUnknownSync(AddressSchema)(server.address());
  server.close();

  return port;
};

/** Asks `ready` every second until it answers true, for three minutes at most. */
export const waitFor = async (
  what: string,
  ready: () => Promise<boolean>,
  deadline = Date.now() + 180_000
): Promise<void> => {
  const isReady = await ready().catch(() => false);

  if (isReady) {
    return;
  }

  if (Date.now() > deadline) {
    throw new Error(`${what} was not ready within three minutes`);
  }

  await sleep(1000);
  await waitFor(what, ready, deadline);
};

const AnySchema = Schema.Struct({});
const ScopesSchema = Schema.Struct({ data: Schema.Array(Schema.String) });

const RawKeySchema = Schema.Struct({
  data: Schema.Struct({ rawApiKey: Schema.String }),
});

/** n8n's owner and an API key with every scope, through its REST as its setup page does. */
export const n8nApiKey = async (
  n8nUrl: string,
  run: string
): Promise<string> => {
  const browser = {
    "browser-id": randomUUID(),
    "content-type": "application/json",
  };

  const owner = await jsonPost(
    `${n8nUrl}/rest/owner/setup`,
    browser,
    JSON.stringify({
      email: "owner@example.test",
      firstName: "Synthetic",
      lastName: "Owner",
      password: `Synthetic1-${run}`,
    })
  );

  answered(owner, "n8n's owner setup", AnySchema);

  const session = { ...browser, cookie: cookiesOf(owner.headers) };

  const scopes = answered(
    await localRequest(
      HttpClientRequest.get(`${n8nUrl}/rest/api-keys/scopes`).pipe(
        HttpClientRequest.setHeaders(session)
      )
    ),
    "n8n's API key scopes",
    ScopesSchema
  );

  const created = await jsonPost(
    `${n8nUrl}/rest/api-keys`,
    session,
    JSON.stringify({
      expiresAt: null,
      label: "peal-n8n e2e",
      scopes: scopes.data,
    })
  );

  const key = answered(created, "n8n's API key", RawKeySchema);

  return key.data.rawApiKey;
};

export interface E2eEnvironment {
  readonly cleanUp: () => void;
  readonly installPackage: () => void;
  readonly startN8n: (n8nPort: number, n8nUrl: string) => void;
  readonly startPeal: (pealPort: number, pealUrl: string) => void;
}

/** Manages the Docker volume/container, temporary pack dir, and local Peal server. */
export const createEnvironment = (run: string): E2eEnvironment => {
  const container = `peal-n8n-e2e-${run}`;
  const volume = `peal-n8n-e2e-${run}`;
  const scratch = mkdtempSync(path.join(tmpdir(), "peal-n8n-e2e-"));

  let server: ChildProcess | undefined;
  let n8nStarted = false;

  const installPackage = (): void => {
    spawnSync("npm", ["pack", "--pack-destination", scratch], {
      cwd: nodeRoot,
      stdio: "ignore",
    });

    const packed = readdirSync(scratch).find((file) => file.endsWith(".tgz"));

    if (packed === undefined) {
      throw new Error("npm pack wrote no tarball");
    }

    say(`Packed ${packed}`);

    // The container extracts it as n8n's own user, not this one: mkdtemp's
    // folder is 0700, which Linux keeps across the mount (Docker Desktop
    // hides it), so the folder and the tarball are made readable to all.
    chmodSync(scratch, 0o755);
    chmodSync(path.join(scratch, packed), 0o644);

    // n8n loads the community packages in ~/.n8n/nodes/node_modules.
    docker(["volume", "create", volume]);
    docker([
      "run",
      "--rm",
      "--user",
      "node",
      "--entrypoint",
      "sh",
      "--volume",
      `${volume}:/home/node/.n8n`,
      "--volume",
      `${scratch}:/pack:ro`,
      image,
      "-c",
      `set -e; target=/home/node/.n8n/nodes/node_modules/@peal-social/n8n-nodes-peal; mkdir -p "$target"; tar -xzf /pack/${packed} -C "$target" --strip-components=1`,
    ]);
  };

  const startN8n = (n8nPort: number, n8nUrl: string): void => {
    n8nStarted = true;
    docker([
      "run",
      "--detach",
      "--name",
      container,
      "--add-host",
      "host.docker.internal:host-gateway",
      "--publish",
      `127.0.0.1:${String(n8nPort)}:5678`,
      "--volume",
      `${volume}:/home/node/.n8n`,
      "--env",
      "N8N_DIAGNOSTICS_ENABLED=false",
      "--env",
      "N8N_PERSONALIZATION_ENABLED=false",
      "--env",
      "N8N_SECURE_COOKIE=false",
      "--env",
      `WEBHOOK_URL=${n8nUrl}/`,
      image,
    ]);
  };

  // The server's local entry, as `nx run peal-server:dev` runs it, with
  // synthetic secrets, its test routes, and no address to confirm.
  const startPeal = (pealPort: number, pealUrl: string): void => {
    server = spawn(process.execPath, ["src/Dev.ts"], {
      cwd: serverRoot,
      env: {
        ...process.env,
        AUTH_REQUIRE_EMAIL_VERIFICATION: "false",
        BETTER_AUTH_SECRET: randomBytes(24).toString("hex"),
        MAIL_FROM: "Peal <noreply@peal.test>",
        PEAL_TEST_ROUTES: "on",
        PEAL_TOKEN_KEYS: `e2e:${randomBytes(32).toString("base64")}`,
        PORT: String(pealPort),
        PUBLIC_URL: pealUrl,
        TRUSTED_ORIGINS: pealUrl,
      },
      stdio: ["ignore", "ignore", "inherit"],
    });
  };

  const cleanUp = (): void => {
    server?.kill();

    if (n8nStarted) {
      spawnSync("docker", ["rm", "--force", container], { stdio: "ignore" });
    }

    spawnSync("docker", ["volume", "rm", "--force", volume], {
      stdio: "ignore",
    });
    rmSync(scratch, { force: true, recursive: true });
  };

  return { cleanUp, installPackage, startN8n, startPeal };
};
