// The node in a real n8n. Packs packages/peal-n8n (built by the target's
// dependency), starts n8n in Docker with the package in its community nodes
// folder, sets up its owner and an API key through n8n's REST, starts the
// server's local entry (every model in memory, the fake platforms) and
// makes a member, a workspace, a social account and an API key there. Then,
// with `@distilled.cloud/n8n`, it creates the Peal credential and a
// workflow a webhook starts (list the social accounts, draft a post to
// them), publishes it, calls the webhook and reads the execution's data.
// Every credential is synthetic. It removes what it started, failed or not.
import { randomUUID } from "node:crypto";

import * as N8n from "@distilled.cloud/n8n";
import { Effect, Layer, Redacted, Schedule, Schema } from "effect";
import { FetchHttpClient, HttpClientRequest } from "effect/http";

import {
  answered,
  answersOk,
  cookiesOf,
  createEnvironment,
  docker,
  freePort,
  jsonPost,
  localRequest,
  n8nApiKey,
  say,
  waitFor,
} from "./runtime.mts";

const run = randomUUID().slice(0, 8);

// What the run reads from Peal's answers and n8n's execution data.
const AnySchema = Schema.Struct({});
const WorkspaceSchema = Schema.Struct({ workspaceId: Schema.String });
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

/** A member, their workspace, a social account on the fake Mastodon, and an API key there. */
const pealWorkspace = async (pealUrl: string) => {
  const origin = { "content-type": "application/json", origin: pealUrl };

  const signedUp = await jsonPost(
    `${pealUrl}/api/auth/sign-up/email`,
    origin,
    JSON.stringify({
      email: `n8n-${run}@example.test`,
      name: "Synthetic Member",
      password: "synthetic peal password",
    })
  );

  answered(signedUp, "Signing up", AnySchema);

  const cookie = cookiesOf(signedUp.headers);
  const tail = randomUUID().replaceAll("-", "");

  const createdWorkspace = await jsonPost(
    `${pealUrl}/test/workspace`,
    { ...origin, cookie },
    JSON.stringify({
      name: "n8n",
      slug: `n8n-${tail.slice(0, 20)}`,
      workspaceId: `ws_${tail}`,
    })
  );

  const { workspaceId } = answered(
    createdWorkspace,
    "Creating the workspace",
    WorkspaceSchema
  );

  const member = { ...origin, cookie, "peal-workspace": workspaceId };

  const connected = await jsonPost(
    `${pealUrl}/test/connect`,
    member,
    JSON.stringify({
      handle: "n8n-synthetic",
      platform: "mastodon",
      platformAccountId: randomUUID(),
      workspaceId,
    })
  );

  const { socialAccountId } = answered(
    connected,
    "Connecting the social account",
    ConnectedSchema
  );

  const issued = await jsonPost(
    `${pealUrl}/api/keys`,
    member,
    JSON.stringify({
      expiresAt: null,
      name: "n8n",
      permissions: ["social-accounts:read", "post:read", "post:create"],
    })
  );

  const { key } = answered(issued, "Issuing the API key", IssuedSchema);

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
            headers: { "content-type": "application/json" },
            json: "{}",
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

const environment = createEnvironment(run);

try {
  docker(["info", "--format", "{{.ServerVersion}}"]);
  environment.installPackage();

  const n8nPort = await freePort();
  const pealPort = await freePort();
  const n8nUrl = `http://127.0.0.1:${String(n8nPort)}`;
  const pealUrl = `http://127.0.0.1:${String(pealPort)}`;

  environment.startN8n(n8nPort, n8nUrl);
  environment.startPeal(pealPort, pealUrl);

  await waitFor(
    "Peal's server",
    async () => await answersOk(`${pealUrl}/api/health`)
  );
  await waitFor(
    "n8n",
    async () => await answersOk(`${n8nUrl}/healthz/readiness`)
  );
  say("n8n and Peal's server are up");

  const n8nKey = await n8nApiKey(n8nUrl, run);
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
      const posts = answered(
        await localRequest(
          HttpClientRequest.get(`${pealUrl}/api/v1/posts?status=draft`).pipe(
            HttpClientRequest.setHeader("authorization", `Bearer ${peal.key}`)
          )
        ),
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
  environment.cleanUp();
}
