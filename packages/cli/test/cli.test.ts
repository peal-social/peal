import * as Domain from "@alchemy.run/domain";
import { InMemory } from "@alchemy.run/domain/InMemory";
import { describe, expect, it } from "@effect/vitest";
import {
  AdExecutor,
  CurrentActor,
  ErasureNotifier,
  IssuedShareLink,
  NotSignedIn,
  PaymentProvider,
  Peal,
  PealApi,
  PealHandlers,
  PublishDispatcher,
  ReconnectAlerts,
  Session,
  LibraryFile,
  MediaLibrary,
  MemberAddress,
  MemberDirectory,
  StoredMedia,
  ShareLinkIssuer,
  humanMember,
  person,
} from "@peal/domain";
import { UserId, WorkspaceId } from "@peal/shared/Ids";
import * as Command from "effect/cli/Command";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as HttpEffect from "effect/http/HttpEffect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Terminal from "effect/Terminal";
import { classifyCliExitCode, makePealCli, PEAL_CLI_EXIT_CODES } from "../src/cli.ts";

const ownerId = UserId.make("usr_cli_owner");

const ReceiptSchema = Schema.fromJsonString(
  Schema.Struct({
    reply: Schema.Struct({ workspaceId: Schema.String }),
    stream: Schema.String,
    version: Schema.Finite,
  }),
);

const TestSessionLive = Layer.succeed(Session, (effect, { headers }) =>
  Option.match(Headers.get(headers, "authorization"), {
    onNone: () => new NotSignedIn(),
    onSome: (value) => {
      if (value === "Bearer cli_person_token") {
        return Effect.provideService(effect, CurrentActor, person(ownerId, true));
      }

      if (value === "Bearer cli_owner_token") {
        return Effect.provideService(
          effect,
          CurrentActor,
          humanMember(
            WorkspaceId.make(headers["x-peal-workspace-id"] ?? "ws_none"),
            ownerId,
            "owner",
            true,
          ),
        );
      }

      return new NotSignedIn();
    },
  }),
);

const TestShareLinkIssuerLive = Layer.succeed(ShareLinkIssuer, (effect) =>
  Effect.provideService(effect, IssuedShareLink, { digest: "cli_test_digest" }),
);

const ExternalStubs = Layer.mergeAll(
  ErasureNotifier.toLayer(
    Effect.succeed({ purgeWorkspace: () => Effect.succeed({ purged: true }) }),
  ),
  ReconnectAlerts.toLayer(
    Effect.succeed({ notifyReconnectRequired: () => Effect.succeed({ delivered: true }) }),
  ),
  PaymentProvider.toLayer(
    Effect.succeed({
      cancelSubscription: () => Effect.succeed({ canceled: true }),
      detachPaymentMethods: () => Effect.succeed({ detachedCount: 0 }),
    }),
  ),
  PublishDispatcher.toLayer(
    Effect.succeed({
      cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
      emitWebhook: () => Effect.succeed({ queued: true }),
      emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
      enqueueLiveVerification: () => Effect.succeed({ queued: true }),
      enqueueScheduledPublish: () => Effect.succeed({ queued: true }),
    }),
  ),
  AdExecutor.toLayer(
    Effect.succeed({
      applyAndVerify: () =>
        Effect.succeed({ liveVerifiedValue: "ok", previousValueSnapshot: "prev" }),
      readCampaignBudget: () =>
        Effect.succeed({ active: false, budgetRef: "synthetic-budget", dailyBudgetCents: 5000 }),
      rollbackChange: () => Effect.succeed({ reverted: true }),
    }),
  ),
);

const HostedPeal = Layer.mergeAll(
  Peal.layer(PealHandlers).pipe(Layer.provide(ExternalStubs)),
  TestSessionLive,
  Layer.succeed(MemberDirectory, (effect) =>
    Effect.provideService(effect, MemberAddress, { email: null }),
  ),
  Layer.succeed(MediaLibrary, (effect) =>
    Effect.provideService(effect, LibraryFile, { listed: false }),
  ),
  Layer.succeed(StoredMedia, (effect) => effect),
  TestShareLinkIssuerLive,
).pipe(Layer.provide(InMemory));

const CliEnvironment = Layer.mergeAll(
  FileSystem.layerNoop({}),
  Path.layer,
  Stdio.layerTest({}),
  Layer.succeed(
    Terminal.Terminal,
    Terminal.make({
      columns: Effect.succeed(120),
      display: () => Effect.void,
      readInput: Effect.die("unused"),
      readLine: Effect.die("unused"),
      rows: Effect.succeed(24),
      size: Effect.die("unused"),
    }),
  ),
  Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    ChildProcessSpawner.make(() => Effect.die("unused")),
  ),
);

