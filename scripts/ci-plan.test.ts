import { describe, expect, it } from "bun:test";
import path from "node:path";

import {
  affectedProjects,
  contractDocument,
  everything,
  fileAt,
  fullSelection,
  globalRerunInputs,
  loadWorkspaceGraph,
  n8nUnreleased,
  outsideProjects,
  plan,
  sdkRecord,
  sdkStale,
  selectionFor,
} from "./ci-plan.ts";

// Every project's root, as Nx finds them: held equal to the folders that
// hold a project.json by the first test, so a new project joins here.
const roots = [
  "packages/peal-ai",
  "packages/peal-blog",
  "packages/peal-cli",
  "packages/peal-contract",
  "packages/peal-docs",
  "packages/peal-domain/access",
  "packages/peal-domain/ads",
  "packages/peal-domain/agent",
  "packages/peal-domain/analytics",
  "packages/peal-domain/assistant",
  "packages/peal-domain/audit-logs",
  "packages/peal-domain/automations",
  "packages/peal-domain/billing",
  "packages/peal-domain/blogs",
  "packages/peal-domain/inbox",
  "packages/peal-domain/legal",
  "packages/peal-domain/media",
  "packages/peal-domain/notifications",
  "packages/peal-domain/publishing",
  "packages/peal-domain/shared",
  "packages/peal-domain/short-links",
  "packages/peal-domain/social-accounts",
  "packages/peal-domain/webhooks",
  "packages/peal-e2e",
  "packages/peal-emails",
  "packages/peal-load",
  "packages/peal-mcp",
  "packages/peal-n8n",
  "packages/peal-sdk",
  "packages/peal-server",
  "packages/peal-site",
  "packages/peal-skills",
  "packages/peal-stacks/global/account",
  "packages/peal-stacks/global/github",
  "packages/peal-stacks/global/uptime",
  "packages/peal-stacks/global/workspace",
  "packages/peal-stacks/lib/providers",
  "packages/peal-stacks/lib/topology",
  "packages/peal-stacks/stages/app",
  "packages/peal-stacks/stages/environment",
  "packages/peal-stacks/stages/servers",
  "packages/peal-stacks/stages/sites",
  "packages/peal-stacks/stages/telemetry",
  "packages/peal-stacks/tooling/app-images",
  "packages/peal-stacks/tooling/cli-image",
  "packages/peal-stacks/tooling/dev",
  "packages/peal-ui",
  "packages/peal-web",
];

/** The folders of the workspace that hold a project.json. */
const projectFolders = async (): Promise<readonly string[]> => {
  const found: string[] = [];

  for await (const file of new Bun.Glob("packages/**/project.json").scan({
    cwd: path.join(import.meta.dir, ".."),
  })) {
    if (!file.includes("/node_modules/")) {
      found.push(path.dirname(file));
    }
  }

  return found.toSorted();
};

const none = {
  blog: false,
  e2e: false,
  n8n: false,
};

