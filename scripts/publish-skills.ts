// Publishes Peal's agent skill and MCP server listing (`packages/peal-skills`)
// using Effect 4 and the distilled SDKs (`@distilled.cloud/mcp-registry` and
// `@distilled.cloud/clawhub`).
//
//   bun scripts/publish-skills.ts check
//     checks manifest lockstep across all plugin manifests + server.json +
//     SKILL.md + CHANGELOG.md, then runs read-only dry-runs against both the
//     Official MCP Registry and ClawHub;
//   bun scripts/publish-skills.ts mcp-registry [--dry-run]
//     validates `packages/peal-skills/server.json` against the Official MCP
//     Registry, checks idempotency, exchanges GitHub Actions OIDC (or uses
//     `MCP_REGISTRY_TOKEN`), and publishes;
//   bun scripts/publish-skills.ts clawhub [--dry-run]
//     bundles `packages/peal-skills/skills/peal/`, checks idempotency via
//     `@distilled.cloud/clawhub`, and publishes with `CLAWHUB_TOKEN`;
//   bun scripts/publish-skills.ts all [--dry-run]
//     runs both MCP Registry and ClawHub publishers.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import * as Clawhub from "@distilled.cloud/clawhub";
import * as McpRegistry from "@distilled.cloud/mcp-registry";
import { Data, Effect, Layer, Redacted, Schema } from "effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { sectionOf } from "./release.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");

const PluginManifestSchema = Schema.Struct({
  extensions: Schema.optional(
    Schema.Struct({
      "com.openai": Schema.optional(
        Schema.Struct({
          interface: Schema.optional(
            Schema.Struct({
              displayName: Schema.optional(Schema.String),
            })
          ),
        })
      ),
    })
  ),
  name: Schema.String,
  version: Schema.String,
});

const ServerIconSchema = Schema.Struct({
  mimeType: Schema.optional(Schema.String),
  sizes: Schema.optional(Schema.Array(Schema.String)),
  src: Schema.String,
  theme: Schema.optional(Schema.String),
});

const ServerRemoteSchema = Schema.Struct({
  type: Schema.String,
  url: Schema.String,
});

const ServerRepositorySchema = Schema.Struct({
  id: Schema.optional(Schema.String),
  source: Schema.String,
  subfolder: Schema.optional(Schema.String),
  url: Schema.String,
});

const ServerJsonSchema = Schema.Struct({
  $schema: Schema.String,
  description: Schema.String,
  icons: Schema.optional(Schema.Array(ServerIconSchema)),
  name: Schema.String,
  remotes: Schema.optional(Schema.Array(ServerRemoteSchema)),
  repository: Schema.optional(ServerRepositorySchema),
  title: Schema.optional(Schema.String),
  version: Schema.String,
  websiteUrl: Schema.optional(Schema.String),
});

const GitHubOidcTokenResponseSchema = Schema.Struct({
  value: Schema.String,
});

const ClawhubPublishResponseSchema = Schema.Struct({
  attemptId: Schema.optional(Schema.String),
  ok: Schema.optional(Schema.Boolean),
  publicationStatus: Schema.optional(Schema.String),
  skillId: Schema.optional(Schema.String),
  versionId: Schema.optional(Schema.String),
});

const decodePluginManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(PluginManifestSchema)
);

const decodeServerJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(ServerJsonSchema)
);

const decodeOidcResponse = Schema.decodeUnknownSync(
  Schema.fromJsonString(GitHubOidcTokenResponseSchema)
);

const decodeClawhubPublishResponse = Schema.decodeUnknownSync(
  Schema.fromJsonString(ClawhubPublishResponseSchema)
);

export class PublishSkillsError extends Data.TaggedError("PublishSkillsError")<{
  readonly stage: string;
  readonly message: string;
  readonly cause?: unknown;
}> {}

export interface SkillBundleFile {
  readonly contentType: string;
  readonly bytes: Uint8Array<ArrayBuffer>;
  readonly relPath: string;
}

export interface SkillBundle {
  readonly changelog: string;
  readonly displayName: string;
  readonly files: readonly SkillBundleFile[];
  readonly slug: string;
  readonly version: string;
}

export type PublishTarget = "check" | "mcp-registry" | "clawhub" | "all";

export interface PublishArguments {
  readonly dryRun: boolean;
  readonly target: PublishTarget;
}

const usage =
  "Usage: bun scripts/publish-skills.ts <check|mcp-registry|clawhub|all> [--dry-run]";