const makeCliRunner = Effect.gen(function* () {
  const server = yield* PealApi;
  const handler = HttpEffect.toWebHandler(server.fetch);
  const fetchFn = (input: string | URL | Request, init?: RequestInit) =>
    handler(input instanceof Request ? new Request(input, init) : new Request(String(input), init));
  const transport: typeof globalThis.fetch = Object.assign(fetchFn, {
    preconnect: () => undefined,
  });

  return (cli: ReturnType<typeof makePealCli>, args: readonly string[]) =>
    Effect.gen(function* () {
      const stdout: string[] = [];
      const stderr: string[] = [];
      const customConsole: Console.Console = {
        ...globalThis.console,
        error: (...line: readonly unknown[]) => {
          stderr.push(line.join(" "));
        },
        log: (...line: readonly unknown[]) => {
          stdout.push(line.join(" "));
        },
      };

      const cliLayers = Layer.mergeAll(
        Domain.protocolHttp("http://peal.test/rpc").pipe(
          Layer.provide(FetchHttpClient.layer),
          Layer.provide(Layer.succeed(FetchHttpClient.Fetch, transport)),
        ),
        CliEnvironment,
        Layer.succeed(Console.Console, customConsole),
      );

      const exit = yield* Command.runWith(cli, { version: "2.0.0" })(args).pipe(
        Effect.provide(cliLayers),
        Effect.exit,
      );

      let code = -1;
      Runtime.defaultTeardown(exit, (exitCode) => {
        code = exitCode;
      });

      return { code, stderr: stderr.join("\n"), stdout: stdout.join("\n") };
    });
});

describe("@peal-social/cli (@alchemy.run/domain/Cli)", () => {
  it.live(
    "runs domain commands and views end-to-end against PealApi over Domain.protocolHttp",
    () =>
      Effect.gen(function* () {
        const run = yield* makeCliRunner;
        const personCli = makePealCli({ authorization: "Bearer cli_person_token" });
        const anonCli = makePealCli({});

        const createdWs = yield* run(personCli, [
          "create-workspace",
          "--name",
          "Northstar CLI",
          "--slug",
          "northstar-cli",
          "--owner-id",
          ownerId,
          "--time-zone",
          "America/New_York",
        ]);

        expect(createdWs.code).toBe(0);
        expect(createdWs.stderr).toBe("");
        const wsReceipt = Schema.decodeSync(ReceiptSchema)(createdWs.stdout);
        const wsId = wsReceipt.reply.workspaceId;
        expect(wsId).toMatch(/^ws_[0-9a-f]{32}$/u);
        expect(wsReceipt.stream).toBe(`Workspace/${wsId}`);
        const ownerCli = makePealCli({
          authorization: "Bearer cli_owner_token",
          "x-peal-workspace-id": wsId,
        });

        const members = yield* run(ownerCli, [
          "workspace-members",
          "get",
          "--key",
          wsId,
          "--at-least",
          JSON.stringify({ stream: wsReceipt.stream, version: wsReceipt.version }),
        ]);
        expect(members.code).toBe(0);
        expect(members.stdout).toContain("Northstar CLI");

        const createdPost = yield* run(ownerCli, [
          "create-post",
          "--json",
          JSON.stringify({
            idempotencyKey: "cli_post_1",
            parts: [{ mediaIds: [], text: "Hello from @alchemy.run/domain/Cli!" }],
            postId: "post_cli_1",
            targets: [
              {
                platform: "linkedin",
                socialAccountId: "soc_li_1",
                targetId: "tgt_cli_1",
              },
            ],
            workspaceId: wsId,
          }),
        ]);
        expect(createdPost.code).toBe(0);
        expect(createdPost.stdout).toContain("post_cli_1");

        const unauth = yield* run(anonCli, ["workspace-members", "get", "--key", wsId]);
        expect(unauth.code).toBe(1);
        expect(unauth.stderr).toContain("NotSignedIn");

        expect(classifyCliExitCode("HumanSessionRequired")).toBe(
          PEAL_CLI_EXIT_CODES.HUMAN_APPROVAL_REQUIRED,
        );
        expect(classifyCliExitCode("RATE_LIMITED 429")).toBe(PEAL_CLI_EXIT_CODES.RATE_LIMITED);
        expect(classifyCliExitCode("NotSignedIn")).toBe(PEAL_CLI_EXIT_CODES.AUTH);
        expect(classifyCliExitCode("TEXT_TOO_LONG")).toBe(PEAL_CLI_EXIT_CODES.VALIDATION);
        expect(classifyCliExitCode("unexpected error")).toBe(PEAL_CLI_EXIT_CODES.ERROR);
      }).pipe(Effect.provide(HostedPeal), Effect.scoped),
  );
});
