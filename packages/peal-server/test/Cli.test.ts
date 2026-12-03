import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, expect, it } from "@effect/vitest";
import * as Command from "effect/cli/Command";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as TestConsole from "effect/testing/TestConsole";
import { peal, rpcPaths } from "peal-cli/Peal";
import { rpcPaths as servedPaths, servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { Ports } from "../src/Ports.ts";
import { openWorkspace, secretOf } from "./accounts.ts";

// Synthetic ids only. The command line signs in with an API key, as a script does.
const keys = Effect.gen(function* () {
  const person = yield* openWorkspace("ws-1");
  return {
    owner: yield* secretOf(person, "ws-1", [
      "post:read",
      "organization:update",
      "analytics:read",
      "audit-logs:read",
    ]),
    viewer: yield* secretOf(person, "ws-1", ["post:read"]),
  };
});

/** The whole server, in memory, on a random port, with the clients the test signs people in with. */
const served = () => {
  const host = pealInMemory();
  return servePeal(host).pipe(
    Layer.provideMerge(NodeHttpServer.layerTest),
    Layer.provideMerge(Layer.mergeAll(host.clients, Ports("http://localhost/l/"))),
  );
};

/** Runs `peal <args>` against the server, as `PEAL_URL` and `PEAL_API_KEY` say: its exit, stdout and stderr. */
const peal$ = (args: ReadonlyArray<string>, key: string) =>
  Effect.gen(function* () {
    const server = yield* HttpServer.HttpServer;
    const port = server.address._tag === "UnixPathAddress" ? 0 : server.address.port;
    const exit = yield* Command.runWith(peal, { version: "0.0.0" })(args).pipe(
      Effect.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({ PEAL_URL: `http://127.0.0.1:${port}`, PEAL_API_KEY: key }),
        ),
      ),
      Effect.exit,
    );
    const out = (yield* TestConsole.logLines).map(String).join("\n");
    const err = (yield* TestConsole.errorLines).map(String).join("\n");
    return { exit, out, err };
  }).pipe(Effect.provide(TestConsole.layer));

describe("peal", () => {
  it.live("peal short-links and peal audit-logs call each domain's Api on the server", () =>
    Effect.gen(function* () {
      const { owner } = yield* keys;
      const chose = yield* peal$(
        ["short-links", "choose-default", "--workspace-id", "ws-1", "--by-default", "true"],
        owner,
      );
      assert.isTrue(Exit.isSuccess(chose.exit), chose.err);
      assert.include(chose.out, '"stream": "Settings/ws-1"');
      // The receipt carries the default now in force.
      assert.deepStrictEqual(JSON.parse(chose.out).reply, { byDefault: true });

      const read = yield* peal$(["short-links", "default", "get", "--key", "ws-1"], owner);
      assert.isTrue(Exit.isSuccess(read.exit), read.err);
      assert.deepStrictEqual(JSON.parse(read.out), { byDefault: true });

      const report = yield* peal$(["short-links", "list", "--take", "10"], owner);
      assert.deepStrictEqual(JSON.parse(report.out), { entries: [], cursor: null });

      // The CLI's own command is in the audit logs, as having come through the Domain protocol.
      let log = yield* peal$(["audit-logs", "list"], owner);
      for (
        let tries = 0;
        tries < 50 && JSON.parse(log.out || "{}").entries?.length !== 1;
        tries++
      ) {
        yield* Effect.sleep("20 millis");
        log = yield* peal$(["audit-logs", "list"], owner);
      }
      assert.isTrue(Exit.isSuccess(log.exit), log.err);
      assert.deepInclude(JSON.parse(log.out).entries[0], {
        action: "shortLinks.chooseDefault",
        result: "success",
        reason: null,
        surface: "rpc",
      });
    }).pipe(Effect.provide(served().pipe(Layer.provideMerge(NodeServices.layer)))),
  );

  it.live("a rejection fails the run, with the rejection's JSON on stderr", () =>
    Effect.gen(function* () {
      const { viewer } = yield* keys;
      const refused = yield* peal$(
        ["short-links", "choose-default", "--workspace-id", "ws-1", "--by-default", "false"],
        viewer,
      );
      assert.isTrue(Exit.isFailure(refused.exit));
      assert.deepStrictEqual(JSON.parse(refused.err), {
        _tag: "MissingPermission",
        permission: "organization:update",
      });
      const notOwner = yield* peal$(["audit-logs", "list"], viewer);
      assert.include(notOwner.err, "audit-logs:read");
    }).pipe(Effect.provide(served().pipe(Layer.provideMerge(NodeServices.layer)))),
  );

  it.live("peal publishing, media and social-accounts call their models' Apis on the server", () =>
    Effect.gen(function* () {
      const person = yield* openWorkspace("ws-1");
      const key = yield* secretOf(person, "ws-1", [
        "post:read",
        "post:create",
        "media:read",
        "social-accounts:read",
      ]);
      const created = yield* peal$(
        [
          "publishing",
          "create-post",
          "--post-id",
          "post-cli",
          "--workspace-id",
          "ws-1",
          "--content",
          JSON.stringify({ parts: [{ text: "Synthetic draft", media: [], delaySeconds: 0 }] }),
          "--targets",
          JSON.stringify([{ targetId: "target-cli", socialAccountId: "social-account-cli" }]),
        ],
        key,
      );
      assert.isTrue(Exit.isSuccess(created.exit), created.err);
      let listed = yield* peal$(["publishing", "list"], key);
      for (
        let tries = 0;
        tries < 50 && JSON.parse(listed.out || "{}").entries?.length !== 1;
        tries++
      ) {
        yield* Effect.sleep("20 millis");
        listed = yield* peal$(["publishing", "list"], key);
      }
      assert.deepInclude(JSON.parse(listed.out).entries[0], {
        postId: "post-cli",
        status: "draft",
      });
      const files = yield* peal$(["media", "list"], key);
      assert.deepStrictEqual(JSON.parse(files.out), { entries: [], cursor: null });
      const roster = yield* peal$(["social-accounts", "roster", "get", "--key", "ws-1"], key);
      assert.isTrue(Exit.isSuccess(roster.exit), roster.err);
    }).pipe(Effect.provide(served().pipe(Layer.provideMerge(NodeServices.layer)))),
  );

  it.live("an invalid flag is refused before anything is sent", () =>
    Effect.gen(function* () {
      const { owner } = yield* keys;
      const bad = yield* peal$(["short-links", "list", "--take", "nope"], owner);
      assert.isTrue(Exit.isFailure(bad.exit));
      assert.include(bad.out + bad.err, 'Invalid value for flag --take: "nope"');
    }).pipe(Effect.provide(served().pipe(Layer.provideMerge(NodeServices.layer)))),
  );
});

describe("where peal sends its calls", () => {
  it("each domain's Api under `/api/rpc/<api>`, which the server serves and an edge sends to it, never to the web app", () => {
    for (const [name, path] of Object.entries(rpcPaths)) {
      expect(path).toBe(`/api${servedPaths[name as keyof typeof servedPaths]}`);
    }
  });
});