describe("the CI plan", () => {
  it("is tested with every project of the workspace", async () => {
    expect(await projectFolders()).toEqual(roots);
  });

  it("computes transitive affected projects from package.json and project.json without Nx", async () => {
    const graph = await loadWorkspaceGraph();
    expect(graph.size).toBe(roots.length);

    expect(
      affectedProjects(graph, ["packages/peal-ui/src/lib/site/navigation.ts"])
    ).toContain("peal-blog");

    const fromServer = affectedProjects(graph, [
      "packages/peal-server/src/Dev.ts",
    ]);

    expect(fromServer).toContain("peal-server");
    expect(fromServer).toContain("peal-e2e");

    const fromContract = affectedProjects(graph, [
      "packages/peal-contract/src/PostsGroup.ts",
    ]);

    expect(fromContract).toContain("peal-contract");
    expect(fromContract).toContain("peal-sdk");
    expect(fromContract).toContain("peal-n8n");
  });

  it("runs the end-to-end run for a change that reaches the pages it serves", () => {
    expect(everything.e2e).toBe(true);

    // The run serves the web app's and the site's builds and the server's
    // local entry: peal-e2e names each as an implicit dependency.
    for (const [project, file, expected] of [
      ["peal-site", "packages/peal-site/src/pages/index.astro", { e2e: true }],
      [
        "peal-web",
        "packages/peal-web/src/app/[locale]/login/page.tsx",
        { e2e: true },
      ],
      [
        "peal-server",
        "packages/peal-server/src/Dev.ts",
        { e2e: true, n8n: true },
      ],
    ] as const) {
      expect(
        plan({ affected: [project, "peal-e2e"], files: [file], roots })
      ).toEqual({ ...none, ...expected });
    }
  });

  it("runs the end-to-end run alone for a change to its journeys", () => {
    expect(
      plan({
        affected: ["peal-e2e"],
        files: ["packages/peal-e2e/tests/first-post.e2e.ts"],
        roots,
      })
    ).toEqual({ ...none, e2e: true });
  });

  it("runs none of the longer jobs for a change to the domain models and the packages over them", () => {
    // Their tests run in the test job, with a Postgres of their own.
    expect(
      plan({
        affected: [
          "peal-domain-short-links",
          "peal-contract",
          "peal-mcp",
          "peal-cli",
        ],
        files: [
          "packages/peal-domain/README.md",
          "packages/peal-domain/short-links/src/ShortLinks.model.ts",
          "packages/peal-contract/src/ShortLinksGroup.ts",
        ],
        roots,
      })
    ).toEqual(none);
  });

  it("runs none of the longer jobs for a change to the SDK, the AI processes, the web app's peers or the Alchemy stacks", () => {
    // Their tests run in the test job.
    expect(
      plan({
        affected: [
          "peal-domain-inbox",
          "peal-sdk",
          "peal-ai",
          "peal-stacks-app",
          "peal-stacks-uptime",
        ],
        files: [
          "packages/peal-domain/inbox/src/Inbox.model.ts",
          "packages/peal-sdk/src/index.ts",
          "packages/peal-ai/src/Harness.ts",
          "packages/peal-stacks/stages/app/src/App.ts",
          "packages/peal-stacks/global/uptime/src/Gatus.ts",
        ],
        roots,
      })
    ).toEqual(none);
  });

  it("runs no long job for a change to the emails' words", () => {
    expect(
      plan({
        affected: ["peal-emails"],
        files: ["packages/peal-emails/src/catalog/english.ts"],
        roots,
      })
    ).toEqual(none);
  });

  it("runs no long job for a docs change", () => {
    expect(
      plan({
        affected: ["peal-docs"],
        files: ["packages/peal-docs/docs/index.mdx"],
        roots,
      })
    ).toEqual(none);
  });

  it("runs the blog's smoke test when the development stack changes", () => {
    expect(
      plan({
        affected: ["peal-stacks-dev"],
        files: ["packages/peal-stacks/tooling/dev/src/Services.ts"],
        roots,
      })
    ).toEqual({ ...none, blog: true });
  });

  it("runs the blog's smoke test alone for a blog change", () => {
    expect(
      plan({
        affected: ["peal-blog"],
        files: ["packages/peal-blog/src/posts.ts"],
        roots,
      })
    ).toEqual({ ...none, blog: true });
  });

  it("runs the blog's smoke test for a peal-ui change, which Nx finds affects the blog", () => {
    expect(
      plan({
        affected: ["peal-ui", "peal-site", "peal-web", "peal-blog"],
        files: ["packages/peal-ui/src/lib/site/navigation.ts"],
        roots,
      }).blog
    ).toBe(true);
  });

  it("does not run the blog's smoke test for a site change", () => {
    expect(
      plan({
        affected: ["peal-site"],
        files: ["packages/peal-site/src/pages/index.astro"],
        roots,
      }).blog
    ).toBe(false);
  });

  it("runs every job for a change outside every project", () => {
    const change = { affected: [], files: [".github/workflows/ci.yml"], roots };
    expect(outsideProjects(change)).toEqual([".github/workflows/ci.yml"]);
    expect(plan(change)).toEqual(everything);
  });

  it("runs no long job for prose outside every project", () => {
    expect(
      plan({
        affected: [],
        files: [
          "AGENTS.md",
          ".github/CONTRIBUTING.md",
          "packages/peal-stacks/README.md",
        ],
        roots,
      })
    ).toEqual(none);
  });

  it("runs no long job for vendored reference subtrees under .repos/", () => {
    expect(
      plan({
        affected: [],
        files: [
          ".repos/vendor/effect/packages/effect/src/Effect.ts",
          ".repos/vendor/alchemy/packages/alchemy/src/index.ts",
          ".repos/vendor/distilled/packages/core/src/index.ts",
        ],
        roots,
      })
    ).toEqual(none);
  });

  it("fails a change that moves the public API's document without generating the SDK again", () => {
    expect(sdkStale({ files: [contractDocument] })).toBe(true);
    expect(
      sdkStale({
        files: [
          contractDocument,
          sdkRecord,
          "packages/peal-sdk/src/generated/sdk.gen.ts",
        ],
      })
    ).toBe(false);
    expect(
      sdkStale({ files: ["packages/peal-contract/src/PostsGroup.ts"] })
    ).toBe(false);
  });

  it("does not take a project for another whose name it starts", () => {
    expect(
      outsideProjects({
        affected: [],
        files: ["packages/peal-site-extra/file.ts"],
        roots,
      })
    ).toEqual(["packages/peal-site-extra/file.ts"]);
  });

  it("runs the n8n node's run in n8n whenever peal-n8n or peal-server is affected", () => {
    // peal-n8n names the contract as an implicit dependency, and the rule
    // also runs the job when peal-server changes.
    expect(
      plan({
        affected: ["peal-n8n"],
        files: ["packages/peal-n8n/nodes/Peal/hooks.ts"],
        roots,
      })
    ).toEqual({ ...none, n8n: true });
    expect(
      plan({
        affected: ["peal-contract", "peal-n8n", "peal-sdk"],
        files: ["packages/peal-contract/src/PostsGroup.ts"],
        roots,
      }).n8n
    ).toBe(true);
    expect(
      plan({
        affected: ["peal-n8n"],
        files: ["packages/peal-n8n/e2e/n8n.mts"],
        roots,
      })
    ).toEqual({ ...none, n8n: true });
    expect(
      plan({
        affected: ["peal-server"],
        files: ["packages/peal-server/src/TestRoutes.ts"],
        roots,
      })
    ).toEqual({ ...none, n8n: true });
    expect(
      plan({
        affected: ["peal-docs"],
        files: ["packages/peal-docs/docs/developers/n8n.mdx"],
        roots,
      }).n8n
    ).toBe(false);
  });

  it("narrows PR selection to reachable jobs while rerunning everything on global inputs", () => {
    expect(globalRerunInputs).toContain("bun.lock");
    expect(globalRerunInputs).toContain("oxlint.config.ts");

    const globalChange = selectionFor({
      affected: [],
      files: ["bun.lock"],
      roots,
    });

    expect(globalChange).toEqual(fullSelection);

    const emailsOnly = selectionFor({
      affected: ["peal-emails"],
      files: ["packages/peal-emails/src/welcome.tsx"],
      roots,
    });

    expect(emailsOnly.full).toBe(false);
    expect(emailsOnly.test_unit).toBe(true);
    expect(emailsOnly.lint_ultracite).toBe(true);
    expect(emailsOnly.typecheck_packages).toBe(true);
    expect(emailsOnly.test_server).toBe(false);
    expect(emailsOnly.test_docs).toBe(false);
    expect(emailsOnly.test_prove).toBe(false);
    expect(emailsOnly.build_apps).toBe(false);
    expect(emailsOnly.build_docs).toBe(false);
    expect(emailsOnly.e2e).toBe(false);
    expect(emailsOnly.installers).toBe(false);

    // Cross-package reads: design-tokens.ts reaches peal-emails & peal-ui tests.
    const designChange = selectionFor({
      affected: [],
      files: ["packages/peal-ui/src/lib/design-tokens.ts"],
      roots,
    });

    expect(designChange.affected).toContain("peal-emails");
    expect(designChange.affected).toContain("peal-ui");
    expect(designChange.lint_effect).toBe(true);
    expect(designChange.test_unit).toBe(true);
    expect(designChange.e2e).toBe(false);

    // Cross-package disk reads: peal-stacks/app reaches peal-server tests.
    const appStackChange = selectionFor({
      affected: ["peal-stacks-app"],
      files: ["packages/peal-stacks/stages/app/src/index.ts"],
      roots,
    });

    expect(appStackChange.affected).toContain("peal-server");
    expect(appStackChange.test_server).toBe(true);

    // Cross-package disk reads audited across packages/**/test/:
    const crossReads: readonly (readonly [string, string])[] = [
      ["packages/peal-stacks/global/uptime/src/Uptime.ts", "peal-server"],
      [
        "packages/peal-stacks/tooling/compose/docker-compose.yml",
        "peal-stacks-app-images",
      ],
      [
        "packages/peal-stacks/stages/app/docker/web.Dockerfile",
        "peal-stacks-app",
      ],
      ["packages/peal-web/public/robots.txt", "peal-site"],
      ["README.md", "peal-site"],
      ["packages/peal-sdk/README.md", "peal-site"],
      ["packages/peal-n8n/README.md", "peal-site"],
      ["packages/peal-server/src/ProductAnalytics/ProductEvent.ts", "peal-ui"],
      ["packages/peal-server/src/ProductAnalytics/ProductEvent.ts", "peal-web"],
      ["packages/peal-site/src/content/legal/en/privacy.md", "peal-ui"],
      ["DESIGN.md", "peal-ui"],
      ["INTERACTIONS.md", "peal-ui"],
      ["packages/peal-web/src/styles/app.css", "peal-ui"],
      ["packages/peal-site/src/styles/global.css", "peal-ui"],
      ["packages/peal-blog/src/styles/global.css", "peal-ui"],
      ["packages/peal-docs/src/styles/custom.css", "peal-ui"],
    ];

    for (const [file, expectedProject] of crossReads) {
      const selected = selectionFor({ affected: [], files: [file], roots });
      expect(selected.affected, `${file} -> ${expectedProject}`).toContain(
        expectedProject
      );
    }
  });
});

