// Workspace geometry, motion tokens, and canonical documentation stay in
// lockstep between `design-tokens.ts`, `tokens.css`, `DESIGN.md`, and
// `INTERACTIONS.md`.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  agentPagePx,
  analyticsWidgetPx,
  avatarPx,
  bottomBarPx,
  breakpointsPx,
  calendarPx,
  catalogPagePx,
  commandPalettePx,
  commandScopeChipPx,
  composerDialogPx,
  contextSidebarPx,
  controlHeightsPx,
  dataListPx,
  detailPagePx,
  homePagePx,
  dialogPx,
  emptyStatePx,
  fontWeights,
  formControlPx,
  keycapPx,
  lineHeights,
  menuPx,
  motionEasing,
  motionMs,
  overlayPlacementPx,
  radiiPx,
  railPx,
  segmentedPx,
  selectPx,
  settingsPx,
  settingsDialogPx,
  settingsSidebarPx,
  shortcutSheetPx,
  signedOutPx,
  sidebarPx,
  staffConsolePx,
  springEasingParams,
  studioEditorPx,
  springLinear,
  tagPillPx,
  textUtilitiesScale,
  toastPx,
  togglePx,
  tooltipPx,
  typeScalePx,
  viewBarPx,
  viewTabPx,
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

/** A whole `@utility <name> { … }` block in globals.css, nested rules included. */
const nestedUtility = (name: string): string => {
  const start = globalsCss.indexOf(`@utility ${name} {`);
  if (start === -1) {
    throw new Error(`globals.css has no @utility ${name}`);
  }
  return globalsCss.slice(start, globalsCss.indexOf("\n}\n", start));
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

  it("keeps a detail page's columns and breakpoint in lockstep with tokens.css, globals.css and DESIGN.md", () => {
    const expectedVars: ReadonlyArray<readonly [string, number]> = [
      ["--detail-content-width", detailPagePx.contentWidth],
      ["--detail-properties-width", detailPagePx.propertiesWidth],
      ["--detail-column-gap", detailPagePx.columnGap],
      ["--detail-top", detailPagePx.top],
    ];

    const section = designDoc.slice(
      designDoc.indexOf("### Detail pages"),
      designDoc.indexOf("### Workspace Geometry"),
    );

    for (const [name, value] of expectedVars) {
      expect(tokensCss).toContain(`${name}: ${value}px;`);
      expect(section).toMatch(
        new RegExp(`\`${value}px\`[^(]*\\(\`${escapeRegExp(name)}\`\\)`, "u"),
      );
    }

    expect(globalsCss).toContain(
      `@custom-variant detail-wide (@container detail-page (width > ${detailPagePx.twoColumnsAbove}px));`,
    );
    expect(designDoc).toContain(`(width > ${detailPagePx.twoColumnsAbove}px)`);
  });

  it("keeps Home's column and breakpoint in lockstep with tokens.css, globals.css and DESIGN.md", () => {
    const section = designDoc.slice(
      designDoc.indexOf("### Home"),
      designDoc.indexOf("### Analytics widgets"),
    );

    for (const [name, value] of [
      ["--home-content-width", homePagePx.contentWidth],
      ["--home-padding-x", homePagePx.paddingX],
      ["--home-top", homePagePx.top],
    ] as const) {
      expect(tokensCss).toContain(`${name}: ${value}px;`);
      expect(section).toMatch(
        new RegExp(`\`${value}px\`[^(]*\\(\`${escapeRegExp(name)}\`\\)`, "u"),
      );
    }

    // The mark sits lower than a detail page's title, as measured.
    expect(homePagePx.top).toBeGreaterThan(detailPagePx.top);
    expect(globalsCss).toContain(
      `@custom-variant home-wide (@container home-page (width > ${homePagePx.wideAbove}px));`,
    );
    expect(section).toContain(`(width > ${homePagePx.wideAbove}px)`);
    expect(section).toContain(`\`${homePagePx.mark}px\` square with \`4px\` corners`);
    expect(section).toContain(`\`${homePagePx.sectionGap}px\` apart (as in settings)`);
    expect(homePagePx.sectionGap).toBe(settingsPx.groupGap);
    expect(homePagePx.titleHeight).toBe(settingsPx.titleHeight);
  });

  it("keeps catalogue pages' column, grid and cards in lockstep with tokens.css, globals.css and DESIGN.md", () => {
    const section = designDoc.slice(
      designDoc.indexOf("### Catalogue pages"),
      designDoc.indexOf("### Workspace Geometry"),
    );

    for (const [name, value] of [
      ["--catalog-column-width", catalogPagePx.columnWidth],
      ["--catalog-top", catalogPagePx.top],
      ["--catalog-item-top", catalogPagePx.item.top],
    ] as const) {
      expect(tokensCss).toContain(`${name}: ${value}px;`);
      expect(section).toMatch(new RegExp(`\`${value}px\`[^(]*\\(\`${escapeRegExp(name)}\``, "u"));
    }

    expect(globalsCss).toContain(
      `@custom-variant catalog-two (@container catalog-page (width > ${catalogPagePx.oneColumnAtMost}px));`,
    );
    expect(globalsCss).toContain(
      `@custom-variant catalog-three (@container catalog-page (width > ${catalogPagePx.twoColumnsAtMost}px));`,
    );

    // Three cards and their two gaps fill the column, as measured (203px).
    const cardWidth = (catalogPagePx.columnWidth - 2 * catalogPagePx.gridGap) / 3;
    expect(Math.round(cardWidth)).toBe(203);
    expect(section).toContain(`\`${Math.round(cardWidth)}px\` cards`);

    // The catalogue search field is the large field's size and padding.
    expect(catalogPagePx.search.height).toBe(shortcutSheetPx.search.height);
    expect(catalogPagePx.search.paddingStart).toBe(shortcutSheetPx.search.paddingStart);
    expect(catalogPagePx.search.paddingEnd).toBe(shortcutSheetPx.search.paddingEnd);

    for (const value of [
      catalogPagePx.descriptionGap,
      catalogPagePx.searchGap,
      catalogPagePx.firstSectionGap,
      catalogPagePx.sectionGap,
      catalogPagePx.labelGap,
      catalogPagePx.gridGap,
      catalogPagePx.card.minHeight,
      catalogPagePx.card.padding,
      catalogPagePx.card.tile,
      catalogPagePx.card.icon,
      catalogPagePx.card.descriptionGap,
      catalogPagePx.card.descriptionLineHeight,
      catalogPagePx.item.tile,
      catalogPagePx.item.icon,
      catalogPagePx.item.nameGap,
      catalogPagePx.item.descriptionLineHeight,
      catalogPagePx.item.formGap,
      catalogPagePx.item.meta.gap,
      catalogPagePx.item.meta.inset,
      catalogPagePx.item.meta.pairGap,
      catalogPagePx.item.meta.labelLineHeight,
      catalogPagePx.item.meta.valueLineHeight,
    ]) {
      expect(section).toContain(`\`${value}px\``);
    }

    // Cards and the settings card share their corners.
    expect(catalogPagePx.card.radius).toBe(settingsPx.card.radius);
    expect(catalogPagePx.columnWidth).toBe(settingsPx.card.width);
  });

  it("keeps the Studio editor's columns, stage and library in lockstep with tokens.css, globals.css and DESIGN.md", () => {
    const section = designDoc.slice(
      designDoc.indexOf("### Studio editor"),
      designDoc.indexOf("### Workspace Geometry"),
    );

    // The library pane is a detail page's properties column, beside the
    // canvas from the same panel width up.
    expect(studioEditorPx.libraryWidth).toBe(detailPagePx.propertiesWidth);
    expect(studioEditorPx.wideAbove).toBe(detailPagePx.twoColumnsAbove);
    expect(section).toContain(
      `\`${studioEditorPx.libraryWidth}px\` wide (\`--detail-properties-width\``,
    );
    expect(globalsCss).toContain(
      `@custom-variant studio-wide (@container studio-editor (width > ${studioEditorPx.wideAbove}px));`,
    );
    expect(section).toContain(`(width > ${studioEditorPx.wideAbove}px)`);

    // The tool row is as tall as the header and the view bar.
    expect(studioEditorPx.toolRow).toBe(workspaceGeometryPx.viewBarHeight);
    expect(section).toContain(
      `one \`${studioEditorPx.toolRow}px\` line (\`studioEditorPx.toolRow\`)`,
    );

    // The stage: at most this tall, so its widest per format follows.
    expect(tokensCss).toContain(`--studio-stage-max-height: ${studioEditorPx.stageMaxHeight}px;`);
    expect(section).toContain(
      `at most \`${studioEditorPx.stageMaxHeight}px\` tall (\`studioEditorPx.stageMaxHeight\``,
    );
    expect(section).toContain(
      `at most \`${(studioEditorPx.stageMaxHeight * 16) / 9}px\` wide in 16:9, \`${studioEditorPx.stageMaxHeight}px\` in 1:1 and \`${(studioEditorPx.stageMaxHeight * 9) / 16}px\` in 9:16`,
    );
    expect(studioEditorPx.stageRadius).toBe(radiiPx.frame);

    for (const [value, name] of [
      [studioEditorPx.toolRowPaddingX, "toolRowPaddingX"],
      [studioEditorPx.toolGap, "toolGap"],
      [studioEditorPx.stagePadding, "stagePadding"],
      [studioEditorPx.libraryGap, "libraryGap"],
      [studioEditorPx.thumbnailRadius, "thumbnailRadius"],
    ] as const) {
      expect(section).toMatch(
        new RegExp(`${value}px\`[^(]*\\([^)]*\`studioEditorPx\\.${name}\``, "u"),
      );
    }
  });

  it("keeps an analytics widget's card, header and breakpoint in lockstep with globals.css and DESIGN.md", () => {
    const section = designDoc.slice(
      designDoc.indexOf("### Analytics widgets"),
      designDoc.indexOf("### Workspace Geometry"),
    );

    expect(globalsCss).toContain(
      `@custom-variant widget-wide (@container analytics-widget (width >= ${analyticsWidgetPx.wideFrom}px));`,
    );
    expect(section).toContain(`(width >= ${analyticsWidgetPx.wideFrom}px)`);
    // The card is the measured catalog card: card corners, the settings card's surface.
    expect(utilityBlock("rounded-card")).toContain(
      `border-radius: ${analyticsWidgetPx.cardRadius / 16}rem;`,
    );
    expect(section).toContain(`\`rounded-card\` (\`${analyticsWidgetPx.cardRadius}px\`)`);
    expect(section).toContain("`--shadow-settings-card`");
    expect(section).toContain(`padding \`${analyticsWidgetPx.cardPadding}px\``);
    expect(section).toContain(`\`${analyticsWidgetPx.gridGap}px\` apart`);
    // The header is one toolbar line: its selects and the ⋯ are toolbar controls.
    expect(analyticsWidgetPx.headerHeight).toBe(controlHeightsPx.toolbar);
    expect(section).toContain(`one \`${analyticsWidgetPx.headerHeight}px\` line`);
    expect(section).toContain(`up to \`${analyticsWidgetPx.selectMaxWidth}px\``);
    // From the breakpoint up, the line holds the title, two selects at their
    // widest and the ⋯ (a toolbar icon button), each gap included, and still
    // leaves the title its minimum.
    const line =
      analyticsWidgetPx.titleMinWidth +
      analyticsWidgetPx.titleGap +
      2 * analyticsWidgetPx.selectMaxWidth +
      analyticsWidgetPx.controlGap +
      analyticsWidgetPx.controlGap +
      controlHeightsPx.toolbar;
    expect(analyticsWidgetPx.wideFrom - 2 * analyticsWidgetPx.cardPadding).toBeGreaterThanOrEqual(
      line,
    );
    expect(section).toContain(`at least \`${analyticsWidgetPx.titleMinWidth}px\``);
    // Narrower, the selects' line sits under the range line, a range gap plus
    // the space above the selects.
    expect(analyticsWidgetPx.narrowControlsGap).toBeGreaterThan(analyticsWidgetPx.rangeGap);
    expect(section).toContain(
      `\`${analyticsWidgetPx.narrowControlsGap}px\` under the range line (\`analyticsWidgetPx.narrowControlsGap\`)`,
    );
  });

  it("keeps the agent's column, composer card and rows in lockstep with tokens.css and DESIGN.md", () => {
    const section = designDoc.slice(
      designDoc.indexOf("### Agent"),
      designDoc.indexOf("### Workspace Geometry"),
    );
    const { composer, suggestion } = agentPagePx;

    expect(tokensCss).toContain(`--agent-column-width: ${agentPagePx.columnWidth}px;`);
    // The gaps are drawn through these variables, named in DESIGN.md.
    for (const [name, value] of [
      ["--agent-header-gap", agentPagePx.headerGap],
      ["--agent-suggestions-gap", agentPagePx.suggestionsGap],
      ["--agent-bottom", agentPagePx.bottom],
    ] as const) {
      expect(tokensCss).toContain(`${name}: ${value}px;`);
      expect(section).toMatch(
        new RegExp(`\`${value}px\`[^(]*\\(\`${escapeRegExp(name)}\`\\)`, "u"),
      );
    }
    expect(section).toContain(
      `at most \`${agentPagePx.columnWidth}px\` wide (\`--agent-column-width\`)`,
    );
    expect(composer.textInsetX).toBeGreaterThan(composer.padding);
    expect(section).toContain(
      `\`${radiiPx.prompt}px\` corners (\`rounded-prompt\`), a \`1px\` \`--hairline\` border, \`--card\` fill and \`--shadow-panel\`, at least \`${composer.minHeight}px\` tall, padded \`${composer.padding}px\``,
    );
    expect(section).toContain(
      `starts \`${composer.textInsetX}px\` from the card's side (\`${composer.textInsetX - composer.padding}px\` inside the padding)`,
    );
    expect(section).toContain(`on a \`${composer.lineHeight}px\` line`);
    expect(section).toContain(`the \`${composer.sendButton}px\` round send button`);
    expect(composer.sendButton).toBe(detailPagePx.sendButton);
    expect(section).toContain(
      `a \`${composer.pill}px\` pill padded \`0 ${composer.pillPaddingX}px\``,
    );
    expect(section).toContain(`its \`${composer.pillIcon}px\` icon`);
    expect(section).toContain(`sit \`${agentPagePx.headerGap}px\` above the card`);
    expect(section).toContain(`start \`${agentPagePx.suggestionsGap}px\` under it`);
    expect(suggestion.row).toBe(workspaceGeometryPx.rowHeight);
    expect(section).toContain(
      `a \`${suggestion.row}px\` ghost row (padding \`6px ${suggestion.paddingX}px\`, \`${suggestion.radius}px\` radius): a \`${suggestion.icon}px\` icon`,
    );
    // The chat list lives in the Agent context's contextual sidebar and keeps its rows.
    expect(agentPagePx.listWidth).toBe(contextSidebarPx.width);
    expect(section).toContain("the Agent context's contextual sidebar");
    expect(section).toContain(
      `\`${workspaceGeometryPx.navItemHeight}px\` rows \`${sidebarPx.rowGap}px\` apart, a \`${sidebarPx.pitch}px\` pitch`,
    );
    expect(agentPagePx.replyLineHeight).toBe(detailPagePx.bodyLineHeight);
    expect(section).toContain(
      `on a \`${agentPagePx.replyLineHeight}px\` line (a detail page's body)`,
    );
    expect(section).toContain(`\`${agentPagePx.bottom}px\` from the panel's bottom`);
    expect(section).toContain(`padded \`${agentPagePx.widgetPadding}px\`, its parts`);
  });

  it("keeps the calendar's geometry in lockstep with DESIGN.md and the shared tokens", () => {
    const section = designDoc.slice(
      designDoc.indexOf("### Calendar"),
      designDoc.indexOf("### Workspace Geometry"),
    );

    // The toolbar is a view-bar line; its segmented items take the toolbar's height.
    expect(calendarPx.toolbarHeight).toBe(workspaceGeometryPx.viewBarHeight);
    expect(segmentedPx.compact).toBe(controlHeightsPx.toolbar);
    expect(calendarPx.event.radius).toBe(segmentedPx.radius);

    for (const phrase of [
      `as tall as it (\`${calendarPx.toolbarHeight}px\``,
      `padded \`0 ${calendarPx.toolbarPaddingX}px\``,
      `At the end, \`${calendarPx.controlGap}px\` apart`,
      `\`${calendarPx.shiftGap}px\` apart, \`28×28\``,
      `\`${calendarPx.weekdayHeight}px\` tall, padded \`0 8px\``,
      `at least \`${calendarPx.gridMinWidth}px\` wide`,
      `at least \`${calendarPx.monthCellMinHeight}px\` tall in a month and \`${calendarPx.weekCellMinHeight}px\` in a week`,
      `at \`${calendarPx.dayInset}px\` from the cell's top and start, in a \`${calendarPx.dayNumber}px\` box`,
      `a list \`${calendarPx.eventsGap}px\` under the number, \`${calendarPx.event.gap}px\` apart, inset \`${calendarPx.eventInset}px\``,
      `a month shows \`${calendarPx.eventsShown.month}\` per day and a week \`${calendarPx.eventsShown.week}\``,
      `a row \`${calendarPx.event.height}px\` tall, \`${calendarPx.event.radius}px\` radius`,
      `padding \`0 ${calendarPx.event.paddingX}px\`, its parts \`${calendarPx.event.innerGap}px\` apart`,
      `\`${calendarPx.event.dot}px\` status dot`,
      `wrapping within \`${calendarPx.tooltipMaxWidth}px\``,
      `\`${calendarPx.more.width}px\` wide, padded \`${calendarPx.more.padding}px\``,
      `scrolling past \`${calendarPx.more.maxHeight}px\``,
      `padded \`${calendarPx.toolbarPaddingY}px\` above and below`,
      `\`${calendarPx.toolbarPaddingY}px\` under the title's`,
      `in a \`${calendarPx.dayNumber}px\` box padded \`0 ${calendarPx.dayNumberPaddingX}px\``,
      `padded \`0 ${calendarPx.more.headingPaddingX}px\`, so it lines up`,
      `\`${calendarPx.more.headingGap}px\` under it every post`,
    ]) {
      expect(section).toContain(phrase);
    }
  });

  it("lays the staff console out on the settings column, with rows on the data list's pitch, as DESIGN.md says", () => {
    const section = designDoc.slice(
      designDoc.indexOf("### Staff console"),
      designDoc.indexOf("### Workspace Geometry"),
    );

    // The console's column is the settings card's, its cards analytics widgets.
    expect(staffConsolePx.column).toBe(settingsPx.card.width);
    expect(section).toContain(`\`${staffConsolePx.column}px\` wide (\`max-w-160\`)`);
    expect(section).toContain(`blocks \`${staffConsolePx.blockGap}px\` apart`);
    expect(section).toContain(`padding \`${analyticsWidgetPx.cardPadding}px\``);
    expect(section).toContain(`one \`${analyticsWidgetPx.headerHeight}px\` line`);
    // A result row is a data list row; with a sub-line, an entity row.
    expect(staffConsolePx.row.height).toBe(workspaceGeometryPx.rowHeight);
    expect(section).toContain(`at least \`${staffConsolePx.row.height}px\` tall`);
    expect(section).toContain(`\`${staffConsolePx.row.twoLineHeight}px\` with a sub-line`);
    expect(section).toContain(
      `padding \`0 ${staffConsolePx.row.paddingEnd}px 0 ${staffConsolePx.row.paddingStart}px\``,
    );
    // Its search row is a toolbar line: the field and the pill are both 28px.
    expect(section).toContain(`\`${staffConsolePx.labelGap}px\` above the row`);
    expect(section).toContain(`\`${staffConsolePx.searchButtonGap}px\` after it`);
    expect(section).toContain(`\`${staffConsolePx.fieldGap}px\` apart`);
    expect(section).toContain(`\`${controlHeightsPx.toolbar}px\` secondary "Search" pill`);
    expect(staffConsolePx.row.twoLineHeight).toBeGreaterThan(staffConsolePx.row.height);
    // A wrapped row keeps its padding; Ban stands further from its neighbours
    // than the row's actions from each other.
    expect(section).toContain(`\`${staffConsolePx.row.paddingY}px\` above and below`);
    expect(section).toContain(`less than \`${staffConsolePx.row.titleMinWidth}px\``);
    expect(section).toContain(`\`${staffConsolePx.row.wrapGap}px\` below`);
    expect(section).toContain(`\`${staffConsolePx.row.dangerGap}px\` after the others`);
    expect(staffConsolePx.row.dangerGap).toBeGreaterThan(staffConsolePx.row.actionGap);
    expect(section).toContain(`\`${staffConsolePx.row.pairGap}px\` apart`);
  });

  it("keeps the sidebar rows and the shell's breakpoint in lockstep with globals.css and DESIGN.md", () => {
    // One row starts a row's height and the gap after the last.
    expect(sidebarPx.pitch).toBe(workspaceGeometryPx.navItemHeight + sidebarPx.rowGap);
    expect(globalsCss).toContain(
      `@custom-variant sidebar (@media (width > ${breakpointsPx.sidebar}px));`,
    );
    // The rows' fill comes at once and fades out as a highlight does.
    const fade = nestedUtility("sidebar-row-fade");
    expect(fade).toContain(
      "transition-duration: var(--speed-control-fade), var(--speed-highlight-out);",
    );
    expect(fade).toContain(
      "transition-duration: var(--speed-control-fade), var(--speed-highlight-in);",
    );

    expect(designDoc).toContain(
      `\`${workspaceGeometryPx.navItemHeight}px\` nav rows \`${sidebarPx.rowGap}px\` apart, so one starts every \`${sidebarPx.pitch}px\` (\`sidebarPx\`), with padding \`0 ${sidebarPx.paddingEnd}px 0 ${sidebarPx.paddingStart}px\`, a \`${sidebarPx.gap}px\` gap`,
    );
    expect(designDoc).toContain(
      `\`${workspaceGeometryPx.navSectionHeight}px\` sentence-case section headings, padded \`0 ${sidebarPx.sectionPaddingX}px\``,
    );
    expect(designDoc).toContain(`\`${sidebarPx.sectionGapAbove}px\` below what comes before them`);
    expect(designDoc).toContain("### Breakpoints");
    expect(designDoc).toContain(`(\`@media (width > ${breakpointsPx.sidebar}px)\`)`);
    expect(designDoc).toContain(`- **Wider than \`${breakpointsPx.sidebar}px\`** (\`sidebar:\`)`);
    expect(designDoc).toContain(`- **\`${breakpointsPx.sidebar}px\` and narrower:**`);
  });

  it("keeps the rail, the contextual sidebar and the bottom tab bar in lockstep with DESIGN.md", () => {
    // The contextual sidebar is the old sidebar's width, --workspace-rail-width.
    expect(contextSidebarPx.width).toBe(workspaceGeometryPx.railWidth);
    // The view bar's narrow variant reads its threshold.
    expect(globalsCss).toContain(
      `@custom-variant bar-narrow (@container view-bar (width < ${viewBarPx.narrowBelow}px));`,
    );
    expect(designDoc).toContain(`a view bar narrower than \`${viewBarPx.narrowBelow}px\``);

    const rail = designDoc.slice(designDoc.indexOf("- **Rail** (`uiRail`"));
    expect(rail).toContain(`\`${railPx.width}px\` wide, full height on the canvas`);
    expect(rail).toContain(
      `the workspace's \`${railPx.switcher.mark}px\` mark (its first letter, \`mini\` at weight \`600\`, white on \`--brand\`, \`6px\` corners) in a \`${railPx.switcher.width}×${railPx.switcher.height}\` button, radius \`${railPx.radius}px\`, \`${railPx.switcher.top}px\` from the top and \`${railPx.inset}px\` from the start`,
    );
    expect(rail).toContain(
      `\`${railPx.item}px\` squares, radius \`${railPx.radius}px\`, \`${railPx.inset}px\` from the start, the first \`${railPx.itemsTop}px\` from the top, then one every \`${railPx.pitch}px\``,
    );
    expect(rail).toContain(`a \`${railPx.icon}px\` icon in \`--ink-tertiary\``);
    expect(rail).toContain(`the last \`${railPx.bottomInset}px\` from the window's bottom`);
    expect(rail).toContain(
      `the person's \`${railPx.account.avatar}px\` avatar in a \`${railPx.account.size}px\` round button`,
    );
    expect(rail).toContain(
      `\`${contextSidebarPx.width}px\` wide, transparent over the canvas, right of the rail`,
    );
    expect(rail).toContain(
      `a \`${contextSidebarPx.header.height}px\` header row \`${contextSidebarPx.header.top}px\` from the top (\`uiContextHeader\`), padded \`0 ${contextSidebarPx.header.paddingEnd}px 0 ${contextSidebarPx.header.paddingStart}px\``,
    );
    expect(rail).toContain(`its \`${contextSidebarPx.header.action}px\` ⋯ menu`);
    expect(rail).toContain(
      `padded \`${contextSidebarPx.body.paddingTop}px ${contextSidebarPx.body.paddingX}px 0\``,
    );
    // The inbox's and the agent's lists in their contexts.
    expect(designDoc).toContain(
      `the rows start \`${contextSidebarPx.listGap}px\` under them (\`contextSidebarPx.listGap\`)`,
    );
    expect(designDoc).toContain(
      `\`${bottomBarPx.height}px\` tall, radius \`${bottomBarPx.radius}px\`, on \`--popover\` with a \`1px\` \`--hairline\` and \`--shadow-overlay\`, \`${bottomBarPx.inset}px\` from the start and from the bottom`,
    );
    expect(designDoc).toContain(
      `padded \`${bottomBarPx.padding}px\`; its items share its width as \`${bottomBarPx.item}px\` pills with a \`${bottomBarPx.icon}px\` icon`,
    );
    expect(designDoc).toContain(
      `\`${bottomBarPx.gap}px\` after the bar, the round \`${bottomBarPx.compose}px\` compose button`,
    );
  });

  it("keeps the settings sidebar's values in lockstep with the main sidebar and DESIGN.md", () => {
    // Its rows are the main sidebar's rows: same height, same pitch.
    expect(settingsSidebarPx.row.icon).toBe(sidebarPx.icon);
    expect(settingsSidebarPx.row.paddingEnd).toBe(sidebarPx.paddingEnd);
    expect(settingsSidebarPx.back.height).toBe(workspaceGeometryPx.navItemHeight);
    expect(settingsSidebarPx.searchHeight).toBe(formControlPx.searchField.height);

    expect(designDoc).toContain(
      `a \`${settingsSidebarPx.back.height}px\` ghost pill (\`rounded-full\`) \`${settingsSidebarPx.back.inset}px\` from the rail's top and start, padded \`0 ${settingsSidebarPx.back.paddingEnd}px 0 ${settingsSidebarPx.back.paddingStart}px\`, a \`${settingsSidebarPx.back.icon}px\` chevron-left, a \`${settingsSidebarPx.back.gap}px\` gap`,
    );
    expect(designDoc).toContain(
      `\`${settingsSidebarPx.searchGap}px\` under the pill, the raised search field`,
    );
    expect(designDoc).toContain(
      `\`${settingsSidebarPx.groupGapAbove}px\` below what comes before it. A heading is a \`${settingsSidebarPx.heading.height}px\` block`,
    );
    expect(designDoc).toContain(`padded \`0 ${settingsSidebarPx.heading.paddingX}px\``);
    expect(designDoc).toContain(
      `padded \`0 ${settingsSidebarPx.row.paddingEnd}px 0 ${settingsSidebarPx.row.paddingStart}px\`, a \`${settingsSidebarPx.row.icon}px\` icon in \`--ink-tertiary\` (\`--foreground\` on the current row), an \`${settingsSidebarPx.row.gap}px\` gap`,
    );
  });

  it("keeps the composer dialog's values in lockstep with tokens.css, globals.css, its view and DESIGN.md", () => {
    const view = readFileSync(
      path.join(import.meta.dirname, "../src/effect/workspace/composer-dialog.ts"),
      "utf-8",
    );
    const step = (px: number) => `${px / 4}`;

    expect(composerDialogPx.width).toBe(750);
    expect(composerDialogPx.headerHeight).toBe(44);
    expect(composerDialogPx.radius).toBe(radiiPx.composer);
    expect(composerDialogPx.topVh + composerDialogPx.bottomClearanceVh).toBe(
      composerDialogPx.maxHeightOffsetVh,
    );

    expect(tokensCss).toContain(`--composer-dialog-width: ${composerDialogPx.width}px;`);
    expect(tokensCss).toContain(`--composer-dialog-top: ${composerDialogPx.topVh}vh;`);
    expect(tokensCss).toContain(
      `--composer-dialog-max-height: calc(100dvh - ${composerDialogPx.maxHeightOffsetVh}vh);`,
    );
    expect(tokensCss).toContain(
      `--composer-dialog-header-height: ${composerDialogPx.headerHeight}px;`,
    );
    expect(tokensCss).toContain(`--radius-composer: ${composerDialogPx.radius}px;`);

    expect(view).toContain(
      `px-${step(composerDialogPx.viewportPaddingX)} pt-(--composer-dialog-top) pb-${step(composerDialogPx.viewportPaddingBottom)}`,
    );
    expect(view).toContain("max-h-(--composer-dialog-max-height)");
    expect(view).toContain("max-w-(--composer-dialog-width)");
    expect(view).toContain("rounded-composer");
    expect(view).toContain("h-(--composer-dialog-header-height)");
    expect(view).toContain(`px-${step(composerDialogPx.headerPaddingX)}`);
    expect(view).toContain(`size-${step(composerDialogPx.headerButton)}`);
    expect(view).toContain(`h-${step(composerDialogPx.pillHeight)}`);

    expect(globalsCss).toContain('[data-slot="composer-dialog-expand"]::after');
    expect(globalsCss).toContain('[data-slot="composer-dialog-close"]::after');
    expect(globalsCss).toContain('[data-slot="composer-dialog"]');

    expect(designDoc).toContain(
      `It is \`${composerDialogPx.width}px\` wide (\`--composer-dialog-width\`)`,
    );
    expect(designDoc).toContain(
      `its top edge at \`${composerDialogPx.topVh}vh\` (\`--composer-dialog-top\``,
    );
    expect(designDoc).toContain(
      `\`${composerDialogPx.headerHeight}px\` tall (\`--composer-dialog-header-height\`)`,
    );
    expect(designDoc).toContain(
      `Radius \`${composerDialogPx.radius}px\` (\`rounded-composer\`, \`radiiPx.composer\`)`,
    );
  });

  it("keeps the settings dialog's values in lockstep with tokens.css, its view and DESIGN.md", () => {
    const view = readFileSync(
      path.join(import.meta.dirname, "../src/effect/workspace/settings-dialog.ts"),
      "utf-8",
    );
    // Tailwind's spacing step is 4px.
    const step = (px: number) => `${px / 4}`;
    const { close, nav } = settingsDialogPx;

    expect(tokensCss).toContain(`--settings-dialog-width: ${settingsDialogPx.width}px;`);
    expect(tokensCss).toContain(`--settings-dialog-height: ${settingsDialogPx.height}px;`);
    expect(tokensCss).toContain(`--settings-dialog-top: ${settingsDialogPx.topVh}vh;`);
    expect(close.size).toBe(controlHeightsPx.toolbar);

    expect(view).toContain(
      `px-${step(settingsDialogPx.viewportMargin)} pt-(--settings-dialog-top)`,
    );
    expect(tokensCss).toContain(
      `--settings-dialog-max-height: calc(100dvh - var(--settings-dialog-top) - ${settingsDialogPx.viewportMargin}px);`,
    );
    expect(view).toContain("max-h-(--settings-dialog-max-height)");
    expect(view).toContain(
      `w-${step(nav.width)} shrink-0 flex-col border-e border-hairline bg-canvas px-${step(nav.paddingX)} pt-${step(nav.paddingTop)}`,
    );
    expect(view).toContain(`max-sm:pt-${step(nav.paddingTopSheet)}`);
    expect(view).toContain(`bg-card pt-${step(settingsDialogPx.contentPaddingTop)}`);
    // The close button is 13px from the dialog's outer edge: 12px inside its
    // 1px border, and 13px in the sheet below sm, which has none.
    expect(view).toContain(
      `"absolute end-${step(close.inset - 1)} top-${step(close.inset - 1)} z-10 max-sm:end-${step(close.inset)} max-sm:top-${step(close.inset)}"`,
    );
    expect(view).toContain(`px-${step(close.inset)} pt-${step(close.inset)} sm:hidden`);

    expect(designDoc).toContain(
      `It is \`${settingsDialogPx.width}px\` wide and \`${settingsDialogPx.height}px\` tall`,
    );
    expect(designDoc).toContain(
      `its top edge at \`${settingsDialogPx.topVh}vh\` (\`--settings-dialog-top\``,
    );
    expect(designDoc).toContain(
      `at most the viewport less \`${settingsDialogPx.viewportMargin}px\` on each side and below`,
    );
    expect(designDoc).toContain(
      `\`${nav.width}px\` wide on \`--canvas\` with a \`1px\` \`--hairline\` on its end edge, padded \`${nav.paddingX}px\` at the sides and \`${nav.paddingTop}px\` above`,
    );
    // A settings page has 40px above its title from sm up (Settings layout).
    expect(designDoc).toContain(
      `padded \`${settingsDialogPx.contentPaddingTop}px\` above the page, so a settings page's title (see "Settings layout") starts \`${settingsDialogPx.contentPaddingTop + 40}px\` below the dialog's top`,
    );
    expect(designDoc).toContain(
      `a \`${close.size}px\` round ghost close button (\`icon-sm\`, a \`16px\` ×) \`${close.inset}px\` from the top and the end`,
    );
    expect(designDoc).toContain(`its search \`${nav.paddingTopSheet}px\` from the top`);
  });

  it("keeps motion timing and easing tokens in lockstep with tokens.css", () => {
    expect(tokensCss).toContain(`--ease-out-quad: ${motionEasing.outQuad};`);
    expect(tokensCss).toContain(`--speed-highlight-in: ${motionMs.highlightIn}ms;`);
    expect(tokensCss).toContain(`--speed-highlight-out: ${motionMs.highlightOut}ms;`);
    expect(tokensCss).toContain(`--speed-quick: ${motionMs.quick}ms;`);
    expect(tokensCss).toContain(`--speed-regular: ${motionMs.regular}ms;`);
    expect(tokensCss).toContain(`--speed-slow: ${motionMs.slow}ms;`);
    expect(tokensCss).toContain(`--speed-dialog: ${motionMs.dialogSurface}ms;`);
    expect(tokensCss).toContain(`--speed-dialog-confirm: ${motionMs.dialogConfirm}ms;`);
    expect(tokensCss).toContain(`--speed-switch-stretch: ${motionMs.switchStretch}ms;`);
    expect(tokensCss).toContain(`--ease-spring: ${motionEasing.spring};`);
    expect(tokensCss).toContain(`--ease-toggle: ${motionEasing.easeOut};`);
    expect(tokensCss).toContain(`--speed-backdrop-in: ${motionMs.backdropIn}ms;`);
    expect(tokensCss).toContain(`--speed-backdrop-out: ${motionMs.backdropOut}ms;`);
    expect(tokensCss).toContain(`--tooltip-delay: ${motionMs.tooltipDelay}ms;`);
    expect(tokensCss).toContain(`--ease-control: ${motionEasing.ease};`);
    expect(tokensCss).toContain(`--speed-control-fade: ${motionMs.controlFade}ms;`);
  });

  it("keeps the loading placeholder's delay and fade in lockstep with tokens.css, globals.css and DESIGN.md", () => {
    expect(tokensCss).toContain(`--skeleton-delay: ${motionMs.skeletonDelay}ms;`);
    expect(themeValue("--animate-skeleton-appear")?.replaceAll(/\s+/g, " ")).toBe(
      "skeleton-appear var(--speed-control-fade) var(--ease-control) var(--skeleton-delay) both",
    );

    const shimmer = nestedUtility("bg-shimmer");
    expect(shimmer).toContain("var(--animate-skeleton-appear),");
    expect(shimmer).toContain("animation-duration: var(--speed-control-fade), 1.6s;");
    expect(shimmer).toContain("animation: skeleton-appear 0s linear var(--skeleton-delay) both;");

    expect(designDoc).toContain(
      `stays invisible for \`${motionMs.skeletonDelay}ms\` (\`--skeleton-delay\`, \`motionMs.skeletonDelay\`), then fades in over \`${motionMs.controlFade}ms\` on plain \`${motionEasing.ease}\` (\`--speed-control-fade\`, \`ease-control\`)`,
    );
    expect(designDoc).toContain(
      `Under reduced motion the skeleton appears at \`${motionMs.skeletonDelay}ms\` with no fade`,
    );
  });

  it("keeps menu, select and command palette geometry in lockstep with tokens.css", () => {
    expect(tokensCss).toContain(`--menu-section-gap: ${menuPx.sectionGap}px;`);
    expect(tokensCss).toContain(`--select-extra-width: ${selectPx.extraWidth}px;`);
    expect(tokensCss).toContain(`--command-palette-top: ${commandPalettePx.topVh}vh;`);
    expect(tokensCss).toContain(`--command-palette-max-height: ${commandPalettePx.maxHeight}px;`);
    expect(globalsCss).toContain("var(--menu-section-gap)");
    expect(globalsCss).toContain("var(--select-extra-width)");
    expect(globalsCss).toContain("var(--command-palette-top)");
    expect(globalsCss).toContain("var(--command-palette-max-height)");
  });

  it("builds the spring easing from a critically damped spring that passes half its travel near 26% of the duration", () => {
    const stops = /^linear\((.*)\)$/.exec(motionEasing.spring)?.[1]?.split(", ").map(Number) ?? [];

    expect(motionEasing.spring).toBe(springLinear(springEasingParams));
    expect(stops).toHaveLength(springEasingParams.stops);
    expect(stops[0]).toBe(0);
    expect(stops.at(-1)).toBe(1);
    for (const [index, value] of stops.entries()) {
      expect(value).toBeGreaterThanOrEqual(stops[index - 1] ?? 0);
    }

    const after = stops.findIndex((value) => value >= 0.5);
    const before = stops[after - 1] ?? 0;
    const at = stops[after] ?? 1;
    const half = (after - 1 + (0.5 - before) / (at - before)) / (stops.length - 1);

    expect(half).toBeGreaterThan(0.24);
    expect(half).toBeLessThan(0.28);
  });

  it("fades dialogs and their backdrop on the spring with no scale, and not at all under reduced motion", () => {
    const motion = nestedUtility("overlay-motion");
    const backdrop = nestedUtility("modal-backdrop");

    expect(motion).toContain("transition-property: opacity;");
    expect(motion).toContain("transition-duration: var(--speed-dialog-confirm);");
    expect(motion).toContain("transition-timing-function: var(--ease-spring);");
    expect(motion).toContain("transition-duration: var(--speed-dialog);");
    expect(motion).not.toContain("scale");
    expect(backdrop).toContain("background-color: var(--backdrop-modal);");
    expect(backdrop).toContain("opacity: var(--backdrop-modal-opacity);");
    expect(backdrop).toContain("transition-timing-function: var(--ease-spring);");
    expect(backdrop).toContain("transition-duration: var(--speed-backdrop-in);");
    expect(backdrop).toContain("transition-duration: var(--speed-backdrop-out);");
    expect(backdrop).not.toContain("blur");
    for (const block of [motion, backdrop]) {
      expect(block).toMatch(/prefers-reduced-motion: reduce\) \{\s+transition-property: none;/);
    }
    expect(nestedUtility("switch-thumb")).toMatch(
      /prefers-reduced-motion: reduce\) \{\s+&,\s+&\[data-checked\] \{\s+transition: none;/,
    );
  });

  it("keeps dialog and toast geometry in lockstep with tokens.css", () => {
    expect(tokensCss).toContain(`--dialog-width: ${dialogPx.width}px;`);
    expect(tokensCss).toContain(`--dialog-top: ${dialogPx.topVh}vh;`);
    expect(tokensCss).toContain(`--toast-width: ${toastPx.width}px;`);
    expect(tokensCss).toContain(`--toast-inset: ${toastPx.inset}px;`);
    expect(tokensCss).toContain(`--toast-raised-bottom: ${toastPx.raisedBottom}px;`);
    // A one-line toast: its padding and a line as tall as its 16px icon, and the border.
    expect(toastPx.padding * 2 + toastPx.icon + 2).toBe(toastPx.minHeight);
    expect(toastPx.radius).toBe(radiiPx.overlay);
  });

  it("keeps the keyboard shortcuts sheet and the palette's scope chip in lockstep with tokens.css, their source and DESIGN.md", () => {
    const sheet = readFileSync(
      path.join(import.meta.dirname, "../src/effect/keyboard/shortcut-sheet.ts"),
      "utf-8",
    );
    const command = readFileSync(
      path.join(import.meta.dirname, "../src/effect/overlays/command.ts"),
      "utf-8",
    );
    const primitives = readFileSync(
      path.join(import.meta.dirname, "../src/effect/primitives.ts"),
      "utf-8",
    );
    // Tailwind's spacing step is 4px.
    const step = (px: number) => `${px / 4}`;
    const { search } = shortcutSheetPx;

    expect(tokensCss).toContain(`--shortcut-sheet-width: ${shortcutSheetPx.width}px;`);
    expect(tokensCss).toContain(`--shortcut-sheet-inset: ${shortcutSheetPx.inset}px;`);
    expect(tokensCss).toContain(
      `--shortcut-sheet-drawer-max-height: ${shortcutSheetPx.drawerMaxHeightDvh}dvh;`,
    );
    // Below sm the content is padded as uiDrawer's, from sm up as measured.
    expect(sheet).toContain(
      `px-${step(shortcutSheetPx.drawerPadding)} pt-${step(shortcutSheetPx.drawerPadding)} sm:px-${step(shortcutSheetPx.paddingX)} sm:pt-${step(shortcutSheetPx.paddingY)}`,
    );
    expect(sheet).toContain(
      `pb-${step(shortcutSheetPx.drawerPadding)} sm:px-${step(shortcutSheetPx.paddingX)} sm:pb-${step(shortcutSheetPx.paddingY)}`,
    );
    expect(sheet).toContain(`gap-${step(shortcutSheetPx.searchGap)}`);
    expect(sheet).toContain(`.class("pt-${step(shortcutSheetPx.sectionGap)}")`);
    expect(sheet).toContain(`h-${step(shortcutSheetPx.headingToRow)} text-ui font-medium`);
    expect(sheet).toContain(`h-${step(shortcutSheetPx.row)} items-center`);
    // The close button is the 28px icon-sm, centred on the title's 23px line.
    expect(controlHeightsPx.toolbar).toBe(shortcutSheetPx.close);
    expect(sheet).toContain(
      `top-[${shortcutSheetPx.drawerPadding + (dialogPx.title.lineHeight - shortcutSheetPx.close) / 2}px] sm:end-${step(shortcutSheetPx.paddingX)} sm:top-[${shortcutSheetPx.paddingY + (dialogPx.title.lineHeight - shortcutSheetPx.close) / 2}px]`,
    );
    expect(primitives).toContain(
      `h-${step(search.height)} w-full min-w-0 rounded-full py-${step(search.paddingY)} pr-${step(search.paddingEnd)} pl-${step(search.paddingStart)}`,
    );
    expect(command).toContain(
      `h-${step(commandScopeChipPx.height)} shrink-0 items-center rounded-full bg-control-pressed px-${step(commandScopeChipPx.paddingX)}`,
    );

    expect(designDoc).toContain(
      `\`${shortcutSheetPx.width}px\` wide (\`--shortcut-sheet-width\`), \`${shortcutSheetPx.inset}px\` from the viewport's top, end and bottom (\`--shortcut-sheet-inset\`)`,
    );
    expect(designDoc).toContain(
      `at most \`${shortcutSheetPx.drawerMaxHeightDvh}dvh\` tall (\`--shortcut-sheet-drawer-max-height\`)`,
    );
    expect(designDoc).toContain(
      `padded \`${shortcutSheetPx.paddingX}px\` inside its border on each side and at the top and bottom (\`${shortcutSheetPx.paddingX + 1}px\` from its outer edge), \`${shortcutSheetPx.drawerPadding}px\` as a bottom drawer`,
    );
    expect(designDoc).toContain(
      `\`${shortcutSheetPx.searchGap}px\` below it the large search field`,
    );
    expect(designDoc).toContain(`one row each \`${shortcutSheetPx.row}px\` tall`);
    expect(designDoc).toContain(
      `a \`${search.height}px\` pill, padding \`${search.paddingY}px ${search.paddingEnd}px ${search.paddingY}px ${search.paddingStart}px\`, its \`${search.icon}px\` icon`,
    );
    expect(designDoc).toContain(
      `a \`${commandScopeChipPx.height}px\` pill (\`commandScopeChipPx\`), padding \`0 ${commandScopeChipPx.paddingX}px\``,
    );
  });

  it("fits the switch thumb and its travel inside the track", () => {
    for (const geometry of [togglePx.switch, togglePx.switchSmall]) {
      expect(geometry.height - geometry.inset * 2).toBe(geometry.thumb);
      expect(geometry.width - geometry.inset * 2 - geometry.thumb).toBe(geometry.travel);
    }

    const track = nestedUtility("switch-track");

    expect(track).toContain(`--switch-inset: ${togglePx.switch.inset}px;`);
    expect(track).toContain(`--switch-travel: ${togglePx.switch.travel}px;`);
    expect(track).toContain(`--switch-inset: ${togglePx.switchSmall.inset}px;`);
    expect(track).toContain(`--switch-travel: ${togglePx.switchSmall.travel}px;`);
    expect(togglePx.checkbox.radius).toBe(radiiPx.keycap);
  });

  it("sizes data list rows and group headers from dataListPx, in lockstep with globals.css and DESIGN.md", () => {
    const dataList = readFileSync(
      path.join(import.meta.dirname, "../src/effect/workspace/data-list.ts"),
      "utf-8",
    );
    const step = (px: number) => `${px / 4}`;
    // One Tailwind class derived from a token, standing alone in a class list.
    const hasClass = (name: string) =>
      new RegExp(`(?<![\\w.-])${escapeRegExp(name)}(?![\\w.-])`).test(dataList);
    const { groupHeader } = dataListPx;

    for (const name of [
      `h-${step(workspaceGeometryPx.rowHeight)}`,
      `gap-${step(dataListPx.gap)}`,
      `px-${step(dataListPx.paddingX)}`,
      `size-${step(dataListPx.stateIcon)}`,
      "w-(--workspace-row-id-width)",
      `min-w-${step(dataListPx.dateColumnMin)}`,
      `gap-${step(tagPillPx.groupGap)}`,
      `h-${step(groupHeader.height)}`,
      `gap-${step(groupHeader.gap)}`,
      `px-${step(groupHeader.paddingEnd)}`,
      "mx-(--workspace-row-inset)",
      `size-${step(groupHeader.chevronHit)}`,
      `size-${step(groupHeader.chevronIcon)}`,
      `size-${step(groupHeader.createButton)}`,
    ]) {
      expect(hasClass(name), name).toBe(true);
    }

    expect(tokensCss).toContain(`--workspace-row-id-width: ${dataListPx.idColumnCh}ch;`);
    expect(tokensCss).toContain(`--workspace-group-gap: ${dataListPx.groupGap}px;`);
    expect(tokensCss).toContain(
      `--selection-bar-clearance: ${dataListPx.selectionBarClearance.fine}px;`,
    );
    expect(globalsCss).toContain(
      `--selection-bar-clearance: ${dataListPx.selectionBarClearance.coarse}px;`,
    );
    expect(globalsCss).toContain("margin-top: var(--workspace-group-gap);");
    expect(globalsCss).toContain("scroll-padding-bottom: var(--selection-bar-clearance);");

    // The group header: as tall as the token, inset like the rows' highlight;
    // its coarse hit areas stay inside it.
    expect(groupHeader.height).toBe(workspaceGeometryPx.groupHeaderHeight);
    expect(groupHeader.paddingStart).toBe(groupHeader.paddingEnd);
    expect(globalsCss).toContain("height: var(--workspace-group-header-height);");

    // The highlight is the row's ::before, inset by the row inset, its
    // states on the highlight speeds and the ring tokens; only the active row
    // draws the cursor's ring.
    const row = nestedUtility("list-row");
    expect(row).toContain("inset: 0 var(--workspace-row-inset);");
    expect(row).toContain("var(--radius-highlight)");
    expect(row).toContain("var(--speed-highlight-out)");
    expect(row).toContain("var(--speed-highlight-in)");
    expect(row).toContain(`inset 0 0 0 ${dataListPx.ring}px var(--workspace-row-cursor-ring)`);
    expect(row).toContain(`inset 0 0 0 ${dataListPx.ring}px var(--workspace-row-selected-ring)`);
    expect(tokensCss).toContain("--workspace-row-cursor-ring: var(--brand-focus);");

    expect(designDoc).toContain(
      `\`${workspaceGeometryPx.rowHeight}px\` tall and edge to edge, so one starts every \`${workspaceGeometryPx.rowHeight}px\``,
    );
    expect(designDoc).toContain(
      `The columns start \`${dataListPx.paddingX}px\` in and sit \`${dataListPx.gap}px\` apart`,
    );
    expect(designDoc).toContain(`in a \`${dataListPx.idColumnCh}ch\` column`);
    expect(designDoc).toContain(
      `right-aligned in a column as wide as the date and at least \`${dataListPx.dateColumnMin}px\``,
    );
    expect(designDoc).toContain(
      `inset \`0 ${workspaceGeometryPx.rowInset}px\` (\`--workspace-row-inset\`)`,
    );
    expect(designDoc).toContain(
      `\`${groupHeader.height}px\` (\`--workspace-group-header-height\`), inset \`${workspaceGeometryPx.rowInset}px\` from the panel's edges`,
    );
    expect(designDoc).toContain(
      `padding \`0 ${groupHeader.paddingEnd}px\`, its parts \`${groupHeader.gap}px\` apart: a collapse chevron (a \`${groupHeader.chevronHit}px\` button with a \`${groupHeader.chevronIcon}px\` icon`,
    );
    expect(designDoc).toContain(`a \`${groupHeader.createButton}px\` round "+" icon button`);
    expect(designDoc).toContain(
      `Groups sit \`${dataListPx.groupGap}px\` apart (\`--workspace-group-gap\`)`,
    );
    expect(designDoc).toContain(
      `\`${dataListPx.selectionBarClearance.fine}px\` of scroll padding at the bottom (\`--selection-bar-clearance\`; \`${dataListPx.selectionBarClearance.coarse}px\` on coarse pointers`,
    );
  });

  it("sizes the rows that open an item and the comment rows from the tokens, in lockstep with DESIGN.md", () => {
    const read = (file: string) =>
      readFileSync(path.join(import.meta.dirname, `../src/effect/${file}`), "utf-8");
    const dataList = read("workspace/data-list.ts");
    const detailPage = read("workspace/detail-page.ts");
    const step = (px: number) => `${px / 4}`;
    const { entityRow } = dataListPx;
    const { commentRow } = detailPagePx;

    // The dot is centred in its column after the highlight's inset, and a
    // link row's leading slot starts after the column.
    expect(dataList).toContain(
      `left-${step(workspaceGeometryPx.rowInset + entityRow.markerColumn / 2)} size-${step(entityRow.marker)}`,
    );
    expect(entityRow.linkPaddingStart).toBe(workspaceGeometryPx.rowInset + entityRow.markerColumn);
    expect(dataList).toContain(
      `"h-${step(entityRow.height)} pr-${step(entityRow.paddingEnd)} pl-${step(entityRow.linkPaddingStart)}"`,
    );
    // The keyboard's modality alone never rings a link row: only its focus does.
    const row = nestedUtility("list-row");
    expect(row).toContain('[data-modality="keyboard"] &[data-active="true"]:not(a)::before');
    expect(row).not.toMatch(/\[data-modality="keyboard"\] &\[data-active="true"\]::before/u);
    expect(dataList).toContain(
      `h-${step(entityRow.countPill.height)} min-w-${step(entityRow.countPill.height)}`,
    );
    expect(dataList).toContain(`px-${step(entityRow.countPill.paddingX)} text-micro`);

    // A comment row's padding reaches past the column by as much, so its text keeps the edge.
    expect(detailPage).toContain(
      `-mx-${step(commentRow.paddingX)} flex min-w-0 flex-col gap-${step(commentRow.gap)} rounded-highlight px-${step(commentRow.paddingX)} py-${step(commentRow.paddingY)}`,
    );

    expect(designDoc).toContain(
      `A \`${entityRow.marker}px\` \`--brand\` dot sits centred in a \`${entityRow.markerColumn}px\` dot column after the highlight's \`${workspaceGeometryPx.rowInset}px\` inset, so the row's start padding is \`${entityRow.linkPaddingStart}px\``,
    );
    expect(designDoc).toContain(
      `\`${entityRow.countPill.height}px\` tall, at least \`${entityRow.countPill.height}px\` wide, padding \`0 ${entityRow.countPill.paddingX}px\``,
    );
    expect(designDoc).toContain(
      `the row padded \`${commentRow.paddingY}px ${commentRow.paddingX}px\` with \`8px\` corners (\`rounded-highlight\`), reaching \`${commentRow.paddingX}px\` past the column`,
    );
    expect(designDoc).toContain(`rows sit \`${commentRow.gap}px\` apart`);
    expect(designDoc).toContain(
      `padded \`${detailPagePx.sentReplyPadding}px\` after it: "Reply sent from Peal`,
    );
    expect(designDoc).toContain(
      `a \`1px\` \`--hairline\` at the avatar's centre (\`${detailPagePx.answersRule}px\` in), padded \`${detailPagePx.answersPadding}px\` after it`,
    );
    expect(detailPagePx.answersRule * 2).toBe(detailPagePx.commentAvatar);
  });

  it("sizes entity rows, their column header and row menu, and the row action pill from the tokens, in lockstep with the CSS and DESIGN.md", () => {
    const read = (file: string) =>
      readFileSync(path.join(import.meta.dirname, `../src/effect/${file}`), "utf-8");
    const dataList = read("workspace/data-list.ts");
    const primitives = read("primitives.ts");
    const step = (px: number) => `${px / 4}`;
    const has = (source: string, name: string) =>
      new RegExp(`(?<![\\w.-])${escapeRegExp(name)}(?![\\w.-])`).test(source);
    const { entityRow } = dataListPx;
    const { rowButton } = formControlPx;

    for (const name of [
      `h-${step(entityRow.height)}`,
      `pl-${step(entityRow.paddingStart)}`,
      `pr-${step(entityRow.paddingEnd)}`,
      `size-${step(entityRow.leadingSlot)}`,
      `size-${step(entityRow.statusDot)}`,
      `gap-${step(entityRow.statusGap)}`,
      `h-${step(entityRow.columnHeaderHeight)}`,
      `size-${step(entityRow.menuButton)}`,
      "w-(--workspace-row-status-width)",
      "w-(--workspace-row-date-width)",
      "columns-wide:flex",
    ]) {
      expect(has(dataList, name), name).toBe(true);
    }

    // The leading icon is centred in its slot, the menu's icon fills its button's middle.
    expect(entityRow.leadingIcon).toBeLessThan(entityRow.leadingSlot);
    expect(entityRow.menuIcon).toBeLessThan(entityRow.menuButton);
    // The row keeps the row menu's 44px touch target inside it.
    expect(entityRow.height).toBeGreaterThanOrEqual(44);

    expect(tokensCss).toContain(`--workspace-row-status-width: ${entityRow.statusColumnCh}ch;`);
    expect(tokensCss).toContain(`--workspace-row-date-width: ${entityRow.dateColumnCh}ch;`);
    expect(globalsCss).toContain(
      `@custom-variant columns-wide (@container data-columns (width > ${entityRow.narrowPanel}px));`,
    );

    // The row menu shows under the pointer, with focus in the row or its menu
    // open, and always on coarse pointers; it fades on the control fade.
    const row = nestedUtility("list-row");
    expect(row).toContain('[data-slot="data-row-menu"]');
    expect(row).toContain("transition: opacity var(--speed-control-fade) var(--ease-control);");

    // The 2xs size's whole class list, from the tokens: height, gap, pill,
    // padding (less before the icon), mini text at 500 and the icon's size.
    expect(primitives).toContain(
      `"2xs":\n    "h-${step(rowButton.height)} gap-${step(rowButton.gap)} rounded-full px-${step(rowButton.paddingEnd)} text-ui-xs font-medium has-[>svg:first-child]:pl-${step(rowButton.paddingStart)} [&_svg:not([class*='size-'])]:size-${step(rowButton.icon)}"`,
    );
    // An entity row's height and padding, and its column header's, as one
    // class list each; the picture is the 24px avatar, as wide as the slot.
    expect(dataList).toContain(
      `"h-${step(entityRow.height)} pr-${step(entityRow.paddingEnd)} pl-${step(entityRow.paddingStart)}"`,
    );
    expect(dataList).toContain(
      `h-${step(entityRow.columnHeaderHeight)} shrink-0 items-center gap-${step(dataListPx.gap)} pr-${step(entityRow.paddingEnd)} pl-${step(entityRow.paddingStart)}`,
    );
    expect(avatarPx.sm).toBe(entityRow.leadingSlot);

    // On coarse pointers the row menu always shows, and the column header
    // keeps it as much room as its 44px button.
    expect(row).toMatch(
      /@media \(pointer: coarse\) \{\s*& \[data-slot="data-row-menu"\] \{\s*opacity: 1;/u,
    );
    expect(globalsCss).toMatch(
      /@media \(pointer: coarse\) \{\s*\[data-slot="data-column-menu"\] \{\s*min-width: 2\.75rem;/u,
    );
    expect(globalsCss).toContain('[data-slot="icon-menu-trigger"],');

    expect(designDoc).toContain(
      `\`${entityRow.height}px\` tall and edge to edge, padding \`0 ${entityRow.paddingEnd}px 0 ${entityRow.paddingStart}px\`, two lines: in a \`${entityRow.leadingSlot}px\` leading slot the entity's picture, a \`${avatarPx.sm}px\` avatar`,
    );
    expect(designDoc).toContain(`its \`${entityRow.leadingIcon}px\` icon centred in its place`);
    expect(designDoc).toContain(
      `a status column \`${entityRow.statusColumnCh}ch\` wide in \`mini\``,
    );
    expect(designDoc).toContain(
      `a \`${entityRow.statusDot}px\` status dot \`${entityRow.statusGap}px\` before its label`,
    );
    expect(designDoc).toContain(`the date column, \`${entityRow.dateColumnCh}ch\` wide`);
    expect(designDoc).toContain(
      `a \`${entityRow.menuButton}px\` ghost pill with a \`${entityRow.menuIcon}px\` "⋯" icon`,
    );
    expect(designDoc).toContain(
      `\`${entityRow.columnHeaderHeight}px\` tall above the list, padding \`0 ${entityRow.paddingEnd}px 0 ${entityRow.paddingStart}px\``,
    );
    expect(designDoc).toContain(
      `at \`${entityRow.narrowPanel}px\` and narrower the header and the date column hide`,
    );
    expect(designDoc).toContain(
      `Size \`2xs\` is a row's action (\`formControlPx.rowButton\`): \`${rowButton.height}px\` tall with padding \`0 ${rowButton.paddingEnd}px\` (\`${rowButton.paddingStart}px\` before a leading icon), a \`${rowButton.gap}px\` gap, \`mini\` text and a \`${rowButton.icon}px\` icon`,
    );
  });

  it("draws a data row's cursor ring on the active row only, so it marks the row x and o act on", () => {
    // Every rule of `list-row` that draws the cursor's ring: each of its
    // selectors must need the active row (INTERACTIONS.md, Posts List). A
    // focused row the pointer has since left (another row is active) draws
    // none.
    const row = nestedUtility("list-row");
    const ringRules = [...row.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].filter(([, , body]) =>
      body?.includes("var(--workspace-row-cursor-ring)"),
    );

    expect(ringRules.length).toBeGreaterThan(0);
    for (const [, selectors] of ringRules) {
      for (const selector of (selectors ?? "").split(",")) {
        expect(selector.trim(), selector).toContain('[data-active="true"]');
      }
    }
  });

  it("insets the overlay row highlight by the menu inset and fades it on the highlight speeds", () => {
    expect(tokensCss).toContain(`--overlay-row-inset: 0 ${menuPx.highlightInset}px;`);

    const row = /@utility overlay-row \{([\s\S]*?)\n\}/.exec(globalsCss)?.[1] ?? "";
    expect(row).toContain("var(--overlay-row-inset)");
    expect(row).toContain("var(--radius-highlight)");
    expect(row).toContain("var(--speed-highlight-out)");
    expect(row).toContain("var(--speed-highlight-in)");
    expect(utilityBlock("ease-control")).toContain("var(--ease-control)");
  });

  it("keeps semantic radii, overlay placement, and keycap tokens in lockstep with tokens.css", () => {
    const expectedVars: ReadonlyArray<readonly [string, string]> = [
      ["--radius-keycap", `${radiiPx.keycap}px`],
      ["--radius-highlight", `${radiiPx.highlight}px`],
      ["--radius-overlay", `${radiiPx.overlay}px`],
      ["--radius-composer", `${radiiPx.composer}px`],
      ["--radius-prompt", `${radiiPx.prompt}px`],
      ["--overlay-popover-offset", `${overlayPlacementPx.popoverOffset}px`],
      ["--overlay-tooltip-offset", `${overlayPlacementPx.tooltipOffset}px`],
      ["--keycap-height", `${keycapPx.height}px`],
      ["--keycap-compact-height", `${keycapPx.compact.height}px`],
    ];

    for (const [name, value] of expectedVars) {
      expect(tokensCss).toContain(`${name}: ${value};`);
    }

    expect(keycapPx.radius).toBe(radiiPx.keycap);
    expect(keycapPx.compact.radius).toBe(radiiPx.xs);
    expect(keycapPx.fontSize).toBe(typeScalePx.mini.size);
    expect(keycapPx.fontWeight).toBe(fontWeights.normal);

    for (const name of ["keycap", "highlight", "overlay", "composer", "prompt"]) {
      expect(globalsCss).toContain(`--radius-${name}: var(--radius-${name});`);
    }
  });

  it("sizes a tooltip with keys by its compact keycaps", () => {
    // The keycap is taller than the label's line, so it sets the height:
    // padding, keycap, padding and the 1px border above and below.
    expect(keycapPx.compact.height).toBeGreaterThan(tooltipPx.lineHeight);
    expect(tooltipPx.paddingY * 2 + keycapPx.compact.height + keycapPx.border * 2).toBeCloseTo(
      tooltipPx.heightWithKeys,
    );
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
    const splitPane = readFileSync(
      path.join(import.meta.dirname, "../src/effect/workspace/split-pane.ts"),
      "utf-8",
    );

    expect(primitives).toContain("max-w-160");
    expect(primitives).toContain("h-5 w-7.5");
    expect(primitives).toContain("h-3.5 w-5.5");
    expect(tokensCss).toContain(`--command-palette-width: ${commandPalettePx.width}px;`);
    expect(tokensCss).toContain(`--command-palette-row-height: ${commandPalettePx.row}px;`);
    expect(command).toContain("(--command-palette-width)");
    expect(command).toContain("(--command-palette-row-height)");
    expect(globalsCss).toContain("@utility ease-ui");
    expect(splitPane).toContain("md:w-100");
  });

  it("fits form control content inside the measured boxes", () => {
    const { iconButton, inlineLink, input, searchField, selectTrigger, toolbarButton } =
      formControlPx;

    // The toolbar size is one height for text buttons, icon buttons and the search field.
    expect(toolbarButton.height).toBe(controlHeightsPx.toolbar);
    expect(iconButton.height).toBe(controlHeightsPx.toolbar);
    expect(searchField.height).toBe(controlHeightsPx.toolbar);
    expect(formControlPx.button.height).toBe(controlHeightsPx.control);
    expect(input.height).toBe(controlHeightsPx.control);
    expect(selectTrigger.height).toBe(controlHeightsPx.small);

    // A leading icon gets less padding than a label does.
    expect(toolbarButton.paddingStart).toBeLessThan(toolbarButton.paddingEnd);

    // The inline link is its mini line plus its padding.
    expect(typeScalePx.mini.lineHeight + inlineLink.paddingY * 2).toBeCloseTo(16.5);
    expect(inlineLink.radius).toBe(radiiPx.md);

    // An input's text line, padding and border fit its height.
    expect(
      typeScalePx.small.lineHeight + input.paddingY * 2 + input.border * 2,
    ).toBeLessThanOrEqual(input.height);

    // The search icon and the chevron sit inside the padding they reserve.
    expect(searchField.iconStart + searchField.icon).toBeLessThan(searchField.paddingStart);
    expect(selectTrigger.chevronEnd + selectTrigger.chevron).toBeLessThan(selectTrigger.paddingEnd);
  });

  it("sizes the signed-out pages' column and controls as DESIGN.md says", () => {
    const { largeButton, largeInput } = formControlPx;
    const section = designDoc.slice(
      designDoc.indexOf("### Signed-out pages"),
      designDoc.indexOf("### Workspace Geometry"),
    );

    // Every control is one touch target tall, and one starts every pitch.
    expect(largeButton.height).toBe(controlHeightsPx.touchMin);
    expect(largeInput.height).toBe(controlHeightsPx.touchMin);
    expect(signedOutPx.controlPitch).toBe(largeInput.height + signedOutPx.controlGap);
    // A field's text line fits its box with no vertical padding.
    expect(typeScalePx.small.lineHeight + largeInput.border * 2).toBeLessThan(largeInput.height);
    // The field's radius is the card's (`rounded-card`), between a control's and an overlay's.
    expect(largeInput.radius).toBeGreaterThan(radiiPx.md);
    expect(largeInput.radius).toBeLessThan(radiiPx.overlay);

    expect(section).toContain(`one column \`${signedOutPx.column}px\` wide`);
    expect(section).toContain(`\`${signedOutPx.inset}px\` on each side`);
    expect(section).toContain(`Peal's mark, \`${signedOutPx.mark}px\` square`);
    expect(section).toContain(`\`${signedOutPx.markGap}px\` under it`);
    expect(section).toContain(`\`${signedOutPx.contentGap}px\` under the title`);
    expect(section).toContain(
      `\`${largeInput.height}px\` tall and full width, \`${signedOutPx.controlGap}px\` apart, so one starts every \`${signedOutPx.controlPitch}px\``,
    );
    expect(section).toContain(`\`${signedOutPx.labelGap}px\` above the input`);
    expect(section).toContain(
      `\`${largeInput.height}px\` tall with a \`${largeInput.radius}px\` radius (\`rounded-card\`), padding \`0 ${largeInput.paddingX}px\``,
    );
    expect(section).toContain(
      `padding \`0 ${largeButton.paddingX}px\`, a \`${largeButton.gap}px\` gap`,
    );
    expect(section).toContain(`\`${signedOutPx.footerGap}px\` under the last control`);

    // A list or a document takes the settings card's width, and a partner's
    // logo stands in the mark's height.
    expect(signedOutPx.documentColumn).toBe(settingsPx.card.width);
    expect(section).toContain(`\`${signedOutPx.documentColumn}px\` column`);
    expect(section).toContain(
      `\`${signedOutPx.mark}px\` tall and at most \`${signedOutPx.brandLogoMaxWidth}px\` wide`,
    );
    const { brandAccent } = signedOutPx;
    expect(section).toContain(
      `\`${brandAccent.height}px\` × \`${brandAccent.width}px\` pill \`${brandAccent.gap}px\` above it`,
    );
  });

  it("sizes the settings layout from its rows", () => {
    const { card, columnWidth, row } = settingsPx;

    // The card reaches one row padding past the column on each side, so the
    // headings in the column line up with the row labels.
    expect(card.width - columnWidth).toBe(row.padding * 2);
    expect(row.dividerInset).toBe(row.padding);
    expect(card.radius).toBe(10);

    // A two-line row: padding, the small label, a 2px gap, the mini description.
    const twoLines =
      row.padding * 2 + typeScalePx.small.lineHeight + 2 + typeScalePx.mini.lineHeight;
    expect(Math.round(twoLines)).toBe(row.minHeight);
    expect(row.minHeightSingleLine).toBeLessThan(row.minHeight);

    // A 32px control fits a single-line row's padding.
    expect(controlHeightsPx.control + row.padding * 2).toBeGreaterThanOrEqual(
      row.minHeightSingleLine,
    );
    expect(settingsPx.titleHeight).toBe(controlHeightsPx.control);
    expect(typeScalePx.title2.lineHeight).toBeLessThanOrEqual(settingsPx.titleHeight);
  });

  it("sets a row side by side only when its label keeps room beside a field and a button", () => {
    const { inputWidth, row, rowBreakpoint } = settingsPx;
    // Tailwind's @lg container query is 32rem.
    expect(rowBreakpoint).toBe(32 * 16);

    // A 256px field, an 8px gap and a ~100px button beside the label still
    // leave it over 100px, two lines for a long French label at most.
    const besideControls = rowBreakpoint - row.padding * 2 - row.gap - inputWidth - 8 - 100;
    expect(besideControls).toBeGreaterThanOrEqual(100);
    expect(rowBreakpoint).toBeLessThanOrEqual(settingsPx.card.width);
  });

  it("divides settings rows with a 1px hairline inset by the row padding", () => {
    const divider = /@utility divide-row-inset \{([\s\S]*?)\n\}/.exec(globalsCss)?.[1] ?? "";

    expect(divider).toContain(":not(:last-child)::after");
    expect(divider).toContain("height: 1px;");
    expect(divider).toContain("var(--hairline)");
    expect(divider).toContain(`left: ${settingsPx.row.dividerInset / 16}rem;`);
    expect(divider).toContain(`right: ${settingsPx.row.dividerInset / 16}rem;`);
    expect(globalsCss).toContain("--color-input-hover: var(--input-hover);");

    for (const name of ["control-ring", "control-ring-pressed", "settings-card"]) {
      expect(globalsCss).toContain(`--shadow-${name}: var(--shadow-${name});`);
    }
  });

  it("documents form controls and the settings layout in DESIGN.md", () => {
    const { button, input, searchField, selectTrigger, toolbarButton } = formControlPx;

    expect(designDoc).toContain(
      `The default size is \`${button.height}px\` tall with padding \`0 ${button.paddingX}px\`, a \`${button.gap}px\` gap`,
    );
    expect(designDoc).toContain(
      `\`${toolbarButton.height}px\` tall with padding \`0 ${toolbarButton.paddingEnd}px\` (\`${toolbarButton.paddingStart}px\` before a leading icon)`,
    );
    expect(designDoc).toContain(
      `an input is \`${input.height}px\` tall; both have padding \`${input.paddingY}px ${input.paddingX}px\`, \`${input.radius}px\` radius, a \`${input.border}px\` \`--input\` border`,
    );
    expect(designDoc).toContain(
      `\`${selectTrigger.height}px\` tall (\`28px\` at \`sm\`, \`24px\` at \`xs\`), padding \`${selectTrigger.paddingY}px ${selectTrigger.paddingEnd}px ${selectTrigger.paddingY}px ${selectTrigger.paddingStart}px\``,
    );
    expect(designDoc).toContain(
      `its \`${selectTrigger.chevron}px\` chevron \`${selectTrigger.chevronEnd}px\` from the end`,
    );
    expect(designDoc).toContain(
      `a \`${searchField.height}px\` pill, padding \`${searchField.paddingY}px ${searchField.paddingEnd}px ${searchField.paddingY}px ${searchField.paddingStart}px\`, its \`${searchField.icon}px\` search icon \`${searchField.iconStart}px\` from the start`,
    );
    expect(designDoc).toContain(
      `\`${settingsPx.columnWidth}px\` wide and centred; its cards are \`${settingsPx.card.width}px\``,
    );
    expect(designDoc).toContain(
      `Sections are \`${settingsPx.groupGap}px\` apart (\`settingsPx.groupGap\`), and each heading is \`${settingsPx.headingGap}px\` above its card`,
    );
    expect(designDoc).toContain(
      `at least \`${settingsPx.row.minHeight}px\` tall with a description, \`${settingsPx.row.minHeightSingleLine}px\` without, padding \`${settingsPx.row.padding}px\`, a \`${settingsPx.row.gap}px\` gap`,
    );
    expect(designDoc).toContain(`\`${settingsPx.inputWidth}px\` wide (\`w-64\`) by default`);
    expect(designDoc).toContain(
      `An alert at the top sits \`${settingsPx.alertGap}px\` above what follows it (\`settingsPx.alertGap\`), and the page title \`${settingsPx.titleGap}px\` above the first section's heading`,
    );
    expect(designDoc).toContain(
      `once it is \`${settingsPx.rowBreakpoint}px\` wide (\`@lg\`, \`settingsPx.rowBreakpoint\`)`,
    );
    expect(designDoc).toContain(`on a \`${settingsPx.titleHeight}px\` row`);
  });

  it("sizes tabs, segmented controls, tag pills, avatars and empty states from the shared scale", () => {
    // View tabs are the view bar's 28px filter pills, on the toolbar height.
    expect(viewTabPx.height).toBe(workspaceGeometryPx.filterPillHeight);
    expect(viewTabPx.height).toBe(controlHeightsPx.toolbar);
    // The view bar is padded 6px 8px, so its first tab lines up with the rows'
    // 8px highlight inset (measured: the first tab sits 8px from the panel).
    expect(viewTabPx.barPaddingX).toBe(8);
    expect(viewTabPx.barPaddingX).toBe(workspaceGeometryPx.rowInset);
    // A segmented control is a default-height control; its compact form the toolbar's.
    expect(segmentedPx.height).toBe(controlHeightsPx.control);
    expect(segmentedPx.compact).toBe(controlHeightsPx.toolbar);
    expect(segmentedPx.radius).toBe(radiiPx.segmented);
    expect(segmentedPx.icon).toBe(formControlPx.iconButton.icon);
    expect(tokensCss).toContain(`--radius-segmented: ${radiiPx.segmented}px;`);
    expect(globalsCss).toContain("--radius-segmented: var(--radius-segmented);");
    // A tag pill is the list row's label pill; its dot fits its box, and a
    // mini line, the padding and the border fit its height.
    expect(tagPillPx.height).toBe(workspaceGeometryPx.labelPillHeight);
    expect(tagPillPx.dot).toBeLessThan(tagPillPx.dotBox);
    expect(tagPillPx.icon).toBe(tagPillPx.dotBox);
    expect(typeScalePx.mini.lineHeight + tagPillPx.border * 2).toBeLessThan(tagPillPx.height);
    // The row avatar fits the row's 24px label line; the sizes grow.
    expect(avatarPx.xs).toBeLessThan(tagPillPx.height);
    expect([avatarPx.xs, avatarPx.sm, avatarPx.md, avatarPx.lg]).toEqual(
      [avatarPx.xs, avatarPx.sm, avatarPx.md, avatarPx.lg].toSorted((a, b) => a - b),
    );
    // Empty states: a narrow pane is narrower than a split list is wide plus the
    // text measure, and a list's button sits closer than a panel's.
    expect(emptyStatePx.narrowPane).toBeGreaterThan(workspaceGeometryPx.splitListWidth);
    expect(emptyStatePx.textMaxWidth).toBeLessThan(emptyStatePx.narrowPane);
    expect(emptyStatePx.listActionGap).toBeLessThan(emptyStatePx.actionGap);
    expect(emptyStatePx.actionGap).toBeLessThan(emptyStatePx.lineGap);
    // A page empty state: a smaller illustration than a panel's, the block
    // fits a narrow panel less its insets, the paragraphs sit closer to each
    // other than the actions to them, and its buttons are the toolbar's.
    expect(emptyStatePx.page.illustrationMaxHeight).toBeLessThan(
      emptyStatePx.illustrationMaxHeight,
    );
    expect(emptyStatePx.page.width).toBeLessThanOrEqual(
      emptyStatePx.page.narrowPanel - emptyStatePx.page.narrowInset * 2,
    );
    expect(emptyStatePx.page.width).toBeGreaterThan(emptyStatePx.textMaxWidth);
    expect(emptyStatePx.page.descriptionGap).toBeLessThan(emptyStatePx.page.paragraphGap);
    expect(emptyStatePx.page.paragraphGap).toBeLessThan(emptyStatePx.page.actionsGap);
    expect(emptyStatePx.page.titleLineHeight).toBeGreaterThan(typeScalePx.regular.lineHeight);
    // An action that may wrap keeps the toolbar's 28px while its label fits
    // on one line.
    expect(emptyStatePx.page.actionWrapPaddingY * 2 + typeScalePx.mini.lineHeight).toBeLessThan(
      controlHeightsPx.toolbar,
    );
  });

  it("documents tabs, segmented controls, tag pills, avatars and empty states in DESIGN.md", () => {
    expect(designDoc).toContain(
      `padded \`${viewTabPx.barPaddingY}px ${viewTabPx.barPaddingX}px\` so its first tab sits \`${viewTabPx.barPaddingX}px\` from the panel's edge`,
    );
    expect(designDoc).toContain(
      `separate pills with no track, \`${viewTabPx.height}px\` tall with padding \`0 ${viewTabPx.paddingX}px\`, \`mini\` text at weight \`${fontWeights.medium}\`, \`${viewTabPx.gap}px\` apart`,
    );
    expect(designDoc).toContain(
      `equal items \`${segmentedPx.gap}px\` apart, full width in a popover`,
    );
    expect(designDoc).toContain(
      `Items are \`${segmentedPx.height}px\` tall with a \`${segmentedPx.radius}px\` radius (\`rounded-segmented\`), \`mini\` text at weight \`${fontWeights.medium}\`, a \`${segmentedPx.icon}px\` icon`,
    );
    expect(designDoc).toContain(`keeps the toolbar's \`${segmentedPx.compact}px\` square items`);
    expect(designDoc).toContain(
      `\`${tagPillPx.height}px\` tall, padding \`0 ${tagPillPx.paddingX}px\`, a \`${tagPillPx.border}px\` \`--input\` border on a transparent fill, \`mini\` text at weight \`${fontWeights.normal}\``,
    );
    expect(designDoc).toContain(
      `an \`${tagPillPx.dot}px\` colour dot centred in a \`${tagPillPx.dotBox}px\` box, or a \`${tagPillPx.icon}px\` icon in \`--ink-tertiary\`, sits \`${tagPillPx.gap}px\` before the text`,
    );
    expect(designDoc).toContain(`at most \`${tagPillPx.maxWidth}px\` wide`);
    expect(designDoc).toContain(`pills \`${tagPillPx.groupGap}px\` apart, right-aligned`);
    expect(designDoc).toContain(
      `\`${avatarPx.xs}px\` in a list row (\`xs\`), \`${avatarPx.sm}px\` (\`sm\`), \`${avatarPx.md}px\` (\`md\`) or \`${avatarPx.lg}px\` (\`lg\`)`,
    );
    expect(designDoc).toContain(
      `at most \`${emptyStatePx.illustrationMaxHeight}px\` tall (the illustrations are \`96px\`), then one line \`${emptyStatePx.lineGap}px\` below it`,
    );
    expect(designDoc).toContain(`an optional button \`${emptyStatePx.actionGap}px\` below that`);
    expect(designDoc).toContain(
      `an optional description as a \`mini\` line \`${emptyStatePx.descriptionGap}px\` under it`,
    );
    expect(designDoc).toContain(`a list pane narrower than \`${emptyStatePx.narrowPane}px\``);
    expect(designDoc).toContain(`\`${emptyStatePx.listActionGap}px\` below`);
    expect(designDoc).toContain(`wraps within \`${emptyStatePx.textMaxWidth}px\``);
    const page = emptyStatePx.page;
    expect(designDoc).toContain(
      `one block \`${page.width}px\` wide, its text left-aligned, centred in the panel's area under the header and the view bar both across and down, with at least \`${page.paddingY}px\` above and below it; in a panel narrower than \`${page.narrowPanel}px\` the block is the panel's width less \`${page.narrowInset * 2}px\``,
    );
    expect(designDoc).toContain(
      `at its start and at most \`${page.illustrationMaxHeight}px\` tall`,
    );
    expect(designDoc).toContain(
      `The title follows \`${page.titleGap}px\` below it, \`regular\` at weight \`${fontWeights.semibold}\` on a \`${page.titleLineHeight}px\` line in \`--ink-muted\``,
    );
    expect(designDoc).toContain(
      `The description is \`${page.descriptionGap}px\` under the title, \`small\` at weight \`${fontWeights.normal}\` on an \`${typeScalePx.regular.lineHeight}px\` line`,
    );
    expect(designDoc).toContain(`sits \`${page.paragraphGap}px\` under the first`);
    expect(designDoc).toContain(
      `The actions are \`${page.actionsGap}px\` below the last paragraph: \`${controlHeightsPx.toolbar}px\` pill buttons`,
    );
    expect(designDoc).toContain(`\`${page.actionGap}px\` apart, a \`brand\` primary`);
    expect(designDoc).toContain(
      `grows by \`${page.actionWrapPaddingY}px\` of padding above and below its lines`,
    );
    expect(designDoc).toContain(
      `a \`1px\` dashed \`--hairline-strong\` outline inset \`${page.dropOutlineInset}px\``,
    );
  });

  it("documents workspace geometry in DESIGN.md and keyboard contract in INTERACTIONS.md", () => {
    expect(designDoc).toContain("Workspace Geometry, Density & Motion");
    expect(designDoc).toContain(
      `the \`${workspaceGeometryPx.railWidth}px\` contextual sidebar (\`--workspace-rail-width\`, \`contextSidebarPx\``,
    );
    expect(designDoc).toContain(
      `Sticky \`${workspaceGeometryPx.locationBarHeight}px\` location header (\`--workspace-header-height\``,
    );
    expect(designDoc).toContain(
      `a \`${workspaceGeometryPx.viewBarHeight}px\` view/filter bar (\`--workspace-view-bar-height\`)`,
    );
    expect(designDoc).toContain(
      `\`${workspaceGeometryPx.rowHeight}px\` rows and \`${workspaceGeometryPx.groupHeaderHeight}px\` group headers (see "Data lists")`,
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
      `at most \`${commandPalettePx.maxHeight}px\` tall (\`--command-palette-max-height\`), with its top edge at \`${commandPalettePx.topVh}vh\` (\`commandPalettePx.topVh\`) and \`${commandPalettePx.groupLabel}px\` group labels (\`commandPalettePx.groupLabel\`)`,
    );
    expect(designDoc).toContain(`inside \`${commandPalettePx.padding}px\` of padding`);
    expect(designDoc).toContain(
      `their highlight inset \`${commandPalettePx.rowHighlightInset}px 0\``,
    );
    expect(designDoc).toContain(
      `rows full width with padding \`0 ${menuPx.paddingRight}px 0 ${menuPx.paddingLeft}px\`, \`small\` text at weight \`${fontWeights.normal}\`, a \`${menuPx.icon}px\` icon or check, \`${menuPx.gap}px\` gap`,
    );
    expect(designDoc).toContain(`a \`::before\` inset \`0 ${menuPx.highlightInset}px\``);
    expect(designDoc).toContain(
      `list padding \`${selectPx.listPaddingY}px 0\`, \`${menuPx.row}px\` options with padding \`0 ${selectPx.paddingRight}px 0 ${selectPx.paddingLeft}px\``,
    );
    expect(designDoc).toContain(`a \`${selectPx.check}px\` check at the end`);
    expect(designDoc).toContain(`the trigger's width plus \`${selectPx.extraWidth}px\``);
    expect(designDoc).toContain(
      `\`${tooltipPx.radius}px\` radius, \`--shadow-tooltip\`, padding \`${tooltipPx.paddingY}px ${tooltipPx.paddingX}px\`, \`mini\` text at weight \`${fontWeights.normal}\` on an \`${tooltipPx.lineHeight}px\` line, keycaps \`${tooltipPx.gap}px\` after the label`,
    );
    expect(designDoc).toContain(
      `open \`${overlayPlacementPx.popoverOffset}px\` from their trigger (\`--overlay-popover-offset\`, \`overlayPlacementPx.popoverOffset\`)`,
    );
    expect(designDoc).toContain(
      `sit \`${overlayPlacementPx.tooltipOffset}px\` below their trigger (\`--overlay-tooltip-offset\`, \`overlayPlacementPx.tooltipOffset\`)`,
    );
    expect(designDoc).toContain(
      `appear after \`${motionMs.tooltipDelay}ms\` (\`--tooltip-delay\`, \`motionMs.tooltipDelay\`)`,
    );
    expect(designDoc).toContain(
      `\`${menuPx.row}px\` rows and \`${menuPx.listPaddingY}px 0\` list padding (\`menuPx.row\`, \`menuPx.listPaddingY\`)`,
    );
    expect(designDoc).toContain(
      `\`${menuPx.sectionGap}px\` gap between sections (\`menuPx.sectionGap\`, \`--menu-section-gap\`)`,
    );
    expect(designDoc).toContain(
      `\`${keycapPx.height}px\` tall (\`--keycap-height\`), \`${keycapPx.minWidth}px\` minimum width, \`${keycapPx.padding}px\` padding, \`${keycapPx.border}px\` border, \`${keycapPx.radius}px\` radius (\`rounded-keycap\`), \`mini\` text (\`${keycapPx.fontSize}px\`) at weight \`${keycapPx.fontWeight}\``,
    );
    expect(designDoc).toContain(
      `\`${keycapPx.compact.height}px\` tall (\`--keycap-compact-height\`), \`${keycapPx.compact.minWidth}px\` minimum width, \`${keycapPx.compact.padding}px\` padding, \`${keycapPx.compact.radius}px\` radius (\`rounded-sm\`), \`mini\` text at weight \`${keycapPx.compact.fontWeight}\` on a \`${keycapPx.lineHeight}px\` line`,
    );
    expect(designDoc).toContain(`a tooltip with keys is \`${tooltipPx.heightWithKeys}px\` tall`);
    expect(designDoc).toContain(
      `offset \`${overlayPlacementPx.contextMenuOffsetX}px\` along x (\`overlayPlacementPx.contextMenuOffsetX\`)`,
    );
    expect(designDoc).toContain(
      `over \`${motionMs.controlFade}ms\` on plain \`${motionEasing.ease}\` (\`motionMs.controlFade\`, \`motionEasing.ease\`)`,
    );
    expect(designDoc).toContain("### Targets — wired by later pull requests");
    expect(designDoc).toContain(`\`${dialogPx.width}px\` wide (\`--dialog-width\`)`);
    expect(designDoc).toContain(`the top edge sits at \`${dialogPx.topVh}vh\` (\`--dialog-top\``);
    expect(designDoc).toContain(
      `fade their surface and their backdrop in and out over \`${motionMs.dialogConfirm}ms\` (\`--speed-dialog-confirm\``,
    );
    expect(designDoc).toContain(
      `fades its surface over \`${motionMs.dialogSurface}ms\` (\`--speed-dialog\`) and its backdrop over \`${motionMs.backdropIn}ms\` in (\`--speed-backdrop-in\`) and \`${motionMs.backdropOut}ms\` out (\`--speed-backdrop-out\`)`,
    );
    expect(designDoc).toContain(`ω·T = \`${springEasingParams.omegaT}\` over the duration T`);
    expect(designDoc).toContain(`sampled at \`${springEasingParams.stops}\` stops`);
    expect(designDoc).toContain(
      `a \`${toastPx.width}px\` column (\`--toast-width\`) \`${toastPx.inset}px\` from the viewport's end and bottom`,
    );
    expect(designDoc).toContain(`at least \`${toastPx.minHeight}px\` tall`);
    expect(designDoc).toContain(
      `a \`${togglePx.switch.width}×${togglePx.switch.height}\` pill (\`${togglePx.switchSmall.width}×${togglePx.switchSmall.height}\` at \`sm\`)`,
    );
    expect(designDoc).toContain(
      `the trailing edge \`${motionMs.switchStretch}ms\` (\`--speed-switch-stretch\`) after the leading one`,
    );
    expect(designDoc).toContain(
      `\`${togglePx.checkbox.size}×${togglePx.checkbox.size}\`, \`${togglePx.checkbox.radius}px\` radius`,
    );
    expect(designDoc).toContain(
      `a white \`${togglePx.checkbox.check.width}×${togglePx.checkbox.check.height}\` check`,
    );
    expect(existsSync(interactionsDocPath)).toBe(true);
    const interactionsDoc = readFileSync(interactionsDocPath, "utf-8");

    expect(interactionsDoc).toContain("KeymapProvider");
    expect(interactionsDoc).toContain("HtmlSubscription.keySequences");
    expect(interactionsDoc).toContain("Escape Layer Unwinding");
    expect(interactionsDoc).toContain("Pointer-vs-Keyboard Modality Arbitration");
  });
});