export const parsePublishArguments = (
  argv: readonly string[]
): PublishArguments => {
  const [target, ...rest] = argv;

  if (
    target !== "check" &&
    target !== "mcp-registry" &&
    target !== "clawhub" &&
    target !== "all"
  ) {
    throw new Error(usage);
  }

  const unknown = rest.filter((arg) => arg !== "--dry-run");

  if (unknown.length > 0) {
    throw new Error(usage);
  }

  return {
    dryRun: target === "check" || rest.includes("--dry-run"),
    target,
  };
};

const contentTypeFor = (relPath: string): string => {
  const ext = path.extname(relPath).toLowerCase();

  if (ext === ".md") {
    return "text/markdown";
  }

  if (ext === ".yaml" || ext === ".yml") {
    return "application/yaml";
  }

  if (ext === ".json") {
    return "application/json";
  }

  if (ext === ".png") {
    return "image/png";
  }

  if (ext === ".svg") {
    return "image/svg+xml";
  }

  return "text/plain";
};

const collectFiles = async (
  baseDir: string,
  currentDir: string
): Promise<SkillBundleFile[]> => {
  const entries = await readdir(currentDir, { withFileTypes: true });

  const nested = await Promise.all(
    entries
      .filter((entry) => entry.name !== ".DS_Store")
      .map(async (entry): Promise<readonly SkillBundleFile[]> => {
        const fullPath = path.join(currentDir, entry.name);

        if (entry.isDirectory()) {
          return await collectFiles(baseDir, fullPath);
        }

        if (!entry.isFile()) {
          return [];
        }

        const relPath = path
          .relative(baseDir, fullPath)
          .split(path.sep)
          .join("/");

        const buffer = await readFile(fullPath);
        const copy = new Uint8Array(new ArrayBuffer(buffer.byteLength));
        copy.set(buffer);

        return [
          {
            bytes: copy,
            contentType: contentTypeFor(relPath),
            relPath,
          },
        ];
      })
  );

  return nested
    .flat()
    .toSorted((left, right) => left.relPath.localeCompare(right.relPath));
};

const toServerIcon = (icon: typeof ServerIconSchema.Type): McpRegistry.Icon => {
  const mapped: McpRegistry.Icon = { src: icon.src };

  if (icon.mimeType !== undefined) {
    mapped.mimeType = icon.mimeType;
  }

  if (icon.sizes !== undefined) {
    mapped.sizes = [...icon.sizes];
  }

  if (icon.theme !== undefined) {
    mapped.theme = icon.theme;
  }

  return mapped;
};

export const loadServerManifest = (
  root: string = repoRoot
): Effect.Effect<McpRegistry.PublishServerRequest, PublishSkillsError> =>
  Effect.tryPromise({
    catch: (cause) =>
      new PublishSkillsError({
        cause,
        message: `Failed to read packages/peal-skills/server.json: ${String(cause)}`,
        stage: "load-server-manifest",
      }),
    try: async () => {
      const raw = await readFile(
        path.join(root, "packages", "peal-skills", "server.json"),
        "utf-8"
      );

      const parsed = decodeServerJson(raw);

      return {
        _schema: parsed.$schema,
        description: parsed.description,
        icons: parsed.icons?.map(toServerIcon),
        name: parsed.name,
        remotes: parsed.remotes?.map((remote) => ({
          type: remote.type,
          url: remote.url,
        })),
        repository: parsed.repository,
        title: parsed.title,
        version: parsed.version,
        websiteUrl: parsed.websiteUrl,
      };
    },
  });

