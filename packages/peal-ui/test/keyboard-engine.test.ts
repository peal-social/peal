import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html, HtmlSubscription } from "effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story, TestHost } from "effect/ui/testing";
import {
  buildKeySequences,
  isScopeEligible,
  KeymapProvider,
  KeymapProviderMessage,
  resolveActiveScope,
} from "../src/effect/keyboard/keymap-provider";
import type { KeyBindingSpec, ScopeReport } from "../src/effect/keyboard/keymap-provider";
import {
  clearSelection,
  extendSelection,
  hideKeys,
  initialListSelection,
  ListSelectionState,
  moveCursor,
  pointerSelect,
  reconcileKeys,
  selectAll,
  toggleSelected,
} from "../src/effect/keyboard/list-selection";
import {
  initialModality,
  onKeyboardNav,
  onPointerMove,
  onPointerPress,
  POINTER_MOVE_THRESHOLD_PX,
  shouldAllowPointerHover,
} from "../src/effect/keyboard/modality";

const ListMsg = UiSchema.TaggedEnum({
  Cleared: {},
  ExtendedDown: {},
  ExtendedUp: {},
  MovedDown: {},
  MovedUp: {},
  SelectedAll: {},
  Toggled: {},
});

const sampleKeys = ["pst-1", "pst-2", "pst-3", "pst-4"] as const;

const ListMachine = Html.component({
  message: ListMsg,
  model: ListSelectionState,
  name: "ListMachine",
}).make({
  init: () => initialListSelection,
  update: {
    Cleared: ($) => clearSelection($.model),
    ExtendedDown: ($) => extendSelection($.model, sampleKeys, "next"),
    ExtendedUp: ($) => extendSelection($.model, sampleKeys, "previous"),
    MovedDown: ($) => moveCursor($.model, sampleKeys, "next"),
    MovedUp: ($) => moveCursor($.model, sampleKeys, "previous"),
    SelectedAll: ($) => selectAll($.model, sampleKeys),
    Toggled: ($) => toggleSelected($.model, sampleKeys),
  },
  view: (h, model) => h.div.children(`${model.activeKey ?? "none"}:${model.selectedKeys.length}`),
});

const sampleBindings: readonly KeyBindingSpec[] = [
  { id: "palette", keys: ["k"], mod: true, scope: "global", whileModal: true },
  { id: "go:posts", keys: ["g", "p"], scope: "global" },
  { id: "go:inbox", keys: ["g", "i"], scope: "global" },
  { id: "list:next", keys: ["j"], scope: "list" },
  { id: "new:post", keys: ["c"], scope: "global" },
];

const KeymapSceneHost = Html.component({
  message: KeymapProviderMessage,
  model: Schema.Array(Schema.String),
  name: "KeymapSceneHost",
}).make({
  init: () => [],
  subscriptions: () => [
    HtmlSubscription.keySequences(buildKeySequences(sampleBindings), {
      preventDefault: true,
      timeout: "750 millis",
    }),
  ],
  update: {
    MatchedBinding: ($, { id }) => [...$.model, id],
    MovedPointer: ($) => $.model,
    PressedPointer: ($) => $.model,
  },
  view: (h, model) => h.div.children(model.join(",")),
});

