import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { afterAll, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { runtimeDockerfileText } from "peal-server/Docker/Runtime";
import { devImages } from "peal-stacks-dev/Settings";
import { renderServiceDockerfile } from "../src/BuildContext.ts";
import { bootScript } from "../src/SecretBoot.ts";

const repositoryRoot = path.resolve(import.meta.dirname, "../../../../..");
const work = mkdtempSync(path.join(tmpdir(), "peal-app-images-test-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const runBoot = (env: Readonly<Record<string, string>>): Record<string, string | undefined> => {
  const dir = mkdtempSync(path.join(work, "boot-"));
  writeFileSync(path.join(dir, "boot.mjs"), bootScript("./index.mjs"));
  writeFileSync(
    path.join(dir, "index.mjs"),
    `console.log(JSON.stringify({
      BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
      PEAL_TOKEN_KEYS: process.env.PEAL_TOKEN_KEYS,
      PEAL_VISITOR_SALT: process.env.PEAL_VISITOR_SALT,
      PEAL_INBOX_DIGEST_KEY: process.env.PEAL_INBOX_DIGEST_KEY,
      PEAL_LEGAL_ROOT_KEY: process.env.PEAL_LEGAL_ROOT_KEY,
      PEAL_BILLING_ROOT_KEY: process.env.PEAL_BILLING_ROOT_KEY,
      PEAL_ACCESS_ROOT_KEY: process.env.PEAL_ACCESS_ROOT_KEY,
      PEAL_RECEIPT_KEY: process.env.PEAL_RECEIPT_KEY,
      CLUSTER_GATEWAY_TOKEN: process.env.CLUSTER_GATEWAY_TOKEN,
      CLUSTER_Peal_TOKEN: process.env.CLUSTER_Peal_TOKEN,
      BLUESKY_CLIENT_KEYS: process.env.BLUESKY_CLIENT_KEYS,
    }));`,
  );
  const stdout = execFileSync(process.execPath, [path.join(dir, "boot.mjs")], {
    env: { PATH: process.env["PATH"] ?? "", ...env },
    encoding: "utf-8",
  });
  return JSON.parse(stdout) as Record<string, string | undefined>;
};

describe("app-images secret bootstrap", () => {
  it("derives every internal secret deterministically from PEAL_SECRET_KEY", () => {
    const first = runBoot({
      PEAL_SECRET_KEY: "synthetic-master-secret-0123456789abcdef",
      PUBLIC_URL: "https://peal.example.com",
    });
    const second = runBoot({
      PEAL_SECRET_KEY: "synthetic-master-secret-0123456789abcdef",
      PUBLIC_URL: "https://peal.example.com",
    });

    expect(first).toEqual(second);
    expect(first["BETTER_AUTH_SECRET"]).toHaveLength(64);
    expect(first["PEAL_TOKEN_KEYS"]).toMatch(/^stage-1:[A-Za-z0-9+/]+={0,2}$/u);
    expect(first["CLUSTER_GATEWAY_TOKEN"]).toBe(first["CLUSTER_Peal_TOKEN"]);
    expect(first["PEAL_VISITOR_SALT"]).toHaveLength(64);
    expect(first["PEAL_INBOX_DIGEST_KEY"]).toHaveLength(64);
    expect(first["PEAL_LEGAL_ROOT_KEY"]).toHaveLength(64);
    expect(first["PEAL_BILLING_ROOT_KEY"]).toHaveLength(64);
    expect(first["PEAL_ACCESS_ROOT_KEY"]).toHaveLength(64);
    expect(first["PEAL_RECEIPT_KEY"]).toHaveLength(64);
    expect(first["BLUESKY_CLIENT_KEYS"]).toMatch(/^stage-1:[A-Za-z0-9_-]+$/u);
  });

  it("omits BLUESKY_CLIENT_KEYS on localhost or non-HTTPS URLs and keeps explicit overrides", () => {
    const local = runBoot({
      PEAL_SECRET_KEY: "synthetic-master-secret",
      PUBLIC_URL: "http://localhost:3001",
      BETTER_AUTH_SECRET: "explicit-override-secret",
    });

    expect(local["BLUESKY_CLIENT_KEYS"]).toBeUndefined();
    expect(local["BETTER_AUTH_SECRET"]).toBe("explicit-override-secret");
    expect(local["PEAL_TOKEN_KEYS"]).toBeDefined();

    const httpsWithPort = runBoot({
      PEAL_SECRET_KEY: "synthetic-master-secret",
      PUBLIC_URL: "https://peal.example.com:8443",
    });
    expect(httpsWithPort["BLUESKY_CLIENT_KEYS"]).toBeUndefined();
  });

  it("is a no-op when PEAL_SECRET_KEY is unset", () => {
    const unset = runBoot({ PUBLIC_URL: "https://peal.example.com" });
    expect(unset["BETTER_AUTH_SECRET"]).toBeUndefined();
    expect(unset["PEAL_TOKEN_KEYS"]).toBeUndefined();
  });
});

describe("app-images Dockerfiles and compose file", () => {
  it("generates non-root api and runner Dockerfiles with healthchecks over runtimeBase", async () => {
    const runtimeBase = await Effect.runPromise(
      runtimeDockerfileText.pipe(Effect.provide(NodeServices.layer)),
    );
    const api = renderServiceDockerfile({
      runtimeBase,
      title: "peal-api",
      description: "Peal HTTP API",
      version: "0.1.0",
      revision: "abc1234",
      envLines: ["ENV PORT=3000"],
      expose: "3000",
      healthUrl: "http://127.0.0.1:3000/api/health",
    });
    const runner = renderServiceDockerfile({
      runtimeBase,
      title: "peal-runner",
      description: "Peal Effect Cluster runner",
      version: "0.1.0",
      revision: "abc1234",
      envLines: [],
      expose: "34431 34500",
      healthUrl: "http://127.0.0.1:34500/health",
    });

    expect(api).toContain("USER node");
    expect(api).toContain("EXPOSE 3000");
    expect(api).toContain("http://127.0.0.1:3000/api/health");
    expect(api).toContain('ENTRYPOINT ["node", "/app/boot.mjs"]');
    expect(api).toContain('org.opencontainers.image.version="0.1.0"');

    expect(runner).toContain("USER node");
    expect(runner).toContain("EXPOSE 34431 34500");
    expect(runner).toContain("http://127.0.0.1:34500/health");
    expect(runner).toContain('ENTRYPOINT ["node", "/app/boot.mjs"]');
    expect(runner).toContain('org.opencontainers.image.revision="abc1234"');
  });

  it("pins Postgres, SeaweedFS, and Mailpit digests in docker-compose.yml to match devImages", () => {
    const compose = readFileSync(
      path.join(
        repositoryRoot,
        "packages",
        "peal-stacks",
        "tooling",
        "compose",
        "docker-compose.yml",
      ),
      "utf-8",
    );

    expect(compose).toContain(`image: ${devImages.postgres}`);
    expect(compose).toContain(`image: ${devImages.seaweedfs}`);
    expect(compose).toContain(`image: ${devImages.mailpit}`);
    expect(compose).toContain("ghcr.io/peal-social/peal-api:${PEAL_IMAGE_TAG:-latest}");
    expect(compose).toContain("ghcr.io/peal-social/peal-runner:${PEAL_IMAGE_TAG:-latest}");
    expect(compose).toContain("ghcr.io/peal-social/peal-web:${PEAL_IMAGE_TAG:-latest}");
    expect(compose).toContain("CLUSTER_RUNNER_HOST: runner");
    expect(compose).toContain("CLUSTER_Peal_GATEWAY: http://runner:34500");
    expect(compose).toContain("peal_postgres:/var/lib/postgresql");
  });
});