export const loadSkillBundle = (
  root: string = repoRoot
): Effect.Effect<SkillBundle, PublishSkillsError> =>
  Effect.tryPromise({
    catch: (cause) =>
      new PublishSkillsError({
        cause,
        message: `Failed to bundle packages/peal-skills: ${String(cause)}`,
        stage: "load-skill-bundle",
      }),
    try: async () => {
      const skillsPkgDir = path.join(root, "packages", "peal-skills");

      const manifest = decodePluginManifest(
        await readFile(path.join(skillsPkgDir, "plugin.json"), "utf-8")
      );

      const changelogRaw = await readFile(
        path.join(skillsPkgDir, "CHANGELOG.md"),
        "utf-8"
      );

      const changelog = sectionOf(changelogRaw, manifest.version);

      if (changelog === undefined) {
        throw new Error(
          `packages/peal-skills/CHANGELOG.md has no entry for ${manifest.version}`
        );
      }

      const files = await collectFiles(
        path.join(skillsPkgDir, "skills", "peal"),
        path.join(skillsPkgDir, "skills", "peal")
      );

      if (!files.some((file) => file.relPath === "SKILL.md")) {
        throw new Error("packages/peal-skills/skills/peal/SKILL.md is missing");
      }

      // ClawHub distributes every published skill under MIT-0 and forbids
      // conflicting license terms in SKILL.md or bundled LICENSE files. Keep
      // the repository copy under Apache-2.0 and adapt only the ClawHub upload
      // bundle (with explicit owner approval of ClawHub's MIT-0 terms).
      const clawhubFiles = files
        .filter((file) => file.relPath !== "LICENSE")
        .map((file): SkillBundleFile => {
          if (file.relPath !== "SKILL.md") {
            return file;
          }

          const updated = new TextDecoder()
            .decode(file.bytes)
            .replace(/^license:\s*Apache-2\.0$/mu, "license: MIT-0");

          const encoded = new TextEncoder().encode(updated);
          const copy = new Uint8Array(new ArrayBuffer(encoded.byteLength));
          copy.set(encoded);

          return {
            bytes: copy,
            contentType: file.contentType,
            relPath: file.relPath,
          };
        });

      return {
        changelog,
        displayName:
          manifest.extensions?.["com.openai"]?.interface?.displayName ?? "Peal",
        files: clawhubFiles,
        slug: manifest.name,
        version: manifest.version,
      };
    },
  });

export const assertManifestVersionsMatch = (
  root: string = repoRoot
): Effect.Effect<string, PublishSkillsError> =>
  Effect.tryPromise({
    catch: (cause) =>
      new PublishSkillsError({
        cause,
        message: `Manifest lockstep check failed: ${String(cause)}`,
        stage: "manifest-lockstep",
      }),
    try: async () => {
      const skillsDir = path.join(root, "packages", "peal-skills");

      const canonical = decodePluginManifest(
        await readFile(path.join(skillsDir, "plugin.json"), "utf-8")
      ).version;

      const jsonMirrors = [
        ".claude-plugin/plugin.json",
        ".cursor-plugin/plugin.json",
        ".codex-plugin/plugin.json",
        "server.json",
      ];

      const mirrorChecks = await Promise.all(
        jsonMirrors.map(async (relative) => {
          const text = await readFile(path.join(skillsDir, relative), "utf-8");

          return { parsed: decodePluginManifest(text), relative };
        })
      );

      for (const { parsed, relative } of mirrorChecks) {
        if (parsed.version !== canonical) {
          throw new Error(
            `${relative} has version ${parsed.version}, expected ${canonical}`
          );
        }
      }

      const skillDoc = await readFile(
        path.join(skillsDir, "skills", "peal", "SKILL.md"),
        "utf-8"
      );

      if (!skillDoc.includes(`version: "${canonical}"`)) {
        throw new Error(
          `skills/peal/SKILL.md does not declare version: "${canonical}"`
        );
      }

      const changelog = await readFile(
        path.join(skillsDir, "CHANGELOG.md"),
        "utf-8"
      );

      if (sectionOf(changelog, canonical) === undefined) {
        throw new Error(`CHANGELOG.md has no section for ${canonical}`);
      }

      return canonical;
    },
  });

const toRedacted = (value: string | Redacted.Redacted): Redacted.Redacted =>
  Redacted.isRedacted(value) ? value : Redacted.make(value);

export interface McpRegistryPublishOptions {
  readonly apiBaseUrl?: string;
  readonly dryRun: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly root?: string;
}

export type McpRegistryPublishResult =
  | {
      readonly serverName: string;
      readonly status: "already-published";
      readonly version: string;
    }
  | {
      readonly serverName: string;
      readonly status: "dry-run";
      readonly valid: true;
      readonly version: string;
    }
  | {
      readonly serverName: string;
      readonly status: "published";
      readonly version: string;
    };

const fetchGitHubOidcToken = (
  requestUrl: string,
  requestToken: string,
  audience: string
): Effect.Effect<
  Redacted.Redacted,
  PublishSkillsError,
  HttpClient.HttpClient