describe("peal-ui keyboard engine (Story, Story.explore, HtmlScene)", () => {
  it("explores list selection interleavings with Story.explore invariants", () => {
    Story.explore(
      ListMachine,
      {},
      {
        depth: 4,
        invariant: ({ model }) => {
          const unique = new Set(model.selectedKeys);

          if (unique.size !== model.selectedKeys.length) {
            return false;
          }

          for (const key of model.selectedKeys) {
            if (!sampleKeys.includes(key as (typeof sampleKeys)[number])) {
              return false;
            }
          }

          if (
            model.activeKey !== null &&
            !sampleKeys.includes(model.activeKey as (typeof sampleKeys)[number])
          ) {
            return false;
          }

          return true;
        },
        messages: [
          ListMsg.MovedDown(),
          ListMsg.MovedUp(),
          ListMsg.Toggled(),
          ListMsg.ExtendedDown(),
          ListMsg.SelectedAll(),
          ListMsg.Cleared(),
        ],
      },
    );
  });

  it("reconciles filtered rows and pointer range selection deterministically", () => {
    let state = moveCursor(initialListSelection, sampleKeys, "next");
    state = pointerSelect(state, sampleKeys, "pst-2");
    state = pointerSelect(state, sampleKeys, "pst-4", { shift: true });
    expect(state.selectedKeys).toEqual(["pst-2", "pst-3", "pst-4"]);

    const narrowed = reconcileKeys(state, ["pst-1", "pst-3"]);
    expect(narrowed.selectedKeys).toEqual(["pst-3"]);
    expect(narrowed.activeKey).toBe("pst-1");

    // clearSelection drops anchorKey while preserving activeKey so a later Shift+K starts fresh.
    let fresh = moveCursor(initialListSelection, sampleKeys, "next");
    fresh = extendSelection(fresh, sampleKeys, "next");
    expect(fresh.selectedKeys).toEqual(["pst-1", "pst-2"]);
    fresh = clearSelection(fresh);
    expect(fresh.anchorKey).toBeNull();
    expect(fresh.activeKey).toBe("pst-2");
    fresh = moveCursor(fresh, sampleKeys, "next");
    fresh = extendSelection(fresh, sampleKeys, "previous");
    expect(fresh.selectedKeys).toEqual(["pst-2", "pst-3"]);
    expect(fresh.activeKey).toBe("pst-2");

    // extendSelection recovers when anchorKey/activeKey is no longer in visibleKeys.
    const stale = extendSelection(
      { activeKey: "pst-4", anchorKey: "pst-4", selectedKeys: [] },
      ["pst-1", "pst-2"],
      "next",
    );
    expect(stale.activeKey).toBe("pst-1");
    expect(stale.anchorKey).toBe("pst-1");
    expect(stale.selectedKeys).toEqual(["pst-1"]);
  });

  it("hides a folded group's rows: they leave the selection and the anchor, and the cursor moves to the next row shown", () => {
    const order = ["a", "b", "c", "d", "e"];
    const group = ["b", "c"];

    // A row of the group selected, the anchor and the cursor in it.
    expect(
      hideKeys({ activeKey: "c", anchorKey: "b", selectedKeys: ["a", "b"] }, order, group),
    ).toEqual({ activeKey: "d", anchorKey: null, selectedKeys: ["a"] });

    // The last group: the cursor goes to the row before it.
    expect(
      hideKeys({ activeKey: "e", anchorKey: "a", selectedKeys: [] }, order, ["d", "e"]),
    ).toEqual({ activeKey: "c", anchorKey: "a", selectedKeys: [] });

    // Every row hidden: no cursor.
    expect(hideKeys({ activeKey: "a", anchorKey: "a", selectedKeys: ["a"] }, ["a"], ["a"])).toEqual(
      initialListSelection,
    );

    // A cursor outside the group stays put.
    expect(hideKeys({ activeKey: "a", anchorKey: "a", selectedKeys: ["c"] }, order, group)).toEqual(
      { activeKey: "a", anchorKey: "a", selectedKeys: [] },
    );
  });

  it("blocks stationary pointer hover during keyboard navigation until movement >= threshold", () => {
    let mod = onPointerMove(initialModality, 100, 100);
    expect(mod).toBe(initialModality);
    expect(shouldAllowPointerHover(mod)).toBe(true);

    mod = onKeyboardNav(mod);
    expect(shouldAllowPointerHover(mod)).toBe(false);

    // Sub-threshold jitter must stay in keyboard mode.
    mod = onPointerMove(mod, 100, 100);
    mod = onPointerMove(mod, 101, 101);
    expect(shouldAllowPointerHover(mod)).toBe(false);

    // A subsequent keyboard navigation clears the prior pointer origin so jitter cannot accumulate.
    mod = onKeyboardNav(mod);
    expect(mod.lastPointerX).toBeNull();
    expect(mod.lastPointerY).toBeNull();
    mod = onPointerMove(mod, 103, 101);
    expect(shouldAllowPointerHover(mod)).toBe(false);

    // Movement >= POINTER_MOVE_THRESHOLD_PX from the new origin restores pointer hover.
    mod = onPointerMove(mod, 103 + POINTER_MOVE_THRESHOLD_PX, 101);
    expect(shouldAllowPointerHover(mod)).toBe(true);

    mod = onKeyboardNav(mod);
    mod = onPointerPress(50, 50);
    expect(shouldAllowPointerHover(mod)).toBe(true);
  });

  it("resolves hierarchical scope priority and eligibility cleanly", () => {
    const reports: readonly ScopeReport[] = [
      { scope: "global", shortcuts: [] },
      { scope: "list", shortcuts: [] },
      { scope: "inspector", shortcuts: [] },
    ];

    expect(resolveActiveScope(reports)).toBe("inspector");
    expect(isScopeEligible("global", "inspector", false)).toBe(true);
    expect(isScopeEligible("global", "modal", false)).toBe(false);
    expect(isScopeEligible("global", "modal", true)).toBe(true);
    expect(isScopeEligible("list", "inspector", false)).toBe(false);
  });

  it("handles two-key chords, timeout expiry, editable guard, and modal guard in HtmlScene", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(KeymapSceneHost, {});

      // Chord g -> p within 750ms triggers go:posts.
      scene
        .fireDocument("keydown", { key: "g", timeStamp: 100 })
        .fireDocument("keydown", { key: "p", timeStamp: 400 })
        .expect(Locator.text("go:posts"))
        .toExist();

      // Chord g -> i after timeout expires must not trigger.
      scene
        .fireDocument("keydown", { key: "g", timeStamp: 1000 })
        .fireDocument("keydown", { key: "i", timeStamp: 2000 })
        .expectIgnored();

      // Editable inputs block single-key shortcuts (`whileTyping: false`).
      scene.fireDocument("keydown", { editable: true, key: "c", timeStamp: 2500 }).expectIgnored();

      // Open modal blocks non-modal shortcuts (`whileModal: false`)...
      scene.fireDocument("keydown", { key: "c", modal: true, timeStamp: 2600 }).expectIgnored();

      // ...but allows `whileModal: true` shortcuts like mod+k.
      scene
        .fireDocument("keydown", { key: "k", meta: true, modal: true, timeStamp: 2700 })
        .expect(Locator.text("go:posts,palette"))
        .toExist();
    }).pipe(Effect.scoped, Effect.runPromise));

  it("verifies ListMachine transitions directly via Story.make", () =>
    Effect.gen(function* () {
      const story = yield* Story.make(ListMachine, {});

      story.send(ListMsg.MovedDown());
      expect(story.model.activeKey).toBe("pst-1");

      story.send(ListMsg.Toggled());
      expect(story.model.selectedKeys).toEqual(["pst-1"]);

      story.send(ListMsg.ExtendedDown());
      expect(story.model.selectedKeys).toEqual(["pst-1", "pst-2"]);
      expect(story.model.activeKey).toBe("pst-2");

      story.send(ListMsg.Cleared());
      expect(story.model.selectedKeys).toEqual([]);
      expect(story.model.activeKey).toBe("pst-2");
    }).pipe(Effect.scoped, Effect.runPromise));

  it.effect(
    "mounts the real KeymapProvider component, switches modality on keydown/pointer, and enforces scope priority",
    () =>
      Effect.gen(function* () {
        const HostMsg = UiSchema.TaggedEnum({
          ModalToggled: {},
          Triggered: { id: Schema.String, scope: Schema.String },
        });

        const ModalReporter = Html.component({
          message: Schema.Never,
          model: Schema.Struct({}),
          name: "ModalReporter",
          reads: {
            keymap: {
              owner: KeymapProvider,
              report: () => ({
                scope: "modal" as const,
                shortcuts: [
                  {
                    group: "Modal",
                    id: "palette",
                    keys: ["mod", "k"],
                    label: "Command palette",
                    scope: "modal" as const,
                  },
                ],
              }),
            },
          },
        }).make({
          init: () => ({}),
          update: {},
          view: (h) => h.div.attr("data-testid", "modal-reporter").children("Modal active"),
        });

        const RealKeymapHost = Html.component({
          message: HostMsg,
          model: Schema.Struct({
            fired: Schema.Array(Schema.String),
            modalOpen: Schema.Boolean,
          }),
          name: "RealKeymapHost",
        }).make({
          init: () => ({ fired: [], modalOpen: false }),
          update: {
            ModalToggled: ($) => $.evolve({ modalOpen: (open) => !open }),
            Triggered: ($, { id }) => $.evolve({ fired: (items) => [...items, id] }),
          },
          view: (h, model) =>
            KeymapProvider(h, {
              key: "root-keymap",
              onEmit: {
                Triggered: ({ id, scope }) => HostMsg.Triggered({ id, scope }),
              },
              props: {
                bindings: sampleBindings,
                timeoutMs: 750,
              },
              view: (km) =>
                km
                  .root(h.div.attr("data-testid", "keymap-root"))
                  .children(
                    h.button
                      .attr("type", "button")
                      .on("click", HostMsg.ModalToggled())
                      .children("Toggle modal"),
                    h.p.attr("data-testid", "fired-list").children(model.fired.join(",")),
                    h.p
                      .attr("data-testid", "collected-count")
                      .children(String(km.collectedShortcuts.length)),
                    model.modalOpen && ModalReporter(h, { key: "modal-scope", props: {} }),
                  ),
            }),
        });

        const play = yield* HtmlPlay.make(RealKeymapHost, {});
        const root = Locator.testId("keymap-root");

        yield* play.expect(root).toHaveAttribute("data-keymap-scope", "global");
        yield* play.expect(root).toHaveAttribute("data-modality", "pointer");

        // Triggering a global binding switches modality to keyboard and emits Triggered.
        yield* play.press("c");
        yield* play.expect(Locator.testId("fired-list")).toHaveText("new:post");
        yield* play.expect(root).toHaveAttribute("data-modality", "keyboard");

        // Sub-threshold pointer jitter keeps keyboard modality; >= 4px movement restores pointer.
        yield* play.fire(root, "pointermove", { x: 10, y: 10 });
        yield* play.fire(root, "pointermove", { x: 11, y: 11 });
        yield* play.expect(root).toHaveAttribute("data-modality", "keyboard");
        yield* play.fire(root, "pointermove", { x: 20, y: 10 });
        yield* play.expect(root).toHaveAttribute("data-modality", "pointer");

        // Mounting a modal reporter raises activeScope to "modal" and suppresses non-modal bindings.
        yield* play.click(HtmlLocator.role("button", { name: "Toggle modal" }));
        yield* play.expect(root).toHaveAttribute("data-keymap-scope", "modal");
        yield* play.expect(Locator.testId("collected-count")).toHaveText("1");
        yield* play.press("c");
        yield* play.expect(Locator.testId("fired-list")).toHaveText("new:post");

        // `whileModal: true` binding (mod+k) still executes while modal scope is active.
        yield* play.press("k", { meta: true });
        yield* play.expect(Locator.testId("fired-list")).toHaveText("new:post,palette");

        expect(Story.fromLog(RealKeymapHost, play.root.log()).divergence).toBeUndefined();
      }).pipe(Effect.provide(TestHost.layer()), Effect.scoped),
  );
});
