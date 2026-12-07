import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import { Effect, Exit, Schema } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";

import {
  assertManifestVersionsMatch,
  loadServerManifest,
  loadPluginBundle,
  loadSkillBundle,
  parsePublishArguments,
  publishPluginToClawhub,
  publishToClawhub,
  publishToMcpRegistry,
} from "./publish-skills.ts";

const { version } = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ version: Schema.String }))
)(
  readFileSync(
    path.join(
      import.meta.dirname,
      "..",
      "packages",
      "peal-skills",
      "plugin.json"
    ),
    "utf-8"
  )
);

const ValidateBodySchema = Schema.Struct({
  $schema: Schema.String,
  name: Schema.String,
  version: Schema.String,
});

const OidcExchangeBodySchema = Schema.Struct({
  oidc_token: Schema.String,
});

const ClawhubPayloadSchema = Schema.Struct({
  acceptLicenseTerms: Schema.Boolean,
  changelog: Schema.String,
  displayName: Schema.String,
  ownerHandle: Schema.String,
  slug: Schema.String,
  tags: Schema.Array(Schema.String),
  version: Schema.String,
});

const decodeValidateBody = Schema.decodeUnknownSync(
  Schema.fromJsonString(ValidateBodySchema)
);

const decodeOidcExchangeBody = Schema.decodeUnknownSync(
  Schema.fromJsonString(OidcExchangeBodySchema)
);

const decodeClawhubPayload = Schema.decodeUnknownSync(
  Schema.fromJsonString(ClawhubPayloadSchema)
);

const parseMultipartClawhub = (body: string) => {
  const payloadMatch = /name="payload"\r?\n\r?\n(?<json>\{[^\r\n]+\})/u.exec(
    body
  );

  if (payloadMatch?.groups?.["json"] === undefined) {
    throw new Error("Missing multipart payload field");
  }

  const files = [...body.matchAll(/name="files"; filename="(?<name>[^"]+)"/gu)]
    .flatMap((match) => {
      const name = match.groups?.["name"];

      return name === undefined || name === "" ? [] : [name];
    })
    .toSorted((left, right) => left.localeCompare(right));

  return {
    files,
    payload: decodeClawhubPayload(payloadMatch.groups["json"]),
  };
};

describe("parsePublishArguments", () => {
  it("parses each target and dry-run flag", () => {
    expect(parsePublishArguments(["check"])).toEqual({
      dryRun: true,
      target: "check",
    });
    expect(parsePublishArguments(["mcp-registry"])).toEqual({
      dryRun: false,
      target: "mcp-registry",
    });
    expect(parsePublishArguments(["mcp-registry", "--dry-run"])).toEqual({
      dryRun: true,
      target: "mcp-registry",
    });
    expect(parsePublishArguments(["clawhub"])).toEqual({
      dryRun: false,
      target: "clawhub",
    });
    expect(parsePublishArguments(["all", "--dry-run"])).toEqual({
      dryRun: true,
      target: "all",
    });
  });

  it("refuses unknown targets or flags", () => {
    expect(() => parsePublishArguments([])).toThrow("Usage");
    expect(() => parsePublishArguments(["cursor"])).toThrow("Usage");
    expect(() => parsePublishArguments(["clawhub", "--force"])).toThrow(
      "Usage"
    );
  });
});

describe("packages/peal-skills manifests and bundle", () => {
  it("keeps all plugin manifests, server.json, SKILL.md, and CHANGELOG.md in lockstep", async () => {
    const lockstep = await Effect.runPromise(assertManifestVersionsMatch());
    const server = await Effect.runPromise(loadServerManifest());
    const bundle = await Effect.runPromise(loadSkillBundle());

    expect(lockstep).toBe(version);
    expect(version).toMatch(/^\d+\.\d+\.\d+$/u);
    expect(server.name).toBe("io.github.peal-social/peal");
    expect(server.version).toBe(version);
    expect(server._schema).toBe(
      "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json"
    );
    expect(bundle.slug).toBe("peal");
    expect(bundle.version).toBe(version);
    expect(bundle.files.some((file) => file.relPath === "SKILL.md")).toBe(true);
    expect(bundle.files.some((file) => file.relPath === "LICENSE")).toBe(false);

    const skillEntry = bundle.files.find((file) => file.relPath === "SKILL.md");
    const skillText = new TextDecoder().decode(skillEntry?.bytes);

    expect(skillText).toContain("license: MIT-0");
    expect(skillText).not.toContain("license: Apache-2.0");
  });
});

