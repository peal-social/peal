import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, expect, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import { collectorConfig } from "../src/Docker/CollectorConfig.ts";
import { clientAddressHeader, doorCaddyfile, doorPorts } from "../src/Docker/Door.ts";
import { budgetOf, memoryShares, nodeHeapMiB, nodeMemoryOptions } from "../src/Docker/Memory.ts";
import { boundSettingNames, optionalSettings } from "../src/Docker/RunnerSettings.ts";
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
    return statSync(path).isDirectory() ? sourcesIn(path) : path.endsWith(".ts") ? [path] : [];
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

  it("include the legal model's root key, the inbox's, the AI's and X's analytics, on the Api as on the runners", () => {
    for (const name of [
      "PEAL_LEGAL_ROOT_KEY",
      "PEAL_INBOX_DIGEST_KEY",
      "PEAL_INBOX_PLATFORMS",
      "PEAL_INBOX_MESSAGES",
      "PEAL_AI_PROVIDER",
      "PEAL_AI_API_KEY",
      "X_ANALYTICS",
      "X_ANALYTICS_DAILY_READS",
      "PEAL_MEDIA_FOLDER_CLAIM",
    ]) {
      expect(optionalSettings).toContain(name);
    }
    const api = readFileSync(join(root, "src/Docker/PealApi.ts"), "utf8");
    expect(api).toContain("serverStartUp(");
  });
});

describe("the inbox's digest key", () => {
  const keyWith = (settings: Record<string, string>) =>
    digestKeyOf.pipe(
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(settings))),
      Effect.exit,
    );

  it.effect("is the operator's when set", () =>
    Effect.gen(function* () {
      const exit = yield* keyWith({
        PEAL_INBOX_DIGEST_KEY: "synthetic-operator-key",
        PUBLIC_URL: "https://sandbox.peal.test",
      });
      assert.isTrue(
        Exit.isSuccess(exit) && Redacted.value(exit.value) === "synthetic-operator-key",
      );
    }),
  );

  it.effect("falls back to the public synthetic key only on this machine", () =>
    Effect.gen(function* () {
      assert.isTrue(Exit.isSuccess(yield* keyWith({})));
      assert.isTrue(Exit.isSuccess(yield* keyWith({ PUBLIC_URL: "http://localhost:21234" })));
      // A server answering at a public name refuses to start without one.
      assert.isTrue(Exit.hasDies(yield* keyWith({ PUBLIC_URL: "https://sandbox.peal.test" })));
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

  it("leaves a quarter of a 4 GB server to the system and the uptime monitor beside the stack", () => {
    expect(sandbox.stack).toBeLessThanOrEqual(3072);
  });

  it("budgets no telemetry store: the records go to Axiom, or to the operator's endpoint", () => {
    for (const store of ["tempo", "loki", "prometheus", "grafana"])
      expect(memoryShares).not.toHaveProperty(store);
  });

  it.effect("bounds Node's heap on the Api and in the runners' image", () =>
    Effect.gen(function* () {
      assert.isBelow(nodeHeapMiB(sandbox, "runner"), sandbox.processes.runner);
      assert.include(
        yield* runnerDockerfile(sandbox),
        `ENV NODE_OPTIONS=${nodeMemoryOptions(sandbox, "runner")}`,
      );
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
