// Workspace geometry, motion tokens, and canonical documentation stay in
// lockstep between `design-tokens.ts`, `tokens.css`, `DESIGN.md`, and
// `INTERACTIONS.md`.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  commandPalettePx,
  fontWeights,
  keycapPx,
  lineHeights,
  menuPx,
  motionEasing,
  motionMs,
  overlayPlacementPx,
  radiiPx,
  textUtilitiesScale,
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

const escapeRegExp = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The body of an `@utility <name> { … }` block in globals.css. */
const utilityBlock = (name: string): string => {
  const match = new RegExp(`@utility ${escapeRegExp(name)} \\{([^}]*)\\}`).exec(globalsCss);
  if (match?.[1] === undefined) {
    throw new Error(`globals.css has no @utility ${name}`);
  }
  return match[1];
};

/** A `--name: value;` theme variable's value in globals.css. */
const themeValue = (name: string): string | undefined =>
  new RegExp(`${escapeRegExp(name)}:\\s*([^;]+);`).exec(globalsCss)?.[1]?.trim();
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
    expect(themeValue("--leading-copy")).toBe(`${lineHeights.copy}`);
  });

  it.each(Object.entries(textUtilitiesScale))(
    "builds @utility %s on the %s step of the type scale",
    (utility, step) => {
      const applied = /@apply\s+text-([\w-]+)\s*;/.exec(utilityBlock(utility))?.[1];
      expect(applied).toBe(step);

      const { lineHeight, size } = typeScalePx[step];
      expect(themeValue(`--text-${step}`)).toBe(`${size}px`);
      expect(themeValue(`--text-${step}--line-height`)).toBe(`${lineHeight}px`);
    },
  );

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
    expect(designDoc).toContain(
      `\`${workspaceGeometryPx.railWidth}px\` expanded / \`${workspaceGeometryPx.railCollapsedWidth}px\` collapsed`,
    );
    expect(designDoc).toContain(
      `Sticky \`${workspaceGeometryPx.locationBarHeight}px\` location header (\`--workspace-header-height\``,
    );
    expect(designDoc).toContain(
      `single-line \`${workspaceGeometryPx.viewBarHeight}px\` view/filter bar (\`--workspace-view-bar-height\`)`,
    );
    expect(designDoc).toContain(
      `\`${workspaceGeometryPx.rowHeight}px\` rows whose highlight is inset \`${workspaceGeometryPx.rowInset}px\` on each side (\`--workspace-row-inset\`)`,
    );
    expect(designDoc).toContain("Overlay placement");

    for (const [name, { lineHeight, size }] of Object.entries(typeScalePx)) {
      expect(designDoc).toMatch(
        new RegExp(
          `\\|\\s*\`${name}\`\\s*\\|\\s*\`${escapeRegExp(`${size}`)}px\`\\s*\\|\\s*\`${escapeRegExp(`${lineHeight}`)}px\`\\s*\\|`,
        ),
      );
    }

    expect(designDoc).toContain(`\`leading-copy\`: \`${lineHeights.copy}\` (\`--leading-copy\``);
    expect(designDoc).toContain(
      `\`${commandPalettePx.width}px\` wide, \`${commandPalettePx.input}px\` input, \`${commandPalettePx.row}px\` rows (\`commandPalettePx\`)`,
    );
    expect(designDoc).toContain(
      `top edge at \`${commandPalettePx.topVh}vh\` (\`commandPalettePx.topVh\`) and \`${commandPalettePx.groupLabel}px\` group labels (\`commandPalettePx.groupLabel\`)`,
    );
    expect(designDoc).toContain(
      `\`${menuPx.row}px\` rows and \`${menuPx.listPaddingTop}px\` list padding (\`menuPx.row\`, \`menuPx.listPaddingTop\`)`,
    );
    expect(designDoc).toContain(
      `\`${menuPx.sectionGap}px\` gap between sections (\`menuPx.sectionGap\`)`,
    );
    expect(designDoc).toContain(
      `\`${keycapPx.height}px\` tall (\`--keycap-height\`), \`${keycapPx.minWidth}px\` minimum width, \`${keycapPx.padding}px\` padding, \`${keycapPx.border}px\` border, \`${keycapPx.radius}px\` radius (\`rounded-keycap\`), \`mini\` text (\`${keycapPx.fontSize}px\`) at weight \`${keycapPx.fontWeight}\``,
    );
    expect(designDoc).toContain(
      `offset \`${overlayPlacementPx.contextMenuOffsetX}px\` along x (\`overlayPlacementPx.contextMenuOffsetX\`)`,
    );
    expect(designDoc).toContain(
      `over \`${motionMs.controlFade}ms\` on plain \`${motionEasing.ease}\` (\`motionMs.controlFade\`, \`motionEasing.ease\`)`,
    );
    expect(designDoc).toContain("### Targets — wired by the overlays pull request");
    expect(existsSync(interactionsDocPath)).toBe(true);
    const interactionsDoc = readFileSync(interactionsDocPath, "utf-8");

    expect(interactionsDoc).toContain("KeymapProvider");
    expect(interactionsDoc).toContain("HtmlSubscription.keySequences");
    expect(interactionsDoc).toContain("Escape Layer Unwinding");
    expect(interactionsDoc).toContain("Pointer-vs-Keyboard Modality Arbitration");
  });
});
