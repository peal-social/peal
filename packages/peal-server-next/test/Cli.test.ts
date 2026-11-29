import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Command from "effect/cli/Command";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import * as TestConsole from "effect/testing/TestConsole";
import { servePeal } from "../src/Http.ts";
import { pealInMemory } from "../src/PealLive.ts";
import { Ports } from "../src/Ports.ts";
import { peal } from "peal-cli-next/Peal";

// Synthetic ids only. The actor header is the server's stand-in credential.
const owner = JSON.stringify({
  _tag: "Member",
  userId: "user-owner",
  workspaceId: "ws-1",
  permissions: ["post:read", "organization:update", "analytics:read", "audit-logs:read"],
});
const viewer = JSON.stringify({ _tag: "Member", userId: "user-viewer", workspaceId: "ws-1", permissions: ["post:read"] });

/** The whole server, in memory, on a random port. */
const served = () => servePeal(pealInMemory()).pipe(
  Layer.provide(Ports("http://localhost/l/")),
  Layer.provideMerge(NodeHttpServer.layerTest),
);

/** Runs `peal <args>` against the server, as `PEAL_URL` and `PEAL_ACTOR` say: its exit, stdout and stderr. */
const peal$ = (args: ReadonlyArray<string>, actor: string) =>
  Effect.gen(function* () {
    const server = yield* HttpServer.HttpServer;
    const port = server.address._tag === "UnixPathAddress" ? 0 : server.address.port;
    const exit = yield* Command.runWith(peal, { version: "0.0.0" })(args).pipe(
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ PEAL_URL: `http://127.0.0.1:${port}`, PEAL_ACTOR: actor }))),
      Effect.exit,
    );
    const out = (yield* TestConsole.logLines).map(String).join("\n");
    const err = (yield* TestConsole.errorLines).map(String).join("\n");
    return { exit, out, err };
  }).pipe(Effect.provide(TestConsole.layer));

describe("peal", () => {
  it.live("peal shortlinks and peal audit-logs call each domain's Api on the server", () =>
    Effect.gen(function* () {
      const chose = yield* peal$(["shortlinks", "choose-short-link-default", "--workspace-id", "ws-1", "--by-default", "true"], owner);
      assert.isTrue(Exit.isSuccess(chose.exit), chose.err);
      assert.include(chose.out, '"stream": "WorkspaceShortLinks/ws-1"');
      // The receipt carries the default now in force.
      assert.deepStrictEqual(JSON.parse(chose.out).reply, { byDefault: true });

      const read = yield* peal$(["shortlinks", "short-link-default", "get", "--key", "ws-1"], owner);
      assert.isTrue(Exit.isSuccess(read.exit), read.err);
      assert.deepStrictEqual(JSON.parse(read.out), { byDefault: true });

      const report = yield* peal$(["shortlinks", "short-link-report", "--take", "10"], owner);
      assert.deepStrictEqual(JSON.parse(report.out), { entries: [], cursor: null });

      // The CLI's own command is in the audit logs, as having come through the Domain protocol.
      let log = yield* peal$(["audit-logs", "audit-log-list"], owner);
      for (let tries = 0; tries < 50 && JSON.parse(log.out || "{}").entries?.length !== 1; tries++) {
        yield* Effect.sleep("20 millis");
        log = yield* peal$(["audit-logs", "audit-log-list"], owner);
      }
      assert.isTrue(Exit.isSuccess(log.exit), log.err);
      assert.deepInclude(JSON.parse(log.out).entries[0], {
        operation: "shortlinks.ChooseShortLinkDefault",
        outcome: "succeeded",
        surface: "rpc",
      });
    }).pipe(Effect.provide(served().pipe(Layer.provideMerge(NodeServices.layer)))),
  );

  it.live("a rejection fails the run, with the rejection's JSON on stderr", () =>
    Effect.gen(function* () {
      const refused = yield* peal$(["shortlinks", "choose-short-link-default", "--workspace-id", "ws-1", "--by-default", "false"], viewer);
      assert.isTrue(Exit.isFailure(refused.exit));
      assert.deepStrictEqual(JSON.parse(refused.err), { _tag: "MissingPermission", permission: "organization:update" });
      const notOwner = yield* peal$(["audit-logs", "audit-log-list"], viewer);
      assert.include(notOwner.err, "audit-logs:read");
    }).pipe(Effect.provide(served().pipe(Layer.provideMerge(NodeServices.layer)))),
  );

  it.live("an invalid flag is refused before anything is sent", () =>
    Effect.gen(function* () {
      const bad = yield* peal$(["shortlinks", "short-link-report", "--take", "nope"], owner);
      assert.isTrue(Exit.isFailure(bad.exit));
      assert.include(bad.out + bad.err, 'Invalid value for flag --take: "nope"');
    }).pipe(Effect.provide(served().pipe(Layer.provideMerge(NodeServices.layer)))),
  );
});