/** The n8n node's package.json at `version`, with `extra` fields over it. */
const manifest = (
  version: string,
  extra: Readonly<
    Record<string, Readonly<Record<string, string>> | string>
  > = {}
): string =>
  JSON.stringify({
    description: "Peal's nodes",
    devDependencies: { typescript: "6.0.3" },
    name: "@peal-social/n8n-nodes-peal",
    version,
    ...extra,
  });

describe("the n8n node's release", () => {
  const changelog = "# Changelog\n\n## 0.4.0\n\n- New.\n\n## 0.3.0\n\n- Old.\n";
  const base = { changelog, manifest: manifest("0.3.0") };
  const node = "packages/peal-n8n/nodes/Peal/hooks.ts";

  it("lets a change to the node through with a newer version and its changelog entry", () => {
    expect(
      n8nUnreleased({ files: [node, "packages/peal-n8n/package.json"] }, base, {
        changelog,
        manifest: manifest("0.4.0"),
      })
    ).toBeUndefined();
  });

  it("fails a change to the node, its icons, its README or its licence without a new version", () => {
    for (const file of [
      node,
      "packages/peal-n8n/credentials/PealApi.credentials.ts",
      "packages/peal-n8n/icons/peal.svg",
      "packages/peal-n8n/README.md",
      "packages/peal-n8n/LICENSE.md",
    ]) {
      expect(n8nUnreleased({ files: [file] }, base, base)).toContain(
        "its version is still 0.3.0"
      );
    }
  });

  it("fails a new version without its changelog entry", () => {
    expect(
      n8nUnreleased({ files: [node] }, base, {
        changelog,
        manifest: manifest("0.5.0"),
      })
    ).toContain("has no entry for it");
  });

  it("fails an older version, and a change to a field npm's users get", () => {
    expect(
      n8nUnreleased({ files: [node] }, base, {
        changelog,
        manifest: manifest("0.2.9"),
      })
    ).toContain("a new version must be newer");
    expect(
      n8nUnreleased({ files: ["packages/peal-n8n/package.json"] }, base, {
        changelog,
        manifest: manifest("0.3.0", {
          peerDependencies: { "n8n-workflow": "*" },
        }),
      })
    ).toContain("its version is still 0.3.0");
  });

  it("needs no version for its tools, its tests, its lockfile or its changelog alone", () => {
    expect(
      n8nUnreleased(
        {
          files: [
            "bun.lock",
            "packages/peal-n8n/package.json",
            "packages/peal-n8n/e2e/n8n.mts",
            "packages/peal-n8n/test/nodes.test.ts",
            "packages/peal-n8n/CHANGELOG.md",
            "packages/peal-n8n/AGENTS.md",
            "packages/peal-n8n/project.json",
          ],
        },
        base,
        {
          changelog: `${changelog}\n`,
          manifest: manifest("0.3.0", {
            devDependencies: { typescript: "6.0.4" },
          }),
        }
      )
    ).toBeUndefined();
  });

  it("fails a version bump without its changelog entry, even when npm's files did not change", () => {
    expect(
      n8nUnreleased({ files: ["packages/peal-n8n/package.json"] }, base, {
        changelog,
        manifest: manifest("0.5.0"),
      })
    ).toContain("has no entry for it");
    expect(
      n8nUnreleased({ files: ["packages/peal-n8n/package.json"] }, base, {
        changelog,
        manifest: manifest("0.2.0"),
      })
    ).toContain("a new version must be newer");
  });

  it("needs nothing of the change that adds the package", () => {
    expect(n8nUnreleased({ files: [node] }, undefined, base)).toBeUndefined();
  });
});

describe("fileAt", () => {
  it("reads a file at a commit, and nothing for a path the commit lacks", async () => {
    expect(await fileAt("HEAD", "packages/peal-n8n/package.json")).toContain(
      "@peal-social/n8n-nodes-peal"
    );
    expect(
      await fileAt("HEAD", "packages/peal-n8n/no-such-file.json")
    ).toBeUndefined();
  });

  it("fails when git cannot read the commit, rather than read it as empty", async () => {
    let failure = "";

    try {
      await fileAt("0000000000000000000000000000000000000000", "package.json");
    } catch (error) {
      failure = error instanceof Error ? error.message : "";
    }

    expect(failure).toContain("git could not list");
  });
});