describe("loadPluginBundle", () => {
  it("ships the host manifests, MCP configs and the skill, and no build files", async () => {
    const bundle = await Effect.runPromise(loadPluginBundle());
    const files = bundle.files.map((file) => file.relPath);

    expect(bundle.name).toBe("peal");
    expect(bundle.version).toBe(version);
    expect(bundle.displayName).toBe("Peal");

    for (const expected of [
      ".claude-plugin/plugin.json",
      ".codex-plugin/plugin.json",
      ".cursor-plugin/plugin.json",
      ".mcp.json",
      "LICENSE",
      "README.md",
      "assets/icon.png",
      "mcp.json",
      "plugin.json",
      "skills/peal/SKILL.md",
      "skills/peal/references/http.md",
    ]) {
      expect(files).toContain(expected);
    }

    for (const excluded of [
      "oxlint.config.ts",
      "project.json",
      "server.json",
      "tsconfig.json",
    ]) {
      expect(files).not.toContain(excluded);
    }

    expect(files.some((file) => file.startsWith("test/"))).toBe(false);
  });
});

interface CapturedMcpPublish {
  oidcAudience: string | null;
  publishedAuth: string | null;
  publishedName: string | undefined;
  validatedSchema: string | undefined;
}

describe("publishToMcpRegistry (E2E via @distilled.cloud/mcp-registry)", () => {
  it("validates, checks idempotency, exchanges GitHub OIDC, and publishes", async () => {
    const calls: string[] = [];

    const captured: CapturedMcpPublish = {
      oidcAudience: null,
      publishedAuth: null,
      publishedName: undefined,
      validatedSchema: undefined,
    };

    const server = Bun.serve({
      async fetch(request) {
        const url = new URL(request.url);
        calls.push(`${request.method} ${url.pathname}`);

        if (request.method === "POST" && url.pathname === "/v0.1/validate") {
          const body = decodeValidateBody(await request.text());
          captured.validatedSchema = body.$schema;

          return Response.json({ issues: [], valid: true });
        }

        if (
          request.method === "GET" &&
          url.pathname.startsWith("/v0.1/servers/")
        ) {
          return Response.json(
            {
              detail: "Server not found",
              status: 404,
              title: "Not Found",
            },
            {
              headers: { "content-type": "application/problem+json" },
              status: 404,
            }
          );
        }

        if (request.method === "GET" && url.pathname === "/github-oidc") {
          captured.oidcAudience = url.searchParams.get("audience");

          if (request.headers.get("authorization") !== "Bearer gh-req-token") {
            return new Response("Unauthorized", { status: 401 });
          }

          return Response.json({ value: "gh-oidc-jwt-123" });
        }

        if (
          request.method === "POST" &&
          url.pathname === "/v0.1/auth/github-oidc"
        ) {
          const body = decodeOidcExchangeBody(await request.text());

          if (body.oidc_token !== "gh-oidc-jwt-123") {
            return new Response("Bad OIDC token", { status: 401 });
          }

          return Response.json({
            expires_at: Math.floor(Date.now() / 1000) + 300,
            registry_token: "mcp-registry-jwt-456",
          });
        }

        if (request.method === "POST" && url.pathname === "/v0.1/publish") {
          captured.publishedAuth = request.headers.get("authorization");
          const body = decodeValidateBody(await request.text());
          captured.publishedName = body.name;

          return Response.json({
            _meta: {},
            server: {
              $schema: body.$schema,
              description: "Peal",
              name: body.name,
              version: body.version,
            },
          });
        }

        return new Response("Not Found", { status: 404 });
      },
      port: 0,
    });

    try {
      const apiBaseUrl = `http://127.0.0.1:${server.port}`;

      const result = await Effect.runPromise(
        publishToMcpRegistry({
          apiBaseUrl,
          dryRun: false,
          env: {
            ACTIONS_ID_TOKEN_REQUEST_TOKEN: "gh-req-token",
            ACTIONS_ID_TOKEN_REQUEST_URL: `${apiBaseUrl}/github-oidc`,
          },
        }).pipe(Effect.provide(FetchHttpClient.layer))
      );

      expect(result.status).toBe("published");
      expect(result.serverName).toBe("io.github.peal-social/peal");
      expect(captured.validatedSchema).toBe(
        "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json"
      );
      expect(captured.oidcAudience).toBe(apiBaseUrl);
      expect(captured.publishedAuth).toBe("Bearer mcp-registry-jwt-456");
      expect(captured.publishedName).toBe("io.github.peal-social/peal");
      expect(calls).toEqual([
        "POST /v0.1/validate",
        `GET /v0.1/servers/io.github.peal-social%2Fpeal/versions/${version}`,
        "GET /github-oidc",
        "POST /v0.1/auth/github-oidc",
        "POST /v0.1/publish",
      ]);
    } finally {
      await server.stop(true);
    }
  });

  it("skips publishing when the version is already on the registry", async () => {
    const calls: string[] = [];

    const server = Bun.serve({
      fetch(request) {
        const url = new URL(request.url);
        calls.push(`${request.method} ${url.pathname}`);

        if (request.method === "POST" && url.pathname === "/v0.1/validate") {
          return Response.json({ issues: [], valid: true });
        }

        if (
          request.method === "GET" &&
          url.pathname.startsWith("/v0.1/servers/")
        ) {
          return Response.json({
            _meta: {},
            server: {
              $schema:
                "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
              description: "Peal",
              name: "io.github.peal-social/peal",
              version,
            },
          });
        }

        return new Response("Unexpected call", { status: 500 });
      },
      port: 0,
    });

    try {
      const result = await Effect.runPromise(
        publishToMcpRegistry({
          apiBaseUrl: `http://127.0.0.1:${server.port}`,
          dryRun: false,
          env: {},
        }).pipe(Effect.provide(FetchHttpClient.layer))
      );

      expect(result).toEqual({
        serverName: "io.github.peal-social/peal",
        status: "already-published",
        version,
      });
      expect(calls).toEqual([
        "POST /v0.1/validate",
        `GET /v0.1/servers/io.github.peal-social%2Fpeal/versions/${version}`,
      ]);
    } finally {
      await server.stop(true);
    }
  });

  it("fails before publishing when validation reports issues", async () => {
    const server = Bun.serve({
      fetch(request) {
        const url = new URL(request.url);

        if (request.method === "POST" && url.pathname === "/v0.1/validate") {
          return Response.json({
            issues: [
              {
                message: "description exceeds 100 chars",
                path: "description",
                severity: "error",
                source: "schema",
              },
            ],
            valid: false,
          });
        }

        return new Response("Unexpected call", { status: 500 });
      },
      port: 0,
    });

    try {
      const exit = await Effect.runPromiseExit(
        publishToMcpRegistry({
          apiBaseUrl: `http://127.0.0.1:${server.port}`,
          dryRun: true,
          env: {},
        }).pipe(Effect.provide(FetchHttpClient.layer))
      );

      expect(Exit.isFailure(exit)).toBe(true);
    } finally {
      await server.stop(true);
    }
  });
});

