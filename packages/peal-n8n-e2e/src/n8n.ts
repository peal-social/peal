// The node in a real n8n. Packs packages/peal-n8n (built by the target's
// dependency), starts n8n in Docker with the package in its community nodes
// folder, sets up its owner and an API key through n8n's REST, starts the
// server's local entry (every model in memory, the fake platforms) and
// makes a member, a workspace, a social account and an API key there. Then,
// with `@distilled.cloud/n8n`, it creates the Peal credential and a
// workflow a webhook starts (list the social accounts, draft a post to
// them), publishes it, calls the webhook and reads the execution's data.
// Every credential is synthetic. It removes what it started, failed or not.
import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { chmodSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import * as Domain from "@alchemy.run/domain";
import * as N8n from "@distilled.cloud/n8n";
import { Effect, Layer, Redacted, Schedule, Schema } from "effect";
import { FetchHttpClient } from "effect/http";
import { MemberApi as AccessApi } from "peal-domain-access/MemberApi.api";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";

// n8n's `latest` release, the line `n8n-workflow` and `@n8n/node-cli`
// follow in package.json, pinned by the digest of its index.
const image =
  "n8nio/n8n:2.50.6@sha256:ef1beab04097e3200cc9a595b23ae98aa8922da6b1ee63908482eaae139ab0df";

const nodeRoot = path.resolve(import.meta.dirname, "../../peal-n8n");
const serverRoot = path.resolve(import.meta.dirname, "../../peal-server");
const run = randomUUID().slice(0, 8);
const container = `peal-n8n-e2e-${run}`;
const volume = `peal-n8n-e2e-${run}`;
const scratch = mkdtempSync(path.join(tmpdir(), "peal-n8n-e2e-"));

const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const docker = (args: readonly string[]): string => {
  const result = spawnSync("docker", args, { encoding: "utf-8" });

  if (result.status !== 0) {
    throw new Error(`docker ${args[0] ?? ""} failed: ${result.stderr}`);
  }

  return result.stdout.trim();
};

const AddressSchema = Schema.Struct({ port: Schema.Number });

/** A port nothing listens on, from the system. */
const freePort = async (): Promise<number> => {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const { port } = Schema.decodeUnknownSync(AddressSchema)(server.address());
  server.close();

  return port;
};

/** Asks `ready` every second until it answers true, for three minutes at most. */
const waitFor = async (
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

/** Whether a request to `url` succeeds. */
const answersOk = async (url: string, init?: RequestInit): Promise<boolean> => {
  const answer = await fetch(url, init);

  return answer.ok;
};

const cookiesOf = (answer: Response): string =>
  answer.headers
    .getSetCookie()
    .map((header) => header.split(";")[0] ?? "")
    .filter((pair) => !pair.endsWith("="))
    .join("; ");

/** The answer's JSON, read with `schema`, once the request succeeded. */
const answered = async <S extends Schema.Decoder<unknown>>(
  answer: Response,
  what: string,
  schema: S
): Promise<S["Type"]> => {
  if (!answer.ok) {
    const text = await answer.text();

    throw new Error(
      `${what} answered ${String(answer.status)}: ${text.slice(0, 300)}`
    );
  }

  const body = await answer.json();

  return Schema.decodeUnknownSync(schema)(body);
};

// What the run reads from n8n's REST and Peal's answers.
const AnySchema = Schema.Struct({});
const ScopesSchema = Schema.Struct({ data: Schema.Array(Schema.String) });

const RawKeySchema = Schema.Struct({
  data: Schema.Struct({ rawApiKey: Schema.String }),
});

const ConnectedSchema = Schema.Struct({ socialAccountId: Schema.String });
const IssuedSchema = Schema.Struct({ key: Schema.String });

const PostsSchema = Schema.Struct({
  items: Schema.Array(Schema.Struct({ id: Schema.String })),
});

// An item a node gave: a social account or a post have an id, the
// webhook's request none.
const ItemSchema = Schema.Struct({
  json: Schema.Struct({ id: Schema.optional(Schema.String) }),
});

const RunDataSchema = Schema.Struct({
  resultData: Schema.Struct({
    runData: Schema.Record(
      Schema.String,
      Schema.Array(
        Schema.Struct({
          data: Schema.Struct({
            main: Schema.Array(Schema.Array(ItemSchema)),
          }),
        })
      )
    ),
  }),
});

type RunData = (typeof RunDataSchema)["Type"]["resultData"]["runData"];

/** The ids of the items a node gave on its first output. */
const idsOf = (runData: RunData, node: string): readonly string[] =>
  (runData[node]?.[0]?.data.main[0] ?? []).flatMap((item) =>
    item.json.id === undefined ? [] : [item.json.id]
  );

let server: ChildProcess | undefined;
let n8nStarted = false;

const cleanUp = (): void => {
  server?.kill();

  if (n8nStarted) {
    spawnSync("docker", ["rm", "--force", container], { stdio: "ignore" });
  }

  spawnSync("docker", ["volume", "rm", "--force", volume], { stdio: "ignore" });
  rmSync(scratch, { force: true, recursive: true });
};

/** n8n's owner and an API key with every scope, through its REST as its setup page does. */
const n8nApiKey = async (n8nUrl: string): Promise<string> => {
  const browser = {
    "browser-id": randomUUID(),
    "content-type": "application/json",
  };

  const owner = await fetch(`${n8nUrl}/rest/owner/setup`, {
    body: JSON.stringify({
      email: "owner@example.test",
      firstName: "Synthetic",
      lastName: "Owner",
      password: "Synthetic-n8n-password-1",
    }),
    headers: browser,
    method: "POST",
  });

  await answered(owner, "n8n's owner setup", AnySchema);

  const session = { ...browser, cookie: cookiesOf(owner) };

  const scopes = await answered(
    await fetch(`${n8nUrl}/rest/api-keys/scopes`, { headers: session }),
    "n8n's API key scopes",
    ScopesSchema
  );

  const created = await fetch(`${n8nUrl}/rest/api-keys`, {
    body: JSON.stringify({
      expiresAt: null,
      label: "peal-n8n e2e",
      scopes: scopes.data,
    }),
    headers: session,
    method: "POST",
  });

  const key = await answered(created, "n8n's API key", RawKeySchema);

  return key.data.rawApiKey;
};

/** A member, their workspace, a social account on the fake Mastodon, and an API key there. */
const pealWorkspace = async (pealUrl: string) => {
  const origin = { "content-type": "application/json", origin: pealUrl };

  const signedUp = await fetch(`${pealUrl}/api/auth/sign-up/email`, {
    body: JSON.stringify({
      email: `n8n-${run}@example.test`,
      name: "Synthetic Member",
      password: "synthetic peal password",
    }),
    headers: origin,
    method: "POST",
  });

  await answered(signedUp, "Signing up", AnySchema);

  const cookie = cookiesOf(signedUp);
  const tail = randomUUID().replaceAll("-", "");
  const workspaceId = WorkspaceId.make(`ws_${tail}`);

  await Effect.runPromise(
    Effect.gen(function* made() {
      const access = yield* AccessApi.Client;

      yield* access.CreateWorkspace(
        {
          name: "n8n",
          slug: Slug.make(`n8n-${tail.slice(0, 20)}`),
          workspaceId,
        },
        { consistency: "strong", headers: { cookie, origin: pealUrl } }
      );
    }).pipe(
      Effect.provide(
        AccessApi.layerClient.pipe(
          Layer.provide(Domain.protocolHttp(`${pealUrl}/api/rpc/access`)),
          Layer.provide(FetchHttpClient.layer)
        )
      )
    )
  );

  const member = { ...origin, cookie, "peal-workspace": workspaceId };

  const connected = await fetch(`${pealUrl}/test/connect`, {
    body: JSON.stringify({
      handle: "n8n-synthetic",
      platform: "mastodon",
      platformAccountId: randomUUID(),
      workspaceId,
    }),
    headers: member,
    method: "POST",
  });

  const { socialAccountId } = await answered(
    connected,
    "Connecting the social account",
    ConnectedSchema
  );

  const issued = await fetch(`${pealUrl}/api/keys`, {
    body: JSON.stringify({
      expiresAt: null,
      name: "n8n",
      permissions: ["social-accounts:read", "post:read", "post:create"],
    }),
    headers: member,
    method: "POST",
  });

  const { key } = await answered(issued, "Issuing the API key", IssuedSchema);

  return { key, socialAccountId };
};

interface WorkflowInput {
  readonly hookPath: string;
  readonly n8nApiKey: string;
  readonly n8nUrl: string;
  readonly pealKey: string;
  readonly pealServer: string;
}

/** The workflow, through n8n's Public API: a webhook, the social accounts, a draft to them. */
const runWorkflow = (input: WorkflowInput) =>
  Effect.gen(function* workflow() {
    const credential = yield* N8n.createCredential({
      data: { apiKey: input.pealKey, server: input.pealServer },
      name: "Peal (synthetic)",
      type: "pealApi",
    });

    const credentials = {
      pealApi: { id: credential.id, name: credential.name },
    };

    const created = yield* N8n.createWorkflow({
      connections: {
        Draft: { main: [[]] },
        "Social accounts": {
          main: [[{ index: 0, node: "Draft", type: "main" }]],
        },
        Webhook: {
          main: [[{ index: 0, node: "Social accounts", type: "main" }]],
        },
      },
      name: "Peal node e2e",
      nodes: [
        {
          name: "Webhook",
          parameters: { httpMethod: "POST", path: input.hookPath },
          position: [0, 0],
          type: "n8n-nodes-base.webhook",
          typeVersion: 2,
          webhookId: randomUUID(),
        },
        {
          credentials,
          name: "Social accounts",
          parameters: {
            operation: "getAll",
            resource: "socialAccount",
            returnAll: true,
          },
          position: [220, 0],
          type: "@peal-social/n8n-nodes-peal.peal",
          typeVersion: 1,
        },
        {
          credentials,
          name: "Draft",
          parameters: {
            operation: "create",
            resource: "post",
            socialAccountIds: "={{ [$json.id] }}",
            text: "Drafted by a workflow (synthetic)",
            when: "draft",
          },
          position: [440, 0],
          type: "@peal-social/n8n-nodes-peal.peal",
          typeVersion: 1,
        },
      ],
      settings: { executionOrder: "v1" },
    });

    const workflowId = created.id ?? "";

    yield* N8n.publishWorkflow({ workflowId });

    // n8n registers a published workflow's webhook a moment after it
    // answers: call it until it starts the workflow.
    yield* Effect.promise(async () => {
      await waitFor(
        "The workflow's webhook",
        async () =>
          await answersOk(`${input.n8nUrl}/webhook/${input.hookPath}`, {
            body: "{}",
            headers: { "content-type": "application/json" },
            method: "POST",
          })
      );
    });

    // The webhook answers once the run starts: read the execution once it ends.
    const finished = yield* N8n.getExecutions({ workflowId }).pipe(
      Effect.map((page) =>
        page.data?.find(
          (item) => item.status === "success" || item.status === "error"
        )
      ),
      Effect.repeat({
        schedule: Schedule.spaced("1 second"),
        times: 60,
        until: (execution) => execution !== undefined,
      })
    );

    if (finished === undefined) {
      return yield* Effect.die(
        "The workflow's execution did not end within a minute"
      );
    }

    return yield* N8n.getExecution({
      executionId: Number(finished.id),
      includeData: true,
    });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        FetchHttpClient.layer,
        N8n.fromApiKey({
          apiKey: Redacted.make(input.n8nApiKey),
          baseUrl: input.n8nUrl,
        })
      )
    )
  );

/** Packs the built package, and installs it in the n8n volume's community nodes folder. */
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
      BETTER_AUTH_SECRET: "peal-n8n-e2e-synthetic-auth-secret-5d1e8c7a",
      MAIL_FROM: "Peal <noreply@peal.test>",
      PEAL_TEST_ROUTES: "on",
      PEAL_TOKEN_KEYS: "e2e:cGVhbC1uOG4tZTJlLXN5bnRoZXRpYy10b2tlbi1rZXk=",
      PORT: String(pealPort),
      PUBLIC_URL: pealUrl,
      TRUSTED_ORIGINS: pealUrl,
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
};

