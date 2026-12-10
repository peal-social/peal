// Workspace geometry, motion tokens, and canonical documentation stay in
// lockstep between `design-tokens.ts`, `tokens.css`, `DESIGN.md`, and
// `INTERACTIONS.md`.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  fontWeights,
  keycapPx,
  motionEasing,
  motionMs,
  overlayPlacementPx,
  radiiPx,
  typeScalePx,
  workspaceGeometryPx,
} from "../src/lib/design-tokens.ts";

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
      ["--workspace-row-inset", `${workspaceGeometryPx.rowInset}px`],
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
    expect(tokensCss).toContain(`--speed-slow: ${motionMs.slow}ms;`);
    expect(tokensCss).toContain(`--speed-dialog: ${motionMs.dialogSurface}ms;`);
    expect(tokensCss).toContain(`--speed-backdrop-in: ${motionMs.backdropIn}ms;`);
    expect(tokensCss).toContain(`--speed-backdrop-out: ${motionMs.backdropOut}ms;`);
    expect(tokensCss).toContain(`--tooltip-delay: ${motionMs.tooltipDelay}ms;`);
  });

  it("keeps semantic radii, overlay placement, and keycap tokens in lockstep with tokens.css", () => {
    const expectedVars: ReadonlyArray<readonly [string, string]> = [
      ["--radius-keycap", `${radiiPx.keycap}px`],
      ["--radius-highlight", `${radiiPx.highlight}px`],
      ["--radius-overlay", `${radiiPx.overlay}px`],
      ["--radius-composer", `${radiiPx.composer}px`],
      ["--overlay-popover-offset", `${overlayPlacementPx.popoverOffset}px`],
      ["--overlay-tooltip-offset", `${overlayPlacementPx.tooltipOffset}px`],
      ["--keycap-height", `${keycapPx.height}px`],
    ];

    for (const [name, value] of expectedVars) {
      expect(tokensCss).toContain(`${name}: ${value};`);
    }

    expect(keycapPx.radius).toBe(radiiPx.keycap);
    expect(keycapPx.fontSize).toBe(typeScalePx.mini.size);
    expect(keycapPx.fontWeight).toBe(fontWeights.normal);

    for (const name of ["keycap", "highlight", "overlay", "composer"]) {
      expect(globalsCss).toContain(`--radius-${name}: var(--radius-${name});`);
    }
  });

  it("exposes the type scale and UI body weight as theme tokens in globals.css", () => {
    for (const [name, { lineHeight, size }] of Object.entries(typeScalePx)) {
      expect(globalsCss).toContain(`--text-${name}: ${size}px;`);
      expect(globalsCss).toContain(`--text-${name}--line-height: ${lineHeight}px;`);
    }

    expect(globalsCss).toContain(`--font-weight-normal: ${fontWeights.normal};`);
    expect(globalsCss).toContain("--shadow-tooltip: var(--shadow-tooltip);");
  });

  it("ships top-layer popover UA reset, focus/selection physics, and reduced-motion overlay transitions in globals.css", () => {
    expect(globalsCss).toContain("[popover]:is(");
    expect(globalsCss).toContain("@utility overlay-motion");
    expect(globalsCss).toContain("&[data-starting-style]");
    expect(globalsCss).toContain("&[data-ending-style]");
    expect(globalsCss).toContain(":active-view-transition-type(nav)");
    expect(globalsCss).toContain(":focus-visible");
    expect(globalsCss).toContain("::selection");
    expect(globalsCss).toContain("@utility text-ui-lg");
    expect(globalsCss).toContain("@utility text-modal-title");
  });

  it("locks structural workspace, overlay, switch, and settings geometry targets", () => {
    const primitives = readFileSync(
      path.join(import.meta.dirname, "../src/effect/primitives.ts"),
      "utf-8",
    );
    const command = readFileSync(
      path.join(import.meta.dirname, "../src/effect/overlays/command.ts"),
      "utf-8",
    );
    const dataList = readFileSync(
      path.join(import.meta.dirname, "../src/effect/workspace/data-list.ts"),
      "utf-8",
    );
    const splitPane = readFileSync(
      path.join(import.meta.dirname, "../src/effect/workspace/split-pane.ts"),
      "utf-8",
    );

    expect(primitives).toContain("max-w-160");
    expect(primitives).toContain("h-5 w-7.5");
    expect(primitives).toContain("h-3.5 w-5.5");
    expect(command).toContain("max-w-180");
    expect(command).toContain("pt-29.25");
    expect(command).toContain("h-11.5");
    expect(globalsCss).toContain("@utility ease-ui");
    expect(dataList).toContain("ease-ui");
    expect(dataList).toContain("border-0");
    expect(dataList).toContain("h-13.75");
    expect(splitPane).toContain("md:w-100");
  });

  it("documents workspace geometry in DESIGN.md and keyboard contract in INTERACTIONS.md", () => {
    expect(designDoc).toContain("Workspace Geometry, Density & Motion");
    expect(designDoc).toContain("244px");
    expect(designDoc).toContain("44px");
    expect(designDoc).toContain(`${workspaceGeometryPx.locationBarHeight}px`);
    expect(designDoc).toContain("Overlay placement");

    for (const { lineHeight, size } of Object.values(typeScalePx)) {
      expect(designDoc).toContain(`\`${size}px\``);
      expect(designDoc).toContain(`\`${lineHeight}px\``);
    }
    expect(existsSync(interactionsDocPath)).toBe(true);
    const interactionsDoc = readFileSync(interactionsDocPath, "utf-8");

    expect(interactionsDoc).toContain("KeymapProvider");
    expect(interactionsDoc).toContain("HtmlSubscription.keySequences");
    expect(interactionsDoc).toContain("Escape Layer Unwinding");
    expect(interactionsDoc).toContain("Pointer-vs-Keyboard Modality Arbitration");
  });
});