describe("publishToClawhub (E2E via @distilled.cloud/clawhub)", () => {
  it("defaults ownerHandle to peal org, checks idempotency, and uploads multipart skill bundle", async () => {
    const calls: string[] = [];
    let receivedPayload: typeof ClawhubPayloadSchema.Type | undefined;
    let receivedFiles: readonly string[] = [];

    const server = Bun.serve({
      async fetch(request) {
        const url = new URL(request.url);
        calls.push(`${request.method} ${url.pathname}`);

        if (request.headers.get("authorization") !== "Bearer clh_test_token") {
          return new Response("Unauthorized", { status: 401 });
        }

        if (
          request.method === "GET" &&
          url.pathname === `/api/v1/skills/peal/versions/${version}`
        ) {
          expect(url.searchParams.get("ownerHandle")).toBe("peal");

          return new Response("Not Found", { status: 404 });
        }

        if (request.method === "POST" && url.pathname === "/api/v1/skills") {
          const parsed = parseMultipartClawhub(await request.text());
          receivedPayload = parsed.payload;
          receivedFiles = parsed.files;

          return Response.json({
            ok: true,
            publicationStatus: "published",
            skillId: "skill_1",
            versionId: "ver_1",
          });
        }

        return new Response("Not Found", { status: 404 });
      },
      port: 0,
    });

    try {
      const result = await Effect.runPromise(
        publishToClawhub({
          apiBaseUrl: `http://127.0.0.1:${server.port}`,
          dryRun: false,
          env: { CLAWHUB_TOKEN: "clh_test_token" },
        }).pipe(Effect.provide(FetchHttpClient.layer))
      );

      expect(result).toEqual({
        ownerHandle: "peal",
        publicationStatus: "published",
        slug: "peal",
        status: "published",
        version,
        versionId: "ver_1",
      });
      expect(receivedPayload?.slug).toBe("peal");
      expect(receivedPayload?.displayName).toBe("Peal");
      expect(receivedPayload?.version).toBe(version);
      expect(receivedPayload?.ownerHandle).toBe("peal");
      expect(receivedPayload?.acceptLicenseTerms).toBe(true);
      expect(receivedPayload?.tags).toEqual(["latest"]);
      expect(receivedFiles).toContain("SKILL.md");
      expect(receivedFiles).not.toContain("LICENSE");
      expect(receivedFiles.length).toBeGreaterThanOrEqual(10);
      expect(calls).toEqual([
        `GET /api/v1/skills/peal/versions/${version}`,
        "POST /api/v1/skills",
      ]);
    } finally {
      await server.stop(true);
    }
  });

  it("skips uploading when the version already exists on ClawHub", async () => {
    const calls: string[] = [];

    const server = Bun.serve({
      fetch(request) {
        const url = new URL(request.url);
        calls.push(`${request.method} ${url.pathname}`);

        if (
          request.method === "GET" &&
          url.pathname === `/api/v1/skills/peal/versions/${version}`
        ) {
          return Response.json({
            skill: { displayName: "Peal", slug: "peal" },
            version: { version },
          });
        }

        return new Response("Unexpected call", { status: 500 });
      },
      port: 0,
    });

    try {
      const result = await Effect.runPromise(
        publishToClawhub({
          apiBaseUrl: `http://127.0.0.1:${server.port}`,
          dryRun: false,
          env: {
            CLAWHUB_OWNER_HANDLE: "peal-social",
            CLAWHUB_TOKEN: "clh_test_token",
          },
        }).pipe(Effect.provide(FetchHttpClient.layer))
      );

      expect(result).toEqual({
        ownerHandle: "peal-social",
        slug: "peal",
        status: "already-published",
        version,
      });
      expect(calls).toEqual([`GET /api/v1/skills/peal/versions/${version}`]);
    } finally {
      await server.stop(true);
    }
  });

  it("refuses live publish when CLAWHUB_TOKEN is missing", async () => {
    const exit = await Effect.runPromiseExit(
      publishToClawhub({
        apiBaseUrl: "http://127.0.0.1:1",
        dryRun: false,
        env: {},
      }).pipe(Effect.provide(FetchHttpClient.layer))
    );

    expect(Exit.isFailure(exit)).toBe(true);
  });
});