> =>
  Effect.gen(function* fetchOidc() {
    const separator = requestUrl.includes("?") ? "&" : "?";
    const url = `${requestUrl}${separator}audience=${encodeURIComponent(audience)}`;

    const response = yield* HttpClientRequest.get(url).pipe(
      HttpClientRequest.setHeader("Authorization", `Bearer ${requestToken}`),
      HttpClientRequest.setHeader("Accept", "application/json"),
      HttpClient.execute,
      Effect.mapError(
        (cause) =>
          new PublishSkillsError({
            cause,
            message: "Failed to request GitHub Actions OIDC token",
            stage: "mcp-registry-oidc",
          })
      )
    );

    const body = yield* response.text.pipe(
      Effect.mapError(
        (cause) =>
          new PublishSkillsError({
            cause,
            message: "Failed to read GitHub Actions OIDC token response",
            stage: "mcp-registry-oidc",
          })
      )
    );

    if (response.status < 200 || response.status >= 300) {
      return yield* new PublishSkillsError({
        message: `GitHub Actions OIDC token request returned HTTP ${response.status}: ${body}`,
        stage: "mcp-registry-oidc",
      });
    }

    const parsed = yield* Effect.try({
      catch: (cause) =>
        new PublishSkillsError({
          cause,
          message: "Failed to decode GitHub Actions OIDC token payload",
          stage: "mcp-registry-oidc",
        }),
      try: () => decodeOidcResponse(body),
    });

    return Redacted.make(parsed.value);
  });

export const publishToMcpRegistry = (
  options: McpRegistryPublishOptions
): Effect.Effect<
  McpRegistryPublishResult,
  PublishSkillsError,
  HttpClient.HttpClient
> =>
  Effect.gen(function* runMcpRegistryPublish() {
    const env = options.env ?? process.env;

    const apiBaseUrl = (
      options.apiBaseUrl ??
      env["MCP_REGISTRY_API_BASE_URL"] ??
      McpRegistry.DEFAULT_API_BASE_URL
    ).replace(/\/+$/u, "");

    const manifest = yield* loadServerManifest(options.root);
    const anonLayer = McpRegistry.anonymous({ apiBaseUrl });

    const validation = yield* McpRegistry.validateServer(manifest).pipe(
      Effect.provide(anonLayer),
      Effect.mapError(
        (cause) =>
          new PublishSkillsError({
            cause,
            message: `MCP Registry validateServer failed: ${String(cause)}`,
            stage: "mcp-registry-validate",
          })
      )
    );

    if (!validation.valid || (validation.issues?.length ?? 0) > 0) {
      return yield* new PublishSkillsError({
        message: `MCP Registry rejected server.json: ${JSON.stringify(validation.issues ?? [])}`,
        stage: "mcp-registry-validate",
      });
    }

    const existing = yield* McpRegistry.getServerVersion({
      serverName: manifest.name,
      version: manifest.version,
    }).pipe(
      Effect.provide(anonLayer),
      Effect.map(() => true),
      Effect.catchTag("NotFound", () => Effect.succeed(false)),
      Effect.mapError(
        (cause) =>
          new PublishSkillsError({
            cause,
            message: `Failed to check existing MCP Registry version: ${String(cause)}`,
            stage: "mcp-registry-check",
          })
      )
    );

    if (existing) {
      return {
        serverName: manifest.name,
        status: "already-published" as const,
        version: manifest.version,
      };
    }

    if (options.dryRun) {
      return {
        serverName: manifest.name,
        status: "dry-run" as const,
        valid: true as const,
        version: manifest.version,
      };
    }

    const explicitToken = env["MCP_REGISTRY_TOKEN"]?.trim();
    const oidcUrl = env["ACTIONS_ID_TOKEN_REQUEST_URL"]?.trim();
    const oidcRequestToken = env["ACTIONS_ID_TOKEN_REQUEST_TOKEN"]?.trim();

    let registryToken: Redacted.Redacted;

    if (explicitToken !== undefined && explicitToken !== "") {
      registryToken = Redacted.make(explicitToken);
    } else if (
      oidcUrl !== undefined &&
      oidcUrl !== "" &&
      oidcRequestToken !== undefined &&
      oidcRequestToken !== ""
    ) {
      const oidcJwt = yield* fetchGitHubOidcToken(
        oidcUrl,
        oidcRequestToken,
        apiBaseUrl
      );

      const exchanged = yield* McpRegistry.exchangeGithubOidcToken({
        oidc_token: oidcJwt,
      }).pipe(
        Effect.provide(anonLayer),
        Effect.mapError(
          (cause) =>
            new PublishSkillsError({
              cause,
              message: `MCP Registry GitHub OIDC token exchange failed: ${String(cause)}`,
              stage: "mcp-registry-oidc-exchange",
            })
        )
      );

      registryToken = toRedacted(exchanged.registry_token);
    } else {
      return yield* new PublishSkillsError({
        message:
          "No MCP Registry credentials found: set MCP_REGISTRY_TOKEN or run in GitHub Actions with `id-token: write`.",
        stage: "mcp-registry-auth",
      });
    }

    const authLayer = McpRegistry.fromToken(registryToken, { apiBaseUrl });

    yield* McpRegistry.publishServer(manifest).pipe(
      Effect.provide(authLayer),
      Effect.mapError(
        (cause) =>
          new PublishSkillsError({
            cause,
            message: `MCP Registry publishServer failed: ${String(cause)}`,
            stage: "mcp-registry-publish",
          })
      )
    );

    return {
      serverName: manifest.name,
      status: "published" as const,
      version: manifest.version,
    };
  });

