# Peal Workspace Interaction & Keyboard Contract

This document defines the keyboard-first interaction contract implemented by `peal-ui/effect/keyboard` and consumed by `peal-web`. Every behavior below is tested via `effect/ui/testing` (`Story.explore`, `HtmlScene`, `HtmlPlay`) and `@e2e-dev/web`.

## 1. Architecture & Single-Listener Rule

- Effect UI permits **at most one document `keydown` listener per phase per component instance**.
- `KeymapProvider` (`packages/peal-ui/src/effect/keyboard/keymap-provider.ts`) is the single headless owner mounted inside `WorkspaceArea` (and Staff Console). It owns the sole `HtmlSubscription.keySequences` subscription combining single-key actions and two-key navigation chords (`timeout: "750 millis"`).
- Every `effect/ui/kit` floating overlay (`Dialog`, `AlertDialog`, `Drawer`, `Popover`, `Menu`, `ContextMenu`, `Combobox`, `Tooltip`) automatically engages `HtmlSubscription.holdModal` / `Dismissal.TrackDismissal`, so global non-modal shortcuts never fire while a modal or editable input is active (`whileTyping: false`, `whileModal: false`).

## 2. Scoped Priority Stack

Mounted surfaces report their active scope and localized shortcut descriptors to `KeymapProvider` via `reads: { keymap: { owner: KeymapProvider, report } }` (`shares.collects`).

Priority order (highest wins; only the topmost active scope claiming a key executes):

1. `modal` — `Dialog`, `AlertDialog`, `uiCommand` (`⌘K`), `uiShortcutSheet` (`?`)
2. `popover` — `Menu`, `ContextMenu`, `Popover`, `Combobox`, `Select`, `DatePicker`
3. `inspector` — Active detail or side inspector pane (`uiInspectorPane`, right pane of `uiSplitPane`)
4. `list` — Dense virtualized list or inbox list (`uiDataList`)
5. `global` — Workspace shell navigation, chords, panel toggles, and command triggers

`report` functions must never derive from `h.reads.keymap` (preventing owner feedback cycles).

## 3. Canonical Key Grammar

Single source of truth for workspace bindings: `packages/peal-web/src/shell/keys.ts` and `packages/peal-web/src/shell/shortcut-sheet.ts`.

### Global & Shell (`global`)

- `mod+k`: Open/toggle Command Palette (`uiCommand` over `Dialog` + inline `Combobox`)
- `?` or `mod+/`: Open/toggle Keyboard Shortcuts sheet (`uiShortcutSheet`, populated dynamically from collected active scopes + permission-filtered groups)
- `mod+\`: Toggle sidebar rail collapsed (`232px` ↔ `52px`)
- `mod+j`: Toggle slide-over Agent panel
- `c`: Create new post (when permitted)
- `mod+z`: Undo last reversible action (when available)

### Go-To Chords (`global`, `750ms` window)

- `g` → `h`: Home
- `g` → `p`: Posts
- `g` → `c`: Calendar view
- `g` → `y`: Analytics
- `g` → `b`: Blogs
- `g` → `i`: Inbox
- `g` → `m`: Media library
- `g` → `s`: Settings
- `g` → `d`: Drafts view (Posts filtered to drafts)
- `g` → `a`: Approvals view (Posts filtered to approvals)

All SPA transitions run via `Router.push(AppRoute, target)` with `.viewTransition(["nav"])` — never `window.location.assign`.

### Dense Data Lists (`list`)

- `j` / `ArrowDown`: Move active cursor to next row (auto-scroll via `VirtualList` `scrollTo`)
- `k` / `ArrowUp`: Move active cursor to previous row
- `x`: Toggle selection on active row
- `Shift+j` / `Shift+k` / `Shift+Click`: Extend contiguous range selection from anchor row
- `mod+a`: Select all visible rows
- `o` / `Enter`: Open active row in inspector or detail route
- `f`: Focus filter bar / open filter picker
- `v` / `u` / `r` / `l` / `Shift+Backspace`: Contextual selection actions (when selection is non-empty and permitted)

### Inbox Triage (`list` + `inspector`)

- `j` / `k`: Step through conversations/reviews/threads
- `r`: Focus reply composer input
- `e`: Archive / mark resolved (optimistic set-style update)

### Command Palette (`modal` — `uiCommand`)

- `ArrowDown` / `ArrowUp`: Highlight next/previous command (`aria-activedescendant`, focus stays in search input, `loopFocus: true`, `autoHighlight: true`)
- `Enter`: Execute highlighted command or drill into nested sub-page (e.g., workspace switcher, post filter presets, theme picker)
- `Backspace` (on empty query): Pop nested sub-page back to root palette
- `Escape`: Close palette and restore focus to trigger

## 4. Escape Layer Unwinding

Each press of `Escape` unwinds **exactly one layer**:

1. Topmost `Dismissal` overlay (`Tooltip` → `Popover`/`Menu`/`ContextMenu` → `Dialog`/`Drawer`/`uiCommand`)
2. Active multi-selection in `uiDataList` (clears `selectedKeys`, keeps `activeKey`)
3. Open side inspector / Agent drawer (closes drawer, restores focus to list active row)
4. Focused search/filter input (blurs back to list scope)

## 5. Pointer-vs-Keyboard Modality Arbitration

`packages/peal-ui/src/effect/keyboard/modality.ts` prevents stationary cursors from stealing active row highlight during keyboard scrolling:

- Any list navigation key (`j`, `k`, `ArrowDown`, `ArrowUp`, `Home`, `End`) sets modality to `"keyboard"` and records the last known pointer coordinates `(x, y)`.
- Row `pointerenter` events do not change `activeKey` while modality is `"keyboard"`.
- Modality returns to `"pointer"` only after a `pointermove` moves at least `4px` Manhattan distance from `(x, y)` (or on explicit pointer click).

## 6. Focus Zones & State Preservation

- Focus zones (`rail`, `list`, `inspector`) remember their last focused item key when focus shifts across panes.
- Moving or hiding an inspector/drawer uses `Component.child` / `Component.childMany` so in-progress drafts, queries, and commands survive without remount interruption (`Command.InterruptedByRemount`).
- Every component holding secrets, in-flight flags, or transient overlay state sets `restore: false` (or a sanitizer) and pipes init commands through `Command.skipOnRestore`.
