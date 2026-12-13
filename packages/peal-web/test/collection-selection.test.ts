import { describe, expect, it } from "@effect/vitest";
import {
  collectionShortcuts,
  extendSelectionStep,
  selectAllVisibleIds,
  selectRangeIds,
  toggleSelectedId,
} from "../src/collection/selection.ts";

describe("collection selection & keyboard engine", () => {
  const visible = ["p1", "p2", "p3", "p4", "p5"];

  it("selects all visible IDs, toggles individual IDs, and extends contiguous ranges in either direction", () => {
    expect(selectAllVisibleIds(visible)).toEqual(visible);
    expect(toggleSelectedId(["p1", "p3"], "p3")).toEqual(["p1"]);
    expect(toggleSelectedId(["p1"], "p4")).toEqual(["p1", "p4"]);

    // Shift+Click downward from p2 -> p4 selects p2..p4
    expect(selectRangeIds(visible, [], "p2", "p4")).toEqual(["p2", "p3", "p4"]);

    // Shift+Click upward from p4 -> p1 selects p1..p4 in display order
    expect(selectRangeIds(visible, ["p5"], "p4", "p1")).toEqual(["p1", "p2", "p3", "p4", "p5"]);

    // Shift+J / Shift+ArrowDown extends selection step by step
    const step1 = extendSelectionStep(visible, [], "p2", 1);
    expect(step1).toEqual({ activeId: "p3", selectedIds: ["p2", "p3"] });
    const step2 = extendSelectionStep(visible, step1.selectedIds, step1.activeId, 1);
    expect(step2).toEqual({ activeId: "p4", selectedIds: ["p2", "p3", "p4"] });

    // Shift+K / Shift+ArrowUp from null anchors at the last visible item
    const upFromNull = extendSelectionStep(visible, [], null, -1);
    expect(upFromNull).toEqual({ activeId: "p4", selectedIds: ["p4", "p5"] });
  });

  it("emits non-overlapping Shift vs plain navigation bindings for collectionShortcuts", () => {
    const shortcuts = collectionShortcuts<string>({
      onStep: (delta) => `step:${delta}`,
      onExtendSelection: (delta) => `extend:${delta}`,
      onSelectAll: "select-all",
      onToggleSelect: "toggle",
      onOpenDetails: "open",
      onFilter: "filter",
      onCreate: "create",
      onToggleInspector: "inspector",
      onEscape: "escape",
    });

    // Shift+Arrow rows precede plain Arrow rows with explicit shift flags so Effect UI never reports shadowing
    const shiftDownIdx = shortcuts.findIndex((s) => s.key === "ArrowDown" && s.shift === true);
    const plainDownIdx = shortcuts.findIndex((s) => s.key === "ArrowDown" && s.shift === false);
    expect(shiftDownIdx).toBeGreaterThanOrEqual(0);
    expect(plainDownIdx).toBeGreaterThan(shiftDownIdx);
    expect(
      shortcuts.some((s) => s.key === "a" && s.mod === true && s.message === "select-all"),
    ).toBe(true);
    expect(shortcuts.some((s) => s.key === "Escape" && s.message === "escape")).toBe(true);
  });
});
