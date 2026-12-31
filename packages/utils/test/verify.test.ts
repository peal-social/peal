import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

import { Schema } from "effect";

import { REPO_ROOT } from "../src/lib/repo.ts";
import {
  computeVerifyPlan,
  expandAffectedPackages,
  loadWorkspaceGraph,
} from "../src/verify.ts";
import type { WorkspaceNode } from "../src/verify.ts";

const sampleGraph: readonly WorkspaceNode[] = [
  {
    dir: "shared",
    hasTestScript: true,
    name: "@peal/shared",
    workspaceDeps: [],
  },
  {
    dir: "domain",
    hasTestScript: true,
    name: "@peal/domain",
    workspaceDeps: ["shared"],
  },
  {
    dir: "emails",
    hasTestScript: true,
    name: "@peal/emails",
    workspaceDeps: ["shared"],
  },
  {
    dir: "ui",
    hasTestScript: true,
    name: "@peal/ui",
    workspaceDeps: ["shared"],
  },
  {
    dir: "server",
    hasTestScript: true,
    name: "@peal/server",
    workspaceDeps: ["domain", "emails", "shared"],
  },
  {
    dir: "app",
    hasTestScript: true,
    name: "@peal/app",
    workspaceDeps: ["domain", "shared", "ui"],
  },
  {
    dir: "e2e",
    hasTestScript: true,
    name: "@peal/e2e",
    workspaceDeps: ["app", "domain", "server", "shared"],
  },
  {
    dir: "sdk",
    hasTestScript: true,
    name: "@peal/sdk",
    workspaceDeps: ["domain", "server", "shared"],
  },
  {
    dir: "site",
    hasTestScript: true,
    name: "@peal/site",
    workspaceDeps: ["shared", "ui", "utils"],
  },
  {
    dir: "utils",
    hasTestScript: false,
    name: "@peal/utils",
    workspaceDeps: ["domain", "shared"],
  },
];