try {
  docker(["info", "--format", "{{.ServerVersion}}"]);
  installPackage();

  const n8nPort = await freePort();
  const pealPort = await freePort();
  const n8nUrl = `http://127.0.0.1:${String(n8nPort)}`;
  const pealUrl = `http://127.0.0.1:${String(pealPort)}`;

  startN8n(n8nPort, n8nUrl);
  startPeal(pealPort, pealUrl);

  await waitFor(
    "Peal's server",
    async () => await answersOk(`${pealUrl}/api/health`)
  );
  await waitFor(
    "n8n",
    async () => await answersOk(`${n8nUrl}/healthz/readiness`)
  );
  say("n8n and Peal's server are up");

  const n8nKey = await n8nApiKey(n8nUrl);
  const peal = await pealWorkspace(pealUrl);

  say("Peal's workspace, social account and API key are made");

  const execution = await Effect.runPromise(
    runWorkflow({
      hookPath: `peal-${run}`,
      n8nApiKey: n8nKey,
      n8nUrl,
      pealKey: peal.key,
      // n8n reaches the server on the machine running Docker.
      pealServer: `http://host.docker.internal:${String(pealPort)}`,
    })
  );

  if (execution.status !== "success") {
    throw new Error(
      `The execution ended ${execution.status}: ${JSON.stringify(execution.data).slice(0, 2000)}`
    );
  }

  const { runData } = Schema.decodeUnknownSync(RunDataSchema)(
    execution.data
  ).resultData;

  const accounts = idsOf(runData, "Social accounts");
  const [draftId, ...otherDrafts] = idsOf(runData, "Draft");

  if (accounts.length !== 1 || accounts[0] !== peal.socialAccountId) {
    throw new Error(`Social accounts answered ${JSON.stringify(accounts)}`);
  }

  if (draftId === undefined || otherDrafts.length > 0) {
    throw new Error("The Draft node did not answer one post");
  }

  // The draft is in Peal, as its API lists it (the read projection settles
  // asynchronously right after the Draft node's POST returns).
  await waitFor(
    `Draft ${draftId} in Peal's list`,
    async () => {
      const posts = await answered(
        await fetch(`${pealUrl}/api/v1/posts?status=draft`, {
          headers: { authorization: `Bearer ${peal.key}` },
        }),
        "Listing the drafts",
        PostsSchema
      );

      return posts.items.some((post) => post.id === draftId);
    },
    Date.now() + 10_000
  );

  say(
    `Passed: the workflow listed ${peal.socialAccountId} and drafted ${draftId}.`
  );
} finally {
  cleanUp();
}
