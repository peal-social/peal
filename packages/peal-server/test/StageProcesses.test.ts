import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { collectorConfig } from "../src/Docker/CollectorConfig.ts";
import { clientAddressHeader, doorCaddyfile, doorPorts } from "../src/Docker/Door.ts";
import { budgetOf, nodeHeapMiB, nodeMemoryOptions } from "../src/Docker/Memory.ts";
import { boundSettingNames } from "../src/Docker/RunnerSettings.ts";
import { runnerDockerfile } from "../src/Docker/Runtime.ts";
import { serverEnvironment, settingsOf } from "../src/Docker/Settings.ts";
import { digestKeyOf } from "../src/Inbox/InboxSettings.ts";
import { defaultPublicUrl, isLoopback } from "../src/PublicUrl.ts";

// What the App stack gives each process of a stage: every setting the
// server reads bound onto the Api and the runners, a digest key no server
// at a public name falls back from, the operators' door telling the
// client's address, each process within its share of a 4 GB server, and
// one default address.

const root = new URL("..", import.meta.url).pathname;

/** Every `.ts` file under a folder. */
const sourcesIn = (folder: string): ReadonlyArray<string> =>
  readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) return sourcesIn(path);
    return path.endsWith(".ts") ? [path] : [];
  });

/** The settings a source names: `Config.<kind>("NAME")`, `optional("NAME")`, `platformsOf("NAME")`. */
const namedIn = (text: string): ReadonlyArray<string> =>
  [
    ...text.matchAll(
      /(?:Config\.\w+|optional|platformsOf|secretOrStandIn)\(\s*"([A-Z][A-Z0-9_]+)"/gu,
    ),
  ].flatMap((match) => (match[1] === undefined ? [] : [match[1]]));

/**
 * What the server reads that a stage never binds: the stack's own
 * (`INDEX_DATABASE_URL`, the cluster's, the port, the image's), the
 * developer's machine's and the tests' alone, and the switches a stage's
 * typed record sets.
 */
const unbound = new Set([
  "INDEX_DATABASE_URL",
  "CLUSTER_DATABASE_URL",
  "CLUSTER_SHARD_GROUPS",
  "PORT",
  "NODE_ENV",
  "PEAL_DOCKER_HOST",
  "PEAL_FFPROBE_PATH",
  "PEAL_LOCAL_BUCKET_URL",
  "GOOGLE_SIGN_IN_ISSUER",
  "TURNSTILE_VERIFY_URL",
  "RESEND_API_BASE_URL",
  // The payment provider's mock, a developer's stage's record alone.
  "STRIPE_API_URL",
  // A fake X in the tests.
  "X_API_URL",
  // Per-process telemetry service name set by Telemetry / container definitions, never shared across processes.
  "OTEL_SERVICE_NAME",
]);

describe("the settings a stage binds", () => {
  it("name every setting the server and its AI processes read", () => {
    const sources = [
      ...sourcesIn(join(root, "src")),
      ...sourcesIn(join(root, "../peal-ai/src")),
    ].filter((path) => !path.includes("/Docker/"));
    const read = new Set(sources.flatMap((path) => namedIn(readFileSync(path, "utf8"))));
    // The AI's settings are named by prefix (`${prefix}_PROVIDER`).
    for (const prefix of ["PEAL_AI", "PEAL_AI_IMAGE"]) {
      for (const suffix of ["PROVIDER", "API_KEY", "MODEL", "BASE_URL"])
        read.add(`${prefix}_${suffix}`);
    }
    const bound = new Set(boundSettingNames("sandbox"));
    const missing = [...read].filter((name) => !bound.has(name) && !unbound.has(name)).toSorted();
    expect(missing).toEqual([]);
  });
});

describe("the inbox's digest key", () => {
  const keyWith = (settings: Record<string, string>) =>
    digestKeyOf.pipe(
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(settings))),
      Effect.exit,
    );

  it.effect("falls back to the public synthetic key only on this machine", () =>
    Effect.gen(function* () {
      const defaultKey = yield* keyWith({});
      assert.isTrue(Exit.isSuccess(defaultKey));
      const localKey = yield* keyWith({ PUBLIC_URL: "http://localhost:21234" });
      assert.isTrue(Exit.isSuccess(localKey));
      // A server answering at a public name refuses to start without one.
      const publicKey = yield* keyWith({ PUBLIC_URL: "https://sandbox.peal.test" });
      assert.isTrue(Exit.hasDies(publicKey));
    }),
  );
});

describe("the operators' door", () => {
  it("answers as at the public name and tells the client's address in the edge's header, replacing a client's own", () => {
    const caddyfile = doorCaddyfile("https://sandbox.peal.social");
    expect(caddyfile).toContain(`:${doorPorts.api} {`);
    expect(caddyfile).toContain("header_up Host sandbox.peal.social");
    expect(caddyfile).toContain("header_up Origin https://sandbox.peal.social");
    expect(caddyfile).toContain("header_up Cf-Connecting-Ip {remote_host}");
  });

  it.each(["sandbox", "production"])("is read by sign-in on the %s stage", (stage) => {
    expect(serverEnvironment(settingsOf(stage))["AUTH_IP_HEADERS"]).toBe(clientAddressHeader);
  });
});

describe("each process's share of the server's memory", () => {
  const sandbox = budgetOf(settingsOf("sandbox"), 4096);

  it.effect("bounds Node's heap on the Api and in the runners' image", () =>
    Effect.gen(function* () {
      assert.isBelow(nodeHeapMiB(sandbox, "runner"), sandbox.processes.runner);
      const dockerfile = yield* runnerDockerfile(sandbox);
      assert.include(dockerfile, `ENV NODE_OPTIONS=${nodeMemoryOptions(sandbox, "runner")}`);
      assert.include(
        readFileSync(join(root, "src/Docker/PealApi.ts"), "utf8"),
        'NODE_OPTIONS: nodeMemoryOptions(budget, "api")',
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it("bounds the collector by its budget's size, not by a share of the whole server", () => {
    const operator = { endpoint: "https://otlp.example.test", headers: [] };
    const memoryMiB = sandbox.processes.collector;
    const { processors } = collectorConfig({
      telemetry: "production",
      memoryMiB,
      stage: "sandbox",
      axiom: undefined,
      operator,
    });
    expect(processors.memory_limiter.limit_mib).toBeLessThan(memoryMiB);
    expect(processors.memory_limiter.spike_limit_mib).toBeLessThan(
      processors.memory_limiter.limit_mib,
    );
  });
});

describe("PUBLIC_URL", () => {
  it("has one default, read in one place", () => {
    expect(defaultPublicUrl).toBe("http://localhost:8787");
    const readers = sourcesIn(join(root, "src")).filter(
      (path) =>
        !path.endsWith("/PublicUrl.ts") && readFileSync(path, "utf8").includes('"PUBLIC_URL"'),
    );
    expect(readers).toEqual([]);
  });

  it("is this machine's on a loopback host only", () => {
    expect(isLoopback("http://localhost:8787")).toBe(true);
    expect(isLoopback("http://127.0.0.1:3000")).toBe(true);
    expect(isLoopback("https://sandbox.peal.social")).toBe(false);
  });
});
