// Workspace geometry, motion tokens, and canonical documentation stay in
// lockstep between `design-tokens.ts`, `tokens.css`, `DESIGN.md`, and
// `INTERACTIONS.md`.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { motionEasing, motionMs, workspaceGeometryPx } from "../src/lib/design-tokens.ts";

const repoRoot = path.join(import.meta.dirname, "../../..");

const tokensCss = readFileSync(path.join(import.meta.dirname, "../src/styles/tokens.css"), "utf-8");

const globalsCss = readFileSync(
  path.join(import.meta.dirname, "../src/styles/globals.css"),
  "utf-8",
);

const designDoc = readFileSync(path.join(repoRoot, "DESIGN.md"), "utf-8");
const interactionsDocPath = path.join(repoRoot, "INTERACTIONS.md");

describe("workspace geometry and motion tokens", () => {
  it("keeps workspace geometry constants in lockstep with tokens.css", () => {
    const expectedVars: ReadonlyArray<readonly [string, string]> = [
      ["--workspace-gutter", `${workspaceGeometryPx.canvasGutter}px`],
      ["--workspace-rail-width", `${workspaceGeometryPx.railWidth}px`],
      ["--workspace-rail-collapsed-width", `${workspaceGeometryPx.railCollapsedWidth}px`],
      ["--workspace-header-height", `${workspaceGeometryPx.locationBarHeight}px`],
      ["--workspace-view-bar-height", `${workspaceGeometryPx.viewBarHeight}px`],
      ["--workspace-nav-item-height", `${workspaceGeometryPx.navItemHeight}px`],
      ["--workspace-group-header-height", `${workspaceGeometryPx.groupHeaderHeight}px`],
      ["--workspace-row-height", `${workspaceGeometryPx.rowHeight}px`],
      ["--workspace-split-list-width", `${workspaceGeometryPx.splitListWidth}px`],
      ["--workspace-inspector-width", `${workspaceGeometryPx.inspectorWidth}px`],
    ];

    for (const [name, value] of expectedVars) {
      expect(tokensCss).toContain(`${name}: ${value};`);
    }
  });

  it("keeps motion timing and easing tokens in lockstep with tokens.css", () => {
    expect(tokensCss).toContain(`--ease-out-quad: ${motionEasing.outQuad};`);
    expect(tokensCss).toContain(`--speed-highlight-in: ${motionMs.highlightIn}ms;`);
    expect(tokensCss).toContain(`--speed-highlight-out: ${motionMs.highlightOut}ms;`);
    expect(tokensCss).toContain(`--speed-quick: ${motionMs.quick}ms;`);
    expect(tokensCss).toContain(`--speed-regular: ${motionMs.regular}ms;`);
  });

  it("ships top-layer popover UA reset and reduced-motion overlay transitions in globals.css", () => {
    expect(globalsCss).toContain("[popover]:is(");
    expect(globalsCss).toContain("@utility overlay-motion");
    expect(globalsCss).toContain("&[data-starting-style]");
    expect(globalsCss).toContain("&[data-ending-style]");
    expect(globalsCss).toContain(":active-view-transition-type(nav)");
  });

  it("documents workspace geometry in DESIGN.md and keyboard contract in INTERACTIONS.md", () => {
    expect(designDoc).toContain("Workspace Geometry, Density & Motion");
    expect(designDoc).toContain("244px");
    expect(designDoc).toContain("44px");
    expect(existsSync(interactionsDocPath)).toBe(true);
    const interactionsDoc = readFileSync(interactionsDocPath, "utf-8");

    expect(interactionsDoc).toContain("KeymapProvider");
    expect(interactionsDoc).toContain("HtmlSubscription.keySequences");
    expect(interactionsDoc).toContain("Escape Layer Unwinding");
    expect(interactionsDoc).toContain("Pointer-vs-Keyboard Modality Arbitration");
  });
});