describe("bun run verify planner (packages/utils/src/verify.ts)", () => {
  it("loads the real monorepo workspace graph with expected dependency edges", () => {
    const graph = loadWorkspaceGraph();
    const byDir = new Map(graph.map((node) => [node.dir, node]));

    expect(byDir.get("domain")?.workspaceDeps).toContain("shared");
    expect(byDir.get("server")?.workspaceDeps).toContain("domain");
    expect(byDir.get("e2e")?.workspaceDeps).toContain("server");
    expect(byDir.get("e2e")?.workspaceDeps).toContain("app");
  });

  it("transitively expands downstream dependents when shared or domain changes", () => {
    const fromDomain = expandAffectedPackages(sampleGraph, ["domain"]);

    expect(fromDomain).toEqual([
      "app",
      "domain",
      "e2e",
      "sdk",
      "server",
      "site",
      "utils",
    ]);

    const fromUi = expandAffectedPackages(sampleGraph, ["ui"]);

    expect(fromUi).toEqual(["app", "e2e", "site", "ui"]);
  });

  it("routes server edits to server/sdk/e2e unit, Tear, and diff-scoped mutate without running Z3 or site checks", () => {
    const plan = computeVerifyPlan(sampleGraph, {
      baseRef: "origin/main",
      browserAvailable: true,
      dockerAvailable: true,
      files: ["packages/server/src/http/DomainSync.ts"],
    });

    expect(plan.fullSweep).toBe(false);
    expect(plan.affectedPackages).toEqual(["e2e", "sdk", "server"]);

    const ids = plan.steps.map((step) => step.id);

    expect(ids).toContain("check");
    expect(ids).toContain("typecheck");
    expect(ids).toContain("fallow-audit");
    expect(ids).toContain("unit");
    expect(ids).toContain("tear");
    expect(ids).not.toContain("tear-browser");
    expect(ids).toContain("fern");
    expect(ids).toContain("mutate");
    expect(plan.steps.find((step) => step.id === "mutate")?.phase).toBe(3);
    expect(ids).not.toContain("prove");
    expect(ids).not.toContain("site");
  });

  it("schedules browser Tear only for app, domain/ui, patches, or direct browser E2E edits", () => {
    for (const file of [
      "packages/app/src/App.ts",
      "packages/domain/src/index.ts",
      "packages/e2e/test/app-browser.system.ts",
      "packages/server/patches/@alchemy.run%2Fdomain@2.0.0-beta.88.patch",
    ]) {
      const plan = computeVerifyPlan(sampleGraph, {
        baseRef: "origin/main",
        browserAvailable: true,
        dockerAvailable: true,
        files: [file],
      });

      const browserStep = plan.steps.find((step) => step.id === "tear-browser");

      expect(browserStep, `expected tear-browser for ${file}`).toBeDefined();
      expect(browserStep?.phase).toBe(3);
    }
  });

  it("routes UI edits to browser Tear model tests and site checks without running Z3 or server worker Tear", () => {
    const plan = computeVerifyPlan(sampleGraph, {
      baseRef: "origin/main",
      browserAvailable: true,
      dockerAvailable: true,
      files: ["packages/ui/src/tokens/cx.ts"],
    });

    const ids = plan.steps.map((step) => step.id);

    expect(ids).toContain("tear-browser");
    expect(ids).toContain("site");
    expect(ids).not.toContain("prove");
    expect(ids).not.toContain("tear");
  });

  it("fails closed to a full sweep whenever root config or workflow files change", () => {
    const plan = computeVerifyPlan(sampleGraph, {
      baseRef: "origin/main",
      browserAvailable: true,
      dockerAvailable: true,
      files: ["oxlint.config.ts"],
    });

    expect(plan.fullSweep).toBe(true);

    const ids = plan.steps.map((step) => step.id);

    expect(ids).toContain("unit");
    expect(ids).toContain("prove");
    expect(ids).toContain("fern");
    expect(ids).toContain("docs");
    expect(ids).toContain("tear");
    expect(ids).toContain("tear-browser");
    expect(ids).toContain("site");
    expect(ids).toContain("compose");
    expect(ids).toContain("mutate");
  });

  it("disables vp task caching for unit tests in verify and root package.json", () => {
    const plan = computeVerifyPlan(sampleGraph, {
      baseRef: "origin/main",
      browserAvailable: true,
      dockerAvailable: true,
      files: ["packages/server/src/http/DomainSync.ts"],
      postgresUrl: "",
    });

    const unitStep = plan.steps.find((step) => step.id === "unit");

    expect(unitStep?.cmd).toContain("--no-cache");
    expect(unitStep?.cmd).not.toContain("--cache");

    const RootPkgSchema = Schema.fromJsonString(
      Schema.Struct({
        scripts: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      })
    );

    const rootPkg = Schema.decodeUnknownSync(RootPkgSchema)(
      readFileSync(path.join(REPO_ROOT, "package.json"), "utf-8")
    );

    expect(rootPkg.scripts?.["test:unit"]).toContain("vp run --no-cache");
    expect(rootPkg.scripts?.["test:unit"]).not.toContain("vp run --cache");
  });

  it("includes all live Postgres persistence and server suites when PEAL_TEST_POSTGRES_URL is set, and reports a skip reason when unset", () => {
    const withPg = computeVerifyPlan(sampleGraph, {
      baseRef: "origin/main",
      browserAvailable: false,
      dockerAvailable: false,
      files: [
        "packages/server/src/db/OperationalStore.ts",
        "packages/e2e/test/app-browser.system.ts",
      ],
      postgresUrl: "postgres://peal:peal@127.0.0.1:5432/peal",
    });

    const pgStep = withPg.steps.find((step) => step.id === "postgres");

    expect(pgStep?.cmd).toEqual(["bun", "run", "test:postgres"]);

    // The unit ring would run the same tests a second time, at the same time.
    for (const step of withPg.steps.filter(({ id }) => id === "unit")) {
      expect(step.env).toEqual({ PEAL_TEST_POSTGRES_URL: "" });
    }

    expect(withPg.skippedReasons.length).toBeGreaterThan(0);

    const withoutPg = computeVerifyPlan(sampleGraph, {
      baseRef: "origin/main",
      browserAvailable: true,
      dockerAvailable: true,
      files: [
        "packages/server/src/db/OperationalStore.ts",
        "packages/e2e/test/app-browser.system.ts",
      ],
      postgresUrl: "",
    });

    expect(withoutPg.steps.some((step) => step.id === "postgres")).toBe(false);
    expect(
      withoutPg.skippedReasons.some((reason) =>
        reason.includes("PEAL_TEST_POSTGRES_URL")
      )
    ).toBe(true);
  });
});
