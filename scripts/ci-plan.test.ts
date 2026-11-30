import { describe, expect, it } from "bun:test";

import {
  contractDocument,
  everything,
  outsideProjects,
  parked,
  plan,
  sdkRecord,
  sdkStale,
} from "./ci-plan.ts";

const roots = [
  "packages/peal-blog",
  "packages/peal-cli",
  "packages/peal-contract",
  "packages/peal-docker",
  "packages/peal-docs",
  "packages/peal-domain/audit-logs",
  "packages/peal-domain/shared",
  "packages/peal-domain/short-links",
  "packages/peal-e2e",
  "packages/peal-emails",
  "packages/peal-stacks/ansible",
  "packages/peal-stacks/pulumi",
  "packages/peal-load",
  "packages/peal-mcp",
  "packages/peal-server",
  "packages/peal-site",
  "packages/peal-skills",
  "packages/peal-ui",
  "packages/peal-web",
];

const none = {
  ansible: false,
  blog: false,
  e2e: false,
};

describe("the CI plan", () => {
  it("never runs the end-to-end run, which is parked", () => {
    expect(parked).toEqual(["e2e"]);
    expect(everything.e2e).toBe(false);
    expect(
      plan({
        // The run serves the site's build: peal-e2e names it as an implicit
        // dependency.
        affected: ["peal-site", "peal-e2e"],
        files: ["packages/peal-site/src/pages/index.astro"],
        roots,
      })
    ).toEqual(none);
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

  it("runs Ansible's tests for a server change, which its release tests read", () => {
    expect(
      plan({
        affected: ["peal-server", "peal-e2e"],
        files: ["packages/peal-server/src/Http.ts"],
        roots,
      })
    ).toEqual({ ...none, ansible: true });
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
      ).toEqual({ ...none, ansible: true });
    }
  });

  it("runs Ansible's tests for a legal page, whose company the emails name", () => {
    expect(
      plan({
        affected: ["peal-site", "peal-e2e"],
        files: ["packages/peal-site/src/content/legal/en/terms.md"],
        roots,
      })
    ).toEqual({ ...none, ansible: true });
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

  it("runs Ansible's tests for DESIGN.md, which the uptime page's test reads", () => {
    expect(plan({ affected: [], files: ["DESIGN.md"], roots })).toEqual({
      ...none,
      ansible: true,
    });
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
