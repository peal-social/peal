import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Redacted from "effect/Redacted";
import { changeFile, credential, withFileLock } from "../src/SignIn.ts";

/** Runs with these settings in place of the environment, and a fresh config folder. */
const withSettings = (settings: Record<string, string>) =>
  Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(settings));

describe("the credential a call carries", () => {
  it.effect("PEAL_API_KEY wins over a saved sign-in; a saved one is read only by its owner", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const file = `${directory}/credentials.json`;
      const future = new Date(Date.now() + 3_600_000).toISOString();
      yield* fs.writeFileString(
        file,
        JSON.stringify({
          version: 1,
          servers: {
            "http://localhost:8787": {
              accessToken: "synthetic-access-token",
              expiresAt: future,
              scope: "workspace:read",
              resource: "http://localhost:8787/api",
            },
          },
        }),
        { mode: 0o600 },
      );
      const saved = yield* credential.pipe(
        withSettings({ PEAL_CONFIG_DIR: directory, PEAL_URL: "http://localhost:8787" }),
      );
      assert.strictEqual(
        Option.map(saved, Redacted.value).pipe(Option.getOrNull),
        "synthetic-access-token",
      );
      const key = yield* credential.pipe(
        withSettings({
          PEAL_CONFIG_DIR: directory,
          PEAL_URL: "http://localhost:8787",
          PEAL_API_KEY: "peal_synthetic",
        }),
      );
      assert.strictEqual(Option.map(key, Redacted.value).pipe(Option.getOrNull), "peal_synthetic");
      const none = yield* credential.pipe(
        withSettings({
          PEAL_CONFIG_DIR: `${directory}/elsewhere`,
          PEAL_URL: "http://localhost:8787",
        }),
      );
      assert.isTrue(Option.isNone(none));
      const info = yield* fs.stat(file);
      assert.strictEqual(info.mode & 0o777, 0o600);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

interface SavedEntry {
  readonly accessToken?: string;
  readonly refreshToken?: string;
  readonly expiresAt?: string;
  readonly scope?: string;
  readonly resource?: string;
  readonly signIn?: string;
}

/** A file of sign-ins holding `servers`. */
const credentials = (servers: Readonly<Record<string, SavedEntry>>) =>
  JSON.stringify({ version: 1, servers });

/** A sign-in to `resource` whose access token ends now, with its refresh token. */
const expiring = (resource: string, refreshToken: string) => ({
  accessToken: "synthetic-expired-access",
  refreshToken,
  expiresAt: new Date(Date.now() - 1000).toISOString(),
  scope: "workspace:read",
  resource,
});

/**
 * A server that renews a sign-in, running `meanwhile` before it answers
 * (what another `peal` command does while this one waits), and records
 * each refresh token revoked. It holds its answers until `together`
 * renewals have asked, then gives each the same tokens, one after the
 * other, as Better Auth does for a refresh token used again within its
 * replay window; `meanwhile` is told which answer comes next, and the
 * answer waits for what it returns.
 */
const renewingServer = (meanwhile: (answer: number) => void | Promise<void>, together = 1) =>
  Effect.acquireRelease(
    Effect.callback<{ url: string; revoked: string[]; close: () => void }>((resume) => {
      const revoked: string[] = [];
      const waiting: Array<() => void> = [];
      const answerAll = async (answers: Array<() => void>) => {
        for (const [index, answer] of answers.entries()) {
          await meanwhile(index);
          answer();
        }
      };
      const server = createServer((request, response) => {
        let body = "";
        request.on("data", (chunk: Buffer) => {
          body += chunk.toString();
        });
        request.on("end", () => {
          const form = new URLSearchParams(body);
          if (request.url === "/api/auth/oauth2/revoke") {
            revoked.push(form.get("token") ?? "");
            response.writeHead(200, { "content-type": "application/json" }).end("{}");
            return;
          }
          waiting.push(() => {
            response.writeHead(200, { "content-type": "application/json" }).end(
              JSON.stringify({
                access_token: "synthetic-renewed-access",
                refresh_token: "synthetic-renewed-refresh",
                expires_in: 3600,
              }),
            );
          });
          if (waiting.length >= together) void answerAll(waiting.splice(0));
        });
      });
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as AddressInfo;
        resume(
          Effect.succeed({ url: `http://127.0.0.1:${port}`, revoked, close: () => server.close() }),
        );
      });
    }),
    (server) => Effect.sync(server.close),
  );

describe("renewing a sign-in while another command changes the file", () => {
  it.live(
    "a sign-out during the renewal stays signed out, and another server's sign-in stays",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped();
        const file = `${directory}/credentials.json`;
        const other = "http://other.localhost:8787";
        const otherSignIn = {
          ...expiring(`${other}/api`, "synthetic-other-refresh"),
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        };
        const server = yield* renewingServer(() => {
          // `peal logout` for this server, and `peal login` to another, land while the renewal waits.
          writeFileSync(file, credentials({ [other]: otherSignIn }), { mode: 0o600 });
        });
        yield* fs.writeFileString(
          file,
          credentials({ [server.url]: expiring(`${server.url}/api`, "synthetic-refresh") }),
          {
            mode: 0o600,
          },
        );
        const token = yield* credential.pipe(
          withSettings({ PEAL_CONFIG_DIR: directory, PEAL_URL: server.url }),
        );
        assert.isTrue(Option.isNone(token));
        const saved = JSON.parse(readFileSync(file, "utf8")) as {
          servers: Record<string, SavedEntry>;
        };
        assert.deepStrictEqual(Object.keys(saved.servers), [other]);
        // The renewed token, saved nowhere, is revoked.
        assert.deepStrictEqual(server.revoked, ["synthetic-renewed-refresh"]);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("with no change meanwhile, the renewed sign-in is saved beside the others", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const file = `${directory}/credentials.json`;
      const other = "http://other.localhost:8787";
      const otherSignIn = expiring(`${other}/api`, "synthetic-other-refresh");
      const server = yield* renewingServer(() => undefined);
      yield* fs.writeFileString(
        file,
        credentials({
          [server.url]: expiring(`${server.url}/api`, "synthetic-refresh"),
          [other]: otherSignIn,
        }),
        { mode: 0o600 },
      );
      const token = yield* credential.pipe(
        withSettings({ PEAL_CONFIG_DIR: directory, PEAL_URL: server.url }),
      );
      assert.strictEqual(
        Option.map(token, Redacted.value).pipe(Option.getOrNull),
        "synthetic-renewed-access",
      );
      const saved = JSON.parse(readFileSync(file, "utf8")) as {
        servers: Record<string, { accessToken: string; refreshToken?: string }>;
      };
      assert.strictEqual(saved.servers[server.url]?.refreshToken, "synthetic-renewed-refresh");
      assert.strictEqual(saved.servers[other]?.refreshToken, "synthetic-other-refresh");
      assert.deepStrictEqual(server.revoked, []);
      const info = yield* fs.stat(file);
      assert.strictEqual(info.mode & 0o777, 0o600);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live(
    "a lock left behind by a command that ended without giving it back is taken once stale",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped();
        const file = `${directory}/credentials.json`;
        const server = yield* renewingServer(() => undefined);
        yield* fs.writeFileString(
          file,
          credentials({ [server.url]: expiring(`${server.url}/api`, "synthetic-refresh") }),
          {
            mode: 0o600,
          },
        );
        mkdirSync(`${file}.lock`);
        const longAgo = new Date(Date.now() - 60_000);
        utimesSync(`${file}.lock`, longAgo, longAgo);
        const token = yield* credential.pipe(
          withSettings({ PEAL_CONFIG_DIR: directory, PEAL_URL: server.url }),
        );
        assert.strictEqual(
          Option.map(token, Redacted.value).pipe(Option.getOrNull),
          "synthetic-renewed-access",
        );
        assert.isFalse(existsSync(`${file}.lock`));
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live(
    "two commands renewing at once get the same token: the file keeps it, and nothing is revoked",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped();
        const file = `${directory}/credentials.json`;
        const server = yield* renewingServer(() => undefined, 2);
        yield* fs.writeFileString(
          file,
          credentials({ [server.url]: expiring(`${server.url}/api`, "synthetic-refresh") }),
          {
            mode: 0o600,
          },
        );
        const settings = withSettings({ PEAL_CONFIG_DIR: directory, PEAL_URL: server.url });
        const tokens = yield* Effect.all([credential.pipe(settings), credential.pipe(settings)], {
          concurrency: 2,
        });
        assert.deepStrictEqual(
          tokens.map((token) => Option.map(token, Redacted.value).pipe(Option.getOrNull)),
          ["synthetic-renewed-access", "synthetic-renewed-access"],
        );
        const saved = JSON.parse(readFileSync(file, "utf8")) as {
          servers: Record<string, { refreshToken?: string }>;
        };
        assert.strictEqual(saved.servers[server.url]?.refreshToken, "synthetic-renewed-refresh");
        assert.deepStrictEqual(server.revoked, []);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live(
    "three commands renewing at once, one of them after another saved: the sign-in stays, and nothing is revoked",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped();
        const file = `${directory}/credentials.json`;
        // Two renewals get the same token; before the second saves, a third has renewed the one the first saved.
        const entryNow = () =>
          Object.values(
            (
              JSON.parse(readFileSync(file, "utf8")) as {
                servers: Record<string, SavedEntry>;
              }
            ).servers,
          )[0];
        const server = yield* renewingServer(async (answer) => {
          if (answer === 0) return;
          while (entryNow()?.["refreshToken"] !== "synthetic-renewed-refresh") {
            await new Promise((resolve) => setTimeout(resolve, 10));
          }
          // The third command renews the token the first saved, and saves its own.
          writeFileSync(
            file,
            credentials({
              [Object.keys(JSON.parse(readFileSync(file, "utf8")).servers)[0] ?? ""]: {
                ...entryNow(),
                refreshToken: "synthetic-third-refresh",
              },
            }),
            { mode: 0o600 },
          );
        }, 2);
        yield* fs.writeFileString(
          file,
          credentials({
            [server.url]: {
              ...expiring(`${server.url}/api`, "synthetic-refresh"),
              signIn: "synthetic-sign-in",
            },
          }),
          { mode: 0o600 },
        );
        const settings = withSettings({ PEAL_CONFIG_DIR: directory, PEAL_URL: server.url });
        yield* Effect.all([credential.pipe(settings), credential.pipe(settings)], {
          concurrency: 2,
        });
        const saved = JSON.parse(readFileSync(file, "utf8")) as {
          servers: Record<string, { refreshToken?: string; signIn?: string }>;
        };
        // The token the first saved and the third renewed is never revoked: that ends its family.
        assert.deepStrictEqual(server.revoked, []);
        assert.strictEqual(saved.servers[server.url]?.refreshToken, "synthetic-third-refresh");
        assert.strictEqual(saved.servers[server.url]?.signIn, "synthetic-sign-in");
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("credentials file lock and read safety", () => {
  it.live("concurrent stale-lock breaking preserves mutual exclusion (stale owner file)", () =>
    Effect.gen(function* () {
      const baseFs = yield* FileSystem.FileSystem;
      const directory = yield* baseFs.makeTempDirectoryScoped();
      const file = `${directory}/credentials.json`;
      const lock = `${file}.lock`;
      const staleOwner = `${lock}/owner-crashed`;
      mkdirSync(lock);
      writeFileSync(staleOwner, "", { mode: 0o600 });
      const longAgo = new Date(Date.now() - 60_000);
      utimesSync(staleOwner, longAgo, longAgo);
      utimesSync(lock, longAgo, longAgo);

      const bothSawStale = yield* Deferred.make<void>();
      const firstEnteredCs = yield* Deferred.make<void>();
      const secondTriedBreak = yield* Deferred.make<void>();
      let staleStatCalls = 0;

      // Force the classic TOCTOU interleaving: both contenders stat the stale
      // owner file before the first breaks it and acquires the lock; only after
      // the first is inside the critical section does the second run its
      // stale-break removal and retry.
      const wrappedFs: FileSystem.FileSystem = {
        ...baseFs,
        stat: (target) =>
          Effect.gen(function* () {
            const info = yield* baseFs.stat(target);
            if (target === staleOwner) {
              const call = ++staleStatCalls;
              if (call === 1) {
                yield* Deferred.await(bothSawStale);
              } else if (call === 2) {
                yield* Deferred.succeed(bothSawStale, undefined);
                yield* Deferred.await(firstEnteredCs);
              }
            }

            return info;
          }),
        remove: (target, options) =>
          baseFs.remove(target, options).pipe(
            Effect.ensuring(
              Effect.gen(function* () {
                if (target === staleOwner && (yield* Deferred.isDone(firstEnteredCs))) {
                  yield* Deferred.succeed(secondTriedBreak, undefined);
                }
              }),
            ),
          ),
      };

      let active = 0;
      let maxActive = 0;
      let entries = 0;
      const settings = withSettings({ PEAL_CONFIG_DIR: directory });

      const work = withFileLock(
        Effect.gen(function* () {
          active += 1;
          entries += 1;
          maxActive = Math.max(maxActive, active);
          const isFirst = entries === 1;
          if (isFirst) {
            yield* Deferred.succeed(firstEnteredCs, undefined);
            yield* Deferred.await(secondTriedBreak);
            // Give the second contender several retry ticks to attempt to break in.
            yield* Effect.sleep("80 millis");
            assert.isTrue(existsSync(lock));
            assert.strictEqual(readdirSync(lock).length, 1);
          }
          active -= 1;
        }),
      ).pipe(settings, Effect.provideService(FileSystem.FileSystem, wrappedFs));

      yield* Effect.all([work, work], { concurrency: 2 });

      assert.strictEqual(maxActive, 1);
      assert.strictEqual(entries, 2);
      assert.isFalse(existsSync(lock));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("concurrent stale-lock breaking preserves mutual exclusion (stale empty lock)", () =>
    Effect.gen(function* () {
      const baseFs = yield* FileSystem.FileSystem;
      const directory = yield* baseFs.makeTempDirectoryScoped();
      const file = `${directory}/credentials.json`;
      const lock = `${file}.lock`;
      mkdirSync(lock);
      const longAgo = new Date(Date.now() - 60_000);
      utimesSync(lock, longAgo, longAgo);

      const bothSawStale = yield* Deferred.make<void>();
      const firstEnteredCs = yield* Deferred.make<void>();
      const secondTriedRmdir = yield* Deferred.make<void>();
      let staleStatCalls = 0;

      const wrappedFs: FileSystem.FileSystem = {
        ...baseFs,
        stat: (target) =>
          Effect.gen(function* () {
            const info = yield* baseFs.stat(target);
            if (target === lock) {
              const call = ++staleStatCalls;
              if (call === 1) {
                yield* Deferred.await(bothSawStale);
              } else if (call === 2) {
                yield* Deferred.succeed(bothSawStale, undefined);
                yield* Deferred.await(firstEnteredCs);
              }
            }

            return info;
          }),
        remove: (target, options) =>
          baseFs.remove(target, options).pipe(
            Effect.ensuring(
              Effect.gen(function* () {
                if (target === lock && (yield* Deferred.isDone(firstEnteredCs))) {
                  yield* Deferred.succeed(secondTriedRmdir, undefined);
                }
              }),
            ),
          ),
      };

      let active = 0;
      let maxActive = 0;
      let entries = 0;
      const settings = withSettings({ PEAL_CONFIG_DIR: directory });

      const work = withFileLock(
        Effect.gen(function* () {
          active += 1;
          entries += 1;
          maxActive = Math.max(maxActive, active);
          const isFirst = entries === 1;
          if (isFirst) {
            yield* Deferred.succeed(firstEnteredCs, undefined);
            yield* Deferred.await(secondTriedRmdir);
            yield* Effect.sleep("80 millis");
            assert.isTrue(existsSync(lock));
            assert.strictEqual(readdirSync(lock).length, 1);
          }
          active -= 1;
        }),
      ).pipe(settings, Effect.provideService(FileSystem.FileSystem, wrappedFs));

      yield* Effect.all([work, work], { concurrency: 2 });

      assert.strictEqual(maxActive, 1);
      assert.strictEqual(entries, 2);
      assert.isFalse(existsSync(lock));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("releasing a lock you no longer own does not delete the new owner's lock", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const file = `${directory}/credentials.json`;
      const lock = `${file}.lock`;
      const settings = withSettings({ PEAL_CONFIG_DIR: directory });

      const aAcquired = yield* Deferred.make<string>();
      const allowARelease = yield* Deferred.make<void>();
      const bAcquired = yield* Deferred.make<string>();
      const allowBRelease = yield* Deferred.make<void>();

      const fiberA = yield* withFileLock(
        Effect.gen(function* () {
          const [ownerA] = readdirSync(lock);
          assert.isDefined(ownerA);
          yield* Deferred.succeed(aAcquired, ownerA);
          yield* Deferred.await(allowARelease);
        }),
      ).pipe(settings, Effect.forkChild);

      const ownerA = yield* Deferred.await(aAcquired);
      const longAgo = new Date(Date.now() - 60_000);
      utimesSync(`${lock}/${ownerA}`, longAgo, longAgo);
      utimesSync(lock, longAgo, longAgo);

      const fiberB = yield* withFileLock(
        Effect.gen(function* () {
          const [ownerB] = readdirSync(lock);
          assert.isDefined(ownerB);
          assert.notStrictEqual(ownerB, ownerA);
          yield* Deferred.succeed(bAcquired, ownerB);
          yield* Deferred.await(allowBRelease);
        }),
      ).pipe(settings, Effect.forkChild);

      const ownerB = yield* Deferred.await(bAcquired);

      // A finishes and runs its release finalizer while B actively holds the lock.
      yield* Deferred.succeed(allowARelease, undefined);
      yield* Fiber.join(fiberA);

      assert.isTrue(existsSync(lock));
      assert.deepStrictEqual(readdirSync(lock), [ownerB]);

      // A third contender C must still be blocked while B holds the lock.
      let cEntered = false;
      const fiberC = yield* withFileLock(
        Effect.sync(() => {
          cEntered = true;
        }),
      ).pipe(settings, Effect.forkChild);

      yield* Effect.sleep("80 millis");
      assert.isFalse(cEntered);

      yield* Deferred.succeed(allowBRelease, undefined);
      yield* Fiber.join(fiberB);
      yield* Fiber.join(fiberC);

      assert.isTrue(cEntered);
      assert.isFalse(existsSync(lock));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("changeFile fails without wiping a corrupt credentials.json", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const file = `${directory}/credentials.json`;
      const corrupt = '{"version":1,"servers":{broken';
      yield* fs.writeFileString(file, corrupt, { mode: 0o600 });
      const now = yield* DateTime.now;
      const expiresAt = DateTime.add(now, { hours: 1 });
      let changeCalled = false;

      const exit = yield* changeFile((current) => {
        changeCalled = true;
        return [
          {
            ...current,
            servers: {
              ...current.servers,
              "http://localhost:8787": {
                accessToken: "synthetic-new-token",
                expiresAt,
                scope: "workspace:read",
                resource: "http://localhost:8787/api",
              },
            },
          },
          undefined,
        ];
      }).pipe(withSettings({ PEAL_CONFIG_DIR: directory }), Effect.exit);

      assert.isTrue(Exit.isFailure(exit));
      assert.isFalse(changeCalled);
      assert.strictEqual(readFileSync(file, "utf8"), corrupt);
      assert.isFalse(existsSync(`${file}.lock`));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("changeFile fails without wiping an unreadable credentials.json", () =>
    Effect.gen(function* () {
      const baseFs = yield* FileSystem.FileSystem;
      const directory = yield* baseFs.makeTempDirectoryScoped();
      const file = `${directory}/credentials.json`;
      const other = "http://other.localhost:8787";
      const original = credentials({
        [other]: {
          accessToken: "synthetic-other-token",
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
          scope: "workspace:read",
          resource: `${other}/api`,
        },
      });
      yield* baseFs.writeFileString(file, original, { mode: 0o600 });
      const now = yield* DateTime.now;
      const expiresAt = DateTime.add(now, { hours: 1 });
      let changeCalled = false;

      const unreadableFs: FileSystem.FileSystem = {
        ...baseFs,
        readFileString: (target, encoding) =>
          target === file
            ? Effect.fail(
                PlatformError.systemError({
                  _tag: "PermissionDenied",
                  module: "FileSystem",
                  method: "readFileString",
                  pathOrDescriptor: target,
                }),
              )
            : baseFs.readFileString(target, encoding),
      };

      const exit = yield* changeFile((current) => {
        changeCalled = true;
        return [
          {
            ...current,
            servers: {
              ...current.servers,
              "http://localhost:8787": {
                accessToken: "synthetic-new-token",
                expiresAt,
                scope: "workspace:read",
                resource: "http://localhost:8787/api",
              },
            },
          },
          undefined,
        ];
      }).pipe(
        withSettings({ PEAL_CONFIG_DIR: directory }),
        Effect.provideService(FileSystem.FileSystem, unreadableFs),
        Effect.exit,
      );

      assert.isTrue(Exit.isFailure(exit));
      assert.isFalse(changeCalled);
      assert.strictEqual(readFileSync(file, "utf8"), original);
      assert.isFalse(existsSync(`${file}.lock`));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("changeFile initializes from empty when credentials.json is missing", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const directory = yield* fs.makeTempDirectoryScoped();
      const file = `${directory}/credentials.json`;
      const now = yield* DateTime.now;
      const expiresAt = DateTime.add(now, { hours: 1 });

      yield* changeFile((current) => [
        {
          ...current,
          servers: {
            ...current.servers,
            "http://localhost:8787": {
              accessToken: "synthetic-first-token",
              expiresAt,
              scope: "workspace:read",
              resource: "http://localhost:8787/api",
            },
          },
        },
        undefined,
      ]).pipe(withSettings({ PEAL_CONFIG_DIR: directory }));

      const saved = JSON.parse(readFileSync(file, "utf8")) as {
        servers: Record<string, { accessToken: string }>;
      };
      assert.strictEqual(
        saved.servers["http://localhost:8787"]?.accessToken,
        "synthetic-first-token",
      );
      assert.isFalse(existsSync(`${file}.lock`));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
