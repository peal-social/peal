import { describe, expect, it } from "bun:test";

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
    expect(ids).toContain("tear-browser");
    expect(plan.steps.find((step) => step.id === "tear-browser")?.phase).toBe(
      3
    );
    expect(ids).toContain("fern");
    expect(ids).toContain("mutate");
    expect(plan.steps.find((step) => step.id === "mutate")?.phase).toBe(3);
    expect(ids).not.toContain("prove");
    expect(ids).not.toContain("site");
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

  it("includes postgres persistence when PEAL_TEST_POSTGRES_URL is set and server/e2e is affected", () => {
    const plan = computeVerifyPlan(sampleGraph, {
      baseRef: "origin/main",
      browserAvailable: false,
      dockerAvailable: false,
      files: ["packages/server/src/db/OperationalStore.ts"],
      postgresUrl: "postgres://peal:peal@127.0.0.1:5432/peal",
    });

    expect(plan.steps.some((step) => step.id === "postgres")).toBe(true);
    expect(plan.skippedReasons.length).toBeGreaterThan(0);
  });
});