export interface ClawhubPublishOptions {
  readonly apiBaseUrl?: string;
  readonly dryRun: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly root?: string;
}

export type ClawhubPublishResult =
  | {
      readonly ownerHandle?: string;
      readonly slug: string;
      readonly status: "already-published";
      readonly version: string;
    }
  | {
      readonly fileCount: number;
      readonly files: readonly string[];
      readonly slug: string;
      readonly status: "dry-run";
      readonly version: string;
    }
  | {
      readonly ownerHandle: string;
      readonly publicationStatus?: string | undefined;
      readonly slug: string;
      readonly status: "published";
      readonly version: string;
      readonly versionId?: string | undefined;
    };

export const publishToClawhub = (
  options: ClawhubPublishOptions
): Effect.Effect<
  ClawhubPublishResult,
  PublishSkillsError,
  HttpClient.HttpClient
> =>
  Effect.gen(function* runClawhubPublish() {
    const env = options.env ?? process.env;

    const apiBaseUrl = (
      options.apiBaseUrl ??
      env["CLAWHUB_API_BASE_URL"] ??
      Clawhub.DEFAULT_API_BASE_URL
    ).replace(/\/+$/u, "");

    const bundle = yield* loadSkillBundle(options.root);
    const tokenRaw = env["CLAWHUB_TOKEN"]?.trim();

    const explicitOwner = env["CLAWHUB_OWNER_HANDLE"]
      ?.trim()
      .replace(/^@+/u, "");

    const credentialsLayer =
      tokenRaw !== undefined && tokenRaw !== ""
        ? Clawhub.credentials({ apiBaseUrl, token: Redacted.make(tokenRaw) })
        : Clawhub.anonymous({ apiBaseUrl });

    if (options.dryRun) {
      yield* Clawhub.listSkills({ limit: 1 }).pipe(
        Effect.provide(credentialsLayer),
        Effect.mapError(
          (cause) =>
            new PublishSkillsError({
              cause,
              message: `ClawHub reachability check failed: ${String(cause)}`,
              stage: "clawhub-dry-run",
            })
        )
      );

      return {
        fileCount: bundle.files.length,
        files: bundle.files.map((file) => file.relPath),
        slug: bundle.slug,
        status: "dry-run" as const,
        version: bundle.version,
      };
    }

    if (tokenRaw === undefined || tokenRaw === "") {
      return yield* new PublishSkillsError({
        message: "CLAWHUB_TOKEN is required to publish to ClawHub.",
        stage: "clawhub-auth",
      });
    }

    const ownerHandle =
      explicitOwner !== undefined && explicitOwner !== ""
        ? explicitOwner
        : yield* Clawhub.whoami({}).pipe(
            Effect.provide(credentialsLayer),
            Effect.mapError(
              (cause) =>
                new PublishSkillsError({
                  cause,
                  message: `ClawHub whoami failed: ${String(cause)}`,
                  stage: "clawhub-whoami",
                })
            ),
            Effect.flatMap((response) => {
              const handle = response.user?.handle?.trim().replace(/^@+/u, "");

              return handle !== undefined && handle !== ""
                ? Effect.succeed(handle)
                : Effect.fail(
                    new PublishSkillsError({
                      message:
                        "ClawHub whoami returned no handle; set CLAWHUB_OWNER_HANDLE explicitly.",
                      stage: "clawhub-whoami",
                    })
                  );
            })
          );

    const existing = yield* Clawhub.getSkillVersion({
      ownerHandle,
      slug: bundle.slug,
      version: bundle.version,
    }).pipe(
      Effect.provide(credentialsLayer),
      Effect.map(() => true),
      Effect.catchTag("NotFound", () => Effect.succeed(false)),
      Effect.mapError(
        (cause) =>
          new PublishSkillsError({
            cause,
            message: `Failed to check existing ClawHub version: ${String(cause)}`,
            stage: "clawhub-check",
          })
      )
    );

    if (existing) {
      return {
        ownerHandle,
        slug: bundle.slug,
        status: "already-published" as const,
        version: bundle.version,
      };
    }

    // ClawHub's OpenAPI models both `multipart/form-data` and `application/json`
    // for `POST /api/v1/skills`, and the distilled SDK currently generates only
    // the JSON branch (which requires server-issued upload tickets). We reuse
    // `Clawhub.Credentials` with Effect's `HttpClient` to send the official
    // multipart payload directly.
    const creds = yield* Effect.flatten(Clawhub.Credentials).pipe(
      Effect.provide(credentialsLayer),
      Effect.mapError(
        (cause) =>
          new PublishSkillsError({
            cause,
            message: `Failed to resolve ClawHub credentials: ${String(cause)}`,
            stage: "clawhub-credentials",
          })
      )
    );

    const form = new FormData();
    form.set(
      "payload",
      JSON.stringify({
        acceptLicenseTerms: true,
        changelog: bundle.changelog,
        displayName: bundle.displayName,
        ownerHandle,
        slug: bundle.slug,
        tags: ["latest"],
        version: bundle.version,
      })
    );

    for (const file of bundle.files) {
      form.append(
        "files",
        new File([file.bytes], file.relPath, { type: file.contentType }),
        file.relPath
      );
    }

    const { token } = creds;

    if (token === undefined) {
      return yield* new PublishSkillsError({
        message: "ClawHub credentials resolved without a token.",
        stage: "clawhub-credentials",
      });
    }

    const response = yield* HttpClientRequest.post(
      `${creds.apiBaseUrl}/api/v1/skills`
    ).pipe(
      HttpClientRequest.setHeader(
        "Authorization",
        `Bearer ${Redacted.value(token)}`
      ),
      HttpClientRequest.setBody(HttpBody.formData(form)),
      HttpClient.execute,
      Effect.mapError(
        (cause) =>
          new PublishSkillsError({
            cause,
            message: `ClawHub multipart publish request failed: ${String(cause)}`,
            stage: "clawhub-publish",
          })
      )
    );

    const responseText = yield* response.text.pipe(
      Effect.mapError(
        (cause) =>
          new PublishSkillsError({
            cause,
            message: "Failed to read ClawHub publish response",
            stage: "clawhub-publish",
          })
      )
    );

    if (response.status < 200 || response.status >= 300) {
      return yield* new PublishSkillsError({
        message: `ClawHub publish returned HTTP ${response.status}: ${responseText}`,
        stage: "clawhub-publish",
      });
    }

    const published = yield* Effect.try({
      catch: (cause) =>
        new PublishSkillsError({
          cause,
          message: `Failed to decode ClawHub publish response: ${responseText}`,
          stage: "clawhub-publish",
        }),
      try: () => decodeClawhubPublishResponse(responseText),
    });

    return {
      ownerHandle,
      publicationStatus: published.publicationStatus,
      slug: bundle.slug,
      status: "published" as const,
      version: bundle.version,
      versionId: published.versionId,
    };
  });

const runCli = (
  args: PublishArguments
): Effect.Effect<void, PublishSkillsError, HttpClient.HttpClient> =>
  Effect.gen(function* executePublishCli() {
    const version = yield* assertManifestVersionsMatch();

    if (args.target === "mcp-registry") {
      const result = yield* publishToMcpRegistry({ dryRun: args.dryRun });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);

      return;
    }

    if (args.target === "clawhub") {
      const result = yield* publishToClawhub({ dryRun: args.dryRun });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);

      return;
    }

    const mcpRegistry = yield* publishToMcpRegistry({ dryRun: args.dryRun });
    const clawhub = yield* publishToClawhub({ dryRun: args.dryRun });

    process.stdout.write(
      `${JSON.stringify({ clawhub, mcpRegistry, version }, null, 2)}\n`
    );
  });

if (import.meta.main) {
  const args = parsePublishArguments(process.argv.slice(2));

  await Effect.runPromise(
    runCli(args).pipe(Effect.provide(Layer.mergeAll(FetchHttpClient.layer)))
  );
}
