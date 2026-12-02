import { describe, expect, it } from "bun:test";
import path from "node:path";

import {
  contractDocument,
  everything,
  outsideProjects,
  plan,
  sdkRecord,
  sdkStale,
} from "./ci-plan.ts";

// Every project's root, as Nx finds them: held equal to the folders that
// hold a project.json by the first test, so a new project joins here.
const roots = [
  "packages/peal-ai",
  "packages/peal-blog",
  "packages/peal-cli",
  "packages/peal-contract",
  "packages/peal-docker",
  "packages/peal-docs",
  "packages/peal-domain/access",
  "packages/peal-domain/ads",
  "packages/peal-domain/agent",
  "packages/peal-domain/analytics",
  "packages/peal-domain/assistant",
  "packages/peal-domain/audit-logs",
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
  "packages/peal-sdk",
  "packages/peal-server",
  "packages/peal-site",
  "packages/peal-skills",
  "packages/peal-stacks/account",
  "packages/peal-stacks/ansible",
  "packages/peal-stacks/app",
  "packages/peal-stacks/cli-image",
  "packages/peal-stacks/environment",
  "packages/peal-stacks/github",
  "packages/peal-stacks/providers",
  "packages/peal-stacks/pulumi",
  "packages/peal-stacks/servers",
  "packages/peal-stacks/telemetry",
  "packages/peal-stacks/uptime",
  "packages/peal-ui",
  "packages/peal-web",
];

/** The folders of the workspace that hold a project.json. */
const projectFolders = async (): Promise<readonly string[]> => {
  const found: string[] = [];

  for await (const file of new Bun.Glob("packages/**/project.json").scan({
    cwd: path.join(import.meta.dir, ".."),
  })) {
    if (!file.includes("/node_modules/") && !file.includes("/.ansible/")) {
      found.push(path.dirname(file));
    }
  }

  return found.toSorted();
};

const none = {
  ansible: false,
  blog: false,
  e2e: false,
};

describe("the CI plan", () => {
  it("is tested with every project of the workspace", async () => {
    expect(await projectFolders()).toEqual(roots);
  });

  it("runs the end-to-end run for a change that reaches the pages it serves", () => {
    expect(everything.e2e).toBe(true);

    // The run serves the web app's and the site's builds and the server's
    // local entry: peal-e2e names each as an implicit dependency.
    for (const [project, file] of [
      ["peal-site", "packages/peal-site/src/pages/index.astro"],
      ["peal-web", "packages/peal-web/src/app/[locale]/login/page.tsx"],
      ["peal-server", "packages/peal-server/src/Dev.ts"],
    ] as const) {
      expect(
        plan({ affected: [project, "peal-e2e"], files: [file], roots })
      ).toEqual({ ...none, ansible: project !== "peal-site", e2e: true });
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
    // Their tests run in the test job; no Ansible test reads them.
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
          "packages/peal-stacks/app/src/App.ts",
          "packages/peal-stacks/uptime/src/Gatus.ts",
        ],
        roots,
      })
    ).toEqual(none);
  });

  it("runs Ansible's tests when peal-ui's manifest moves the Geist fonts the status page copies", () => {
    expect(
      plan({
        affected: ["peal-ui", "peal-web", "peal-site", "peal-blog"],
        files: ["packages/peal-ui/package.json"],
        roots,
      }).ansible
    ).toBe(true);
  });

  it("runs Ansible's tests for a server change, which its release tests read", () => {
    expect(
      plan({
        affected: ["peal-server", "peal-e2e"],
        files: ["packages/peal-server/src/Http.ts"],
        roots,
      })
    ).toEqual({ ...none, ansible: true, e2e: true });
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

  it("runs Ansible's tests for a picture the emails show, which the tunnel's test reads", () => {
    expect(
      plan({
        affected: ["peal-emails"],
        files: ["packages/peal-emails/src/assets/header.png"],
        roots,
      })
    ).toEqual({ ...none, ansible: true });
  });

  it("runs Ansible's tests for the changelog generator, which the release's tests run", () => {
    for (const file of [
      "packages/peal-site/src/changelog/render.ts",
      "packages/peal-site/scripts/changelog.ts",
    ]) {
      expect(
        plan({ affected: ["peal-site", "peal-e2e"], files: [file], roots })
      ).toEqual({ ...none, ansible: true, e2e: true });
    }
  });

  it("runs Ansible's tests for a legal page, whose company the emails name", () => {
    expect(
      plan({
        affected: ["peal-site", "peal-e2e"],
        files: ["packages/peal-site/src/content/legal/en/terms.md"],
        roots,
      })
    ).toEqual({ ...none, ansible: true, e2e: true });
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

  it("runs Ansible's tests and the blog's smoke test when the compose file changes", () => {
    expect(
      plan({
        affected: ["peal-docker"],
        files: ["packages/peal-docker/compose.yaml"],
        roots,
      })
    ).toEqual({ ...none, ansible: true, blog: true });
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
          "packages/peal-stacks/DEPLOYMENT.md",
        ],
        roots,
      })
    ).toEqual(none);
  });

  it("runs no long job for DESIGN.md, which no long job's tests read", () => {
    expect(plan({ affected: [], files: ["DESIGN.md"], roots })).toEqual(none);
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
});