const ClawhubPluginPayloadSchema = Schema.Struct({
  bundle: Schema.Struct({
    format: Schema.String,
    hostTargets: Schema.Array(Schema.String),
  }),
  changelog: Schema.String,
  displayName: Schema.String,
  family: Schema.String,
  name: Schema.String,
  ownerHandle: Schema.String,
  source: Schema.optional(
    Schema.Struct({
      commit: Schema.String,
      importedAt: Schema.Number,
      kind: Schema.String,
      path: Schema.String,
      ref: Schema.String,
      repo: Schema.String,
      url: Schema.String,
    })
  ),
  tags: Schema.Array(Schema.String),
  version: Schema.String,
});

const decodeClawhubPluginPayload = Schema.decodeUnknownSync(
  Schema.fromJsonString(ClawhubPluginPayloadSchema)
);

describe("publishPluginToClawhub (E2E via @distilled.cloud/clawhub)", () => {
  it("checks idempotency, then uploads the bundle plugin under the peal org with its source commit", async () => {
    const calls: string[] = [];
    let receivedPayload: typeof ClawhubPluginPayloadSchema.Type | undefined;
    let receivedFiles: readonly string[] = [];

    const server = Bun.serve({
      async fetch(request) {
        const url = new URL(request.url);
        calls.push(`${request.method} ${url.pathname}`);

        if (request.headers.get("authorization") !== "Bearer clh_test_token") {
          return new Response("Unauthorized", { status: 401 });
        }

        if (
          request.method === "GET" &&
          url.pathname === `/api/v1/packages/peal/versions/${version}`
        ) {
          return new Response("Not Found", { status: 404 });
        }

        if (request.method === "POST" && url.pathname === "/api/v1/packages") {
          const body = await request.text();

          const json = /name="payload"\r?\n\r?\n(?<json>\{[^\r\n]+\})/u.exec(
            body
          )?.groups?.["json"];

          receivedPayload = decodeClawhubPluginPayload(json ?? "");
          receivedFiles = [
            ...body.matchAll(/name="files"; filename="(?<name>[^"]+)"/gu),
          ].map((match) => match.groups?.["name"] ?? "");

          return Response.json({
            ok: true,
            packageId: "pkg_1",
            publicationStatus: "pending",
            releaseId: "rel_1",
          });
        }

        return new Response("Not Found", { status: 404 });
      },
      port: 0,
    });

    try {
      const result = await Effect.runPromise(
        publishPluginToClawhub({
          apiBaseUrl: `http://127.0.0.1:${server.port}`,
          dryRun: false,
          env: {
            CLAWHUB_TOKEN: "clh_test_token",
            GITHUB_REF_NAME: "main",
            GITHUB_REPOSITORY: "peal-social/peal",
            GITHUB_SHA: "0123456789abcdef0123456789abcdef01234567",
          },
        }).pipe(Effect.provide(FetchHttpClient.layer))
      );

      expect(result).toEqual({
        name: "peal",
        ownerHandle: "peal",
        publicationStatus: "pending",
        releaseId: "rel_1",
        status: "published",
        version,
      });
      expect(receivedPayload?.family).toBe("bundle-plugin");
      expect(receivedPayload?.name).toBe("peal");
      expect(receivedPayload?.ownerHandle).toBe("peal");
      expect(receivedPayload?.version).toBe(version);
      expect(receivedPayload?.bundle).toEqual({
        format: "codex",
        hostTargets: [],
      });
      expect(receivedPayload?.source).toMatchObject({
        commit: "0123456789abcdef0123456789abcdef01234567",
        kind: "github",
        path: "packages/peal-skills",
        ref: "main",
        repo: "peal-social/peal",
        url: "https://github.com/peal-social/peal",
      });
      expect(receivedFiles).toContain(".codex-plugin/plugin.json");
      expect(receivedFiles).toContain("skills/peal/SKILL.md");
      expect(receivedFiles).not.toContain("project.json");
      expect(calls).toEqual([
        `GET /api/v1/packages/peal/versions/${version}`,
        "POST /api/v1/packages",
      ]);
    } finally {
      await server.stop(true);
    }
  });

  it("skips uploading when the plugin version already exists", async () => {
    const calls: string[] = [];

    const server = Bun.serve({
      fetch(request) {
        const url = new URL(request.url);
        calls.push(`${request.method} ${url.pathname}`);

        if (
          request.method === "GET" &&
          url.pathname === `/api/v1/packages/peal/versions/${version}`
        ) {
          return Response.json({
            package: { name: "peal" },
            version: { version },
          });
        }

        return new Response("Unexpected call", { status: 500 });
      },
      port: 0,
    });

    try {
      const result = await Effect.runPromise(
        publishPluginToClawhub({
          apiBaseUrl: `http://127.0.0.1:${server.port}`,
          dryRun: false,
          env: { CLAWHUB_TOKEN: "clh_test_token" },
        }).pipe(Effect.provide(FetchHttpClient.layer))
      );

      expect(result).toEqual({
        name: "peal",
        ownerHandle: "peal",
        status: "already-published",
        version,
      });
      expect(calls).toEqual([`GET /api/v1/packages/peal/versions/${version}`]);
    } finally {
      await server.stop(true);
    }
  });

  it("refuses live publish when CLAWHUB_TOKEN is missing", async () => {
    const server = Bun.serve({
      fetch: () => new Response("Not Found", { status: 404 }),
      port: 0,
    });

    try {
      const exit = await Effect.runPromiseExit(
        publishPluginToClawhub({
          apiBaseUrl: `http://127.0.0.1:${server.port}`,
          dryRun: false,
          env: {},
        }).pipe(Effect.provide(FetchHttpClient.layer))
      );

      expect(Exit.isFailure(exit)).toBe(true);
    } finally {
      await server.stop(true);
    }
  });
});
