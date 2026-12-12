# Peal Workspace Interaction & Keyboard Contract

This document describes the keyboard-first interaction behavior implemented by `packages/peal-ui/src/effect/keyboard` and `packages/peal-web`. Core keyboard and list interactions are verified through `effect/ui/testing` (`Story`, `Story.explore`, `HtmlScene`).

## 1. Architecture & Listener Ownership

- Effect UI permits **at most one document `keydown` listener per phase per component instance**.
- `KeymapProvider` (`packages/peal-ui/src/effect/keyboard/keymap-provider.ts`) is mounted inside `WorkspaceArea` (`packages/peal-web/src/App.ts`) and owns global workspace shortcuts and two-key navigation chords (`timeout: "750 millis"`).
- `PostsPage` (`packages/peal-web/src/pages/posts.ts`) owns a list-scoped `HtmlSubscription.keySequences` subscription for posts-list triage (`j`, `k`, `Shift+J`, `Shift+K`, `x`, `o`, `Escape`). Both listeners honor `defaultPrevented`, `whileTyping`, and `whileModal`.
- Floating overlays from `effect/ui/kit` (`Dialog`, `AlertDialog`, `Drawer`, `Popover`, `Menu`, `ContextMenu`, `Combobox`, `Tooltip`) engage `HtmlSubscription.holdModal` / `Dismissal`, so global non-modal shortcuts do not fire while a modal or editable input is active (`whileTyping: false`, `whileModal: false`).

## 2. Scoped Priority API (`KeymapProvider`)

`KeymapProvider` exposes a `shares.collects` priority stack (`modal` > `popover` > `inspector` > `list` > `global`) via `resolveActiveScope` and `isScopeEligible` so descendant surfaces can report active scopes and shortcuts without owner feedback cycles (`report` functions must never read `h.reads.keymap`).

In `peal-web` today, `WorkspaceArea` passes permission-filtered bindings from `workspaceKeymapBindings` (`packages/peal-web/src/shell/workspace-commands.ts`) to `KeymapProvider` and populates `uiShortcutSheet` from `workspaceShortcutGroups`, while `PostsPage` handles its own list-scoped bindings directly.

## 3. Bound Workspace Shortcuts

Global bindings are built in `packages/peal-web/src/shell/workspace-commands.ts` (from `packages/peal-web/src/shell/keys.ts`) and `packages/peal-web/src/App.ts`. List bindings live in `PostsPage` (`packages/peal-web/src/pages/posts.ts`).

### Global & Shell (`global`)

- `mod+k`: Open/toggle Command Palette (`uiCommand` over `Dialog` + inline `Combobox`, active even while a modal or input is focused)
- `?`: Open the Command Palette on its Help page (Keyboard shortcuts, Docs, Contact support when the support chat is offered, What's new, Status page)
- `mod+/` (or `mod+shift+/` where `/` is typed with Shift): Open/toggle the Keyboard Shortcuts sheet (`uiShortcutSheet`); while the sheet is open the binding also runs from inside it, its search field included, so the same keys close it
- `mod+\` or `[`: Wider than `880px`, hide or show the contextual sidebar (the rail stays; its ⋯ menu's Collapse sidebar does the same). Hiding it while focus is inside it (on its ⋯ menu, a row) moves focus to the page heading, as the drawer closing by itself does, never to the page's body; at `880px` and narrower, where the contextual sidebar is a drawer, open or close the drawer instead, leaving the hidden state as it was. `WorkspaceArea` reads the width (`matchMedia`) when the key is pressed, never to draw. An open drawer closes by itself when the window grows wider than `880px`: while it is open `WorkspaceArea` subscribes to the media query's `change` events (no document `keydown` listener) and moves focus to the page heading, since the menu button that opened it is hidden then. Escape closes the drawer and gives focus back to the menu button
- `mod+j`: Toggle slide-over Agent panel (when permitted)
- `c`: Open the Composer dialog over the current workspace page (when permitted and not already on `/:ws/posts/new`)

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

All SPA transitions run through `Router.push(AppRoute, localizedRouteOf(...))` rather than `window.location.assign`.

### Posts List (`PostsPage` — `list` layout)

- `j` / `k`: Move active cursor to next/previous visible row in grouped display order, and keyboard focus with it (`HtmlCommand.focus` on the row's ref with `preventScroll`, then `HtmlCommand.scrollIntoView` with `block: "nearest"`, so the row moves only as far as it must and clears the selection bar; the active row shows the cursor's ring, see DESIGN.md, Data lists); rows of a collapsed group are skipped. After the pointer has rested on a row (pointer modality), `j` and `k` start from that row (works with Caps Lock on)
- `Shift+J` / `Shift+K`: Extend contiguous range selection from the anchor row, moving focus to the row the range ends on (works with Caps Lock on)
- `x`: Toggle selection on the active row (works with Caps Lock on)
- `o`: Open the active post's detail route (works with Caps Lock on)
- `x` and `o` act on the active row, the only row that draws the cursor's ring: when the pointer has made another row active while keyboard focus stayed on the last one, the focused row draws no ring
- A group header's chevron (a button, `aria-expanded`) collapses or expands its group; its name is the group's. Collapsing drops the group's rows from the selection and the range anchor and moves the active row to the next visible row (or the previous one, or none); expanding selects nothing
- Tab reaches the rows once, on the row focus is in, else the active row, else the first row shown, so the pointer making another row active never moves the tab stop from under focus; focus in a row makes it the active row: the rows are options of the listbox and only that one is a tab stop (`tabindex="0"`, the others `-1`); a group header's chevron is a stop of its own before its group's rows. From the row, Tab goes to its checkbox and (from `640px` up) its `uiLinkButton` row-open link to the post (`Open the post`), then on past the rows; the other rows' checkboxes and links are reached through their row. Below `640px`, the inline row-open button hides so titles keep horizontal width and tapping the row opens the inspector bottom sheet with `Open the post`. The option itself is the row menu's target, with nothing between it and the listbox: a right-click, the Menu key or Shift+F10 on it opens the row's menu (Open the post, Select the post, then the post's own actions), and Escape gives focus back to the row. Once a draft discarded from its row menu is gone, focus moves to the row after it, or the one before when it was the last
- `Escape`: Unwind one layer when dismissible state is open (context menu → active multi-selection → open side inspector); it stays bound when no row is shown (every group collapsed), while `j`, `k`, `x`, `o` and `mod+a` are not

### Channels List (`/:ws/channels`)

- The list has no cursor of its own (no `j`/`k`), and no row is a tab stop: Tab reaches each row's controls in turn, a "Reconnect" or "Turn on" pill where the row needs one, then its `⋯` button (named "More actions for" the channel), which shows while focus is anywhere in the row. Enter on a row does nothing.
- The `⋯` button opens the row's menu (Reconnect, Rename, Turn off or Turn on, then Disconnect after a separator); from the keyboard it highlights the first item, as every dropdown menu does. A right-click on the row, or the Menu key or Shift+F10 on one of its pills, opens the same items as a context menu on the list item (out of the tab order, `tabindex="-1"`); Escape gives focus back to the element that had it. A waiting channel's items are disabled, and it has no Reconnect.
- Rename opens the rename dialog on its field and Disconnect its confirm on the safe answer ("Cancel"). When either closes, focus goes back to the row's `⋯` button (the dialog's `id` is its `finalFocusFor`). Once a channel is disconnected its row goes and focus moves to the next row's `⋯` (the one before, when it was the last row drawn, in the groups' order when grouped), or to "New channel" when no row is left.
- "Turn on" on a row goes once the channel is on, so pressing it moves focus to the row's `⋯` with the command.

### Inbox (`/:ws/inbox`)

- The list is the contextual sidebar's (`InboxList`; the drawer's at `880px` and narrower), the open item the panel's (`InboxPage`). Tab order: the rail, then the sidebar (the context's ⋯ menu, Filter, Display, the views, the rows), then the panel.
- The views (Comments, Reviews, Messages) are links under the context's header: a plain click switches the view in place and replaces the address (`?view=`), keeping the open item; a click with a modifier opens the link. The address is the list's state: the list in the drawer and the one in the sidebar always show the same view and filters.
- The Filter and Display buttons (in the context's header; in the drawer, at the end of its first row) open their popovers (see "Escape Layer Unwinding" for focus): the Filter popover's first field is the text filter, then the view's filter pills and, for comments, the channel pills; each pill is a toggle (`aria-pressed`). Choosing a filter keeps the popover open; Escape closes it and gives focus back to its button.
- Each row is a link, its own tab stop, inside its list item: Tab goes from row to row, Enter opens the item in the panel and the address follows it. Focus stays on the row in the sidebar, so the next row is one Tab away; the panel comes after the list in the Tab order. In the drawer, following a row (Enter, or a plain click) closes the drawer and focus goes back to the header's menu button, as the settings drawer does. The list has no cursor of its own (no `j`/`k`). Keyboard focus on a row draws the cursor's ring; the open item's row has `aria-current="true"`. The keyboard's modality (after a shortcut such as `g i`) draws no ring on the rows: only the focused one shows it.
- In the detail, each comment's (or review's) actions are buttons in a group named for it, always shown and in the tab order. Reply moves the reply box to that comment (its label says whom it answers) without moving focus.
- `mod+Enter` in a reply box (`aria-keyshortcuts`) sends the reply (`uiCommentComposer`, an element `keydown` handler); Enter alone is a new line, and Enter that ends an IME composition only confirms the text. Nothing is sent while the text is empty, over the platform's limit or while a reply is on its way.

### Post Page (`/:ws/posts/:postId`)

- The location header's `⋯` button ("More actions") opens the post's actions as a dropdown menu: from the keyboard (Enter, Space, ArrowDown or ArrowUp) it highlights its first row, as every dropdown menu does. Cancel the post and Discard the draft open their confirm on the safe answer ("Keep it"); Escape closes it and focus goes back to the `⋯` button. The actions run in `PostActions` (`packages/peal-web/src/pages/posts/post-actions.ts`), a headless owner around the workspace frame, so the header's menu and the page (which shows a failure and retries it with its command id) share one state. One action runs at a time: while one is in flight, or while the page runs a command of its own on the post (Approve, Schedule, Post again…), the menu's rows and a confirm's confirm button are disabled, and the confirm stays open until it can run. An action that ends after its page closed moves nobody: Duplicate opens the copy, and Discard the draft goes back to the list, only while the page (or, for Duplicate, the Posts list) is still open.
- The list row's Duplicate runs in `PostActions` too. When its answer is lost (`Unknown`), the list shows that it may have gone through, with "Try again", which sends the same command id and the same copy's id, so the copy is never made twice; any other failure there is a toast.
- A draft's "Not scheduled" property ("Scheduled for: Not scheduled") opens the date and time field, with the time zone it is read in under it; Schedule sends that wall clock and zone, and a retry sends the same ones. Once scheduled, focus moves to the post's time row.
- `mod+Enter` in the comment composer (`aria-keyshortcuts`) sends the comment (`uiCommentComposer`, an element `keydown` handler, so it never reaches the document's listeners); Enter alone is a new line, and Enter that ends an IME composition only confirms the text.

### Rail and Bottom Tab Bar (`workspaceFrame`)

- The rail ("Main navigation") is plain Tab order, top to bottom: the workspace switcher, Home, Inbox, Agent, Search, Help, the account. No arrow keys move between its items (no roving focus), so each is one Tab stop, as the sidebar's rows are. Every item has a tooltip with its keys, shown at once on keyboard focus.
- Home, Inbox and Agent are links (Enter); the context open is `aria-current="true"` (the contextual sidebar's row marks the page). `G` then `H` and `G` then `I` reach Home and Inbox from anywhere (PealAPI's Home shows no keys, since `G` then `H` opens PealCreative's); the agent's panel keeps `mod+j`.
- Search opens the command palette, as `mod+k` does; Help opens it on its Help page, as `?` does. Closing it gives focus back to the item.
- The workspace switcher and the account are dropdown menus at the rail's end side (see "Focus when an overlay opens"), each with a tooltip that hides while its menu is open: Enter, Space or ArrowDown opens one on its first row; the account menu's theme rows are radio rows. Choosing a row closes the menu; Escape closes it and focus goes back to its trigger.
- Below `640px` the bottom tab bar is the rail: its items in Tab order, then the compose button; the desktop bottom tray (`workspace-bottom-tray`) hides below `640px` so Agent is not duplicated. More (`aria-expanded`) opens a bottom drawer with the workspaces (the current one `aria-current="true"`), the account menu's rows, Help and the theme switch; Escape or a swipe down closes it and focus goes back to More, and choosing a row closes it.
- In the Staff Console (`StaffShell`), at `880px` and narrower, the header's menu button opens the Staff navigation drawer (`uiDrawer`): Escape or clicking the backdrop closes it and returns focus to the menu button, following any nav link or changing pathname via browser Back/Forward closes the drawer, and widening the window past `880px` closes the drawer and moves focus to the page `h1`.

### Settings Sidebar (`SettingsSidebar`, every settings page)

- Its search field is a plain field in the Tab order, after "Back to app"; no key focuses it (the workspace sidebar binds none either). Typing filters the settings pages by their label, in the page.
- `Escape` in the field clears a non-empty query and cancels the key (`defaultPrevented`), so nothing else hears it, unless an input method is composing, where Escape only cancels the composition; in an empty field Escape does what it does elsewhere (in the drawer at `880px` and narrower, it closes the drawer).
- The rows are links, reached with Tab like the workspace sidebar's; choosing one in the drawer closes the drawer.

### Composer Dialog (`modal` — `uiComposerDialog` + `PostComposerPage`)

- Triggering: pressing `c` (when `canCreate` is true and no editable input or overlay is active, outside `/:ws/posts/new`), clicking the Home contextual sidebar's compose button (or the mobile drawer's "New post" row), the mobile floating compose button (`≤ 640px`), the Posts view bar's "New post" button, or Command Palette → "New post" opens the Composer dialog over the current workspace page. The URL stays unchanged and the underlying page stays mounted with its state and scroll position intact.
- Overlay handoffs & non-stacking:
  - From the Command Palette, "New post" closes the palette first and opens the Composer dialog once the palette settles closed (`Settled`), so focus restores to what had it before the palette when the composer closes.
  - From the mobile navigation drawer (`≤ 880px`), "New post" closes the drawer first and opens the Composer dialog once the drawer settles closed (`Settled`), so focus restores to the header menu button instead of the unmounting drawer row.
  - While the Settings dialog (`#980`) is open, `ComposerDialog` never stacks above it: running Command Palette → "New post" closes the Settings dialog back to the already-mounted `/:ws/posts/new` when that is the background page, or leaves the Settings dialog onto full-page `/:ws/posts/new` otherwise.
  - Any route transition (in-app navigation, Command Palette `nav:*`, account menu navigation, or browser Back/Forward) resets and closes an open Composer dialog, and `open` is strictly gated against `/:ws/posts/new` and an open Settings dialog so modal and full-page composers never mount simultaneously.
- Focus: opening the modal (or mounting `/:ws/posts/new`) focuses `#post-text` ("Text for all channels"). Shift+Tab moves directly to the optional `#post-title` field above it. Tab stays trapped inside the modal while open. Horizontal channel pills preserve keyboard `uiCheckbox` semantics, `outline` `xs` file upload labels show a `has-[:focus-visible]` ring when their file input takes focus, and the dedicated `composer-footer` aligns `Save as draft` / `Schedule` / `Publish now` flush-right on desktop (`sm:justify-end`) and stacks cleanly on `< 640px` mobile.
- Dirty discard protection & in-flight submit gating: a composer with unsaved content (non-empty text, title, media, uploads, parts, poll, or per-channel overrides/media) is dirty.
  - When clean: `Escape`, the Close button, or a backdrop press closes the dialog immediately and restores focus to the trigger.
  - When dirty: `Escape`, the Close button, or a backdrop press keeps the composer open and opens a nested `uiAlertDialog` discard confirmation focused on the safe answer ("Keep editing"). Pressing `Escape` or "Keep editing" dismisses only the confirm and returns focus to the composer; confirming "Discard draft" closes both dialogs and restores focus to the opener.
  - While a submit (`Save draft`, `Schedule`, or `Publish now`) is in flight (`submitting: true`), closing, expanding, and confirming discard are blocked and the discard confirm disables its confirm action (`busy: true`), matching `PostActions`.
- Expanding to full page: clicking **Expand** in the header closes a clean modal (or asks for discard confirmation when dirty) and pushes `/:ws/posts/new` only once `uiComposerDialog` settles closed (`Settled`), so full-page `PostComposerPage` never duplicates DOM IDs or races focus.
- Submitting from the modal: after a successful Save draft, Schedule, or Publish now, the modal closes cleanly, shows the confirmation toast, and stays on the current page without forcing a remount. All composer guardrails (`scheduledWhenOf`, always-visible `Schedule` button that never falls back to Publish now, explicit Accept in Writing Assistant, `AllocateIdCommand` / idempotent `Unknown` retry, AI labels banner) hold identically in modal and full-page modes.
- Shortcut gating: underlying workspace shortcuts (`j`/`k`, `g …`, `c`, `[`) do not fire while the Composer dialog is open (`whileModal: false`). `mod+k` opens the Command Palette above it; `Escape` unwinds one layer at a time (select dropdown → discard confirm → composer dialog).

### Settings Dialog (`modal` — `SettingsDialog`, the person's own pages)

- Profile, Preferences, Notifications, Email notifications, Security and access and Agent (Settings' Personal group, `personalPages` in `packages/peal-web/src/shell/navigation.ts`) open in the settings dialog over the page the person was on; each keeps its address. The workspace's settings stay full pages.
- Opening one from inside the app (the account menu's Profile, Preferences or Notifications, the settings sidebar's rows, a link) pushes its address and draws the dialog over the page that was open, which stays mounted under it as it was. The app root (`PealApp`) follows the Router's locations (`settingsDialogAfter` in `packages/peal-web/src/shell/settings-dialog.ts`): a personal page pushed from a page of the same workspace opens over that page, which the app keeps after the dialog closes; Back or Forward into the entry right after that page opens over it again, even from a later page (a post opened from the Notifications list) or, after a reload, Forward from the page right before it (the app starts with the Router's history entry). Reached any other way (a replace, a jump back over several entries) or opened directly (a reload, a new tab), it opens over the workspace's Home. A push or a replace over the dialog's entry forgets the page under it. Only opening, switching or closing the dialog draws no page transition: the page under it stays.
- A row of the dialog's pages pane changes its page in place: a plain press replaces the address (`Router.replace`), so the dialog stays one history entry; a press with a modifier key opens the link where the browser would. Links inside a page that push another personal page keep the dialog open over the same page.
- When the dialog opened over a page one entry back, Back closes it onto that page, and the close button, Escape and a press on the backdrop do the same (`Router.Back`). Otherwise (an address opened directly, or after a link inside pushed another entry) Back goes to whatever entry comes before, and the close button, Escape and the backdrop put the page under it, or Home, in the dialog's entry (`Router.replace`, without the page's `#hash`, which the Router's typed replace doesn't carry). A second close request while the first one is under way (a double Escape) is dropped, so closing never goes back two entries; the dialog may be closed again once it has faded out, or at once when a block stopped the first one.
- Changing the language on Preferences saves it and loads the app anew in it: the address opened directly then shows the dialog over Home.
- Focus: opening, focus goes to the search field, the first field of the popup; a page's own dialogs (2FA setup, sign out other sessions, delete the account) open above it. Escape closes the topmost layer first: a non-empty search is cleared (the field cancels the key), then a select or a page's dialog, then the settings dialog. Closing gives focus back to what had it before the dialog opened: the account button after the account menu (whose row is gone), or the link that opened it. Tab stays inside while it is open, and the workspace's keys don't fire (`whileModal: false`), but for `mod+k`, which opens the command palette above it, as it does above any modal.
- The search filters the pages by their label in the dialog, as the settings sidebar's does; it and the list shown below `640px` start afresh each time the dialog opens.
- Below `640px` the dialog is a full-screen sheet showing the list or the page: a row shows its page and moves focus to its heading once it is drawn, and the page's back pill ("Account settings") brings the list back with focus on the current row.
- Another page starts at the top: the page's pane is drawn anew for each page, rather than keeping the last one's scroll.

### Agent Page (`/:ws/agent`, `/:ws/agent/:chatId`)

- The chat list is the contextual sidebar's (`AgentChatList`; the drawer's at `880px` and narrower), the chat the panel's. Tab order in the sidebar: the context's ⋯ menu, New chat, then each chat's row (a link) and its `⋯` menu (Favourite / Remove from favourites, Rename, Delete). Choosing a chat keeps focus on its row; in the drawer a plain click closes the drawer and focus goes back to the header's menu button, while modified clicks open the link without closing the drawer.
- New chat (the header's compose button, the drawer's first row) opens the new chat and clears the composer unless a message is on its way; the ⌘J panel's draft stays. Delete asks first (Escape returns focus to the row's `⋯` button); once deleted, focus moves to the next remaining chat row (or the previous one, or "New chat" when the list is empty), and deleting the open chat opens the new chat, clears the composer, and closes the drawer when on narrow viewports.

- In the composer (`uiAgentComposer`, a textarea), Enter sends the message and Shift+Enter is a new line; Enter that ends an input method's composition only confirms the text. It is an element `keydown` handler, so it never reaches the document's listeners. Enter with nothing to send does nothing (no empty line).
- Typing `/` at the start opens the skills menu above the composer; its rows are buttons, reached with Tab.
- A suggestion row (a button) fills the composer with its prompt and sends nothing; Enter or Space on it does the same.
- The ⌘J panel's composer is a one-line field: Enter sends from it.

### Command Palette (`modal` — `uiCommand`)

- `ArrowDown` / `ArrowUp`: Highlight next/previous command (`aria-activedescendant`, focus stays in search input, `loopFocus: true`, `autoHighlight: true`)
- `Enter`: Execute highlighted command or drill into a nested sub-page (Help, workspace switcher, post filter presets, theme picker); a sub-page names itself in a scope chip above the input, and Keyboard shortcuts on the Help page opens the shortcut sheet in the palette's place: `WorkspaceArea` marks the sheet pending (`shortcutsPending`) and opens it when the palette's `Dialog` reports `Settled` closed (`uiCommand`'s `onSettled`), once its popup is gone and focus is back, so closing the sheet gives focus back to what had it before the palette. Opening the palette or the sheet any other way first drops the pending mark, so a palette reopened before the first one settles stays open. Docs, What's new and Status page open in a new tab (`noopener,noreferrer`); the app stays where it was
- `Backspace` (on empty query): Pop nested sub-page back to root palette
- `Escape`: Close palette and restore focus to trigger

### Keyboard Shortcuts Sheet (`modal` — `uiShortcutSheet`)

- Opening it focuses its search field. Typing filters the rows by their label or their keys (`g p`, `gp`, `⌘k`); a key can be named (`cmd k`, `ctrl+k`, `shift`, `option`), and "then" ("puis") between the keys of a sequence is skipped (`g then p`).
- `mod+/`: Close the sheet, from its search field too.
- A swipe down closes it (the kit's `Drawer`), which matters below `sm`, where it is a bottom drawer.
- `Escape`: Clear a non-empty search first; with the search empty, close the sheet and restore focus to what opened it.

## 4. Escape Layer Unwinding

Each press of `Escape` unwinds one layer:

1. Topmost `Dismissal` overlay (`Tooltip` → `PopoverSelect` inside `Popover` → `Popover`/`Menu`/`ContextMenu`/`Select` → `AlertDialog` → `Dialog`/`Drawer`/`uiInspectorPane` below `1024px`/`uiCommand`/`uiShortcutSheet`/`ComposerDialog`/`SettingsDialog`); in list search fields, filter popovers, the shortcut sheet, and the settings dialog (`uiSearchField` with `clearOnEscape: true`), a non-empty search is cleared first before closing an enclosing overlay
2. Open context menu in `PostsPage`
3. Active multi-selection in `PostsPage` (clears `selectedKeys` and `anchorKey`, keeps `activeKey`)
4. Open desktop side inspector (`uiInspectorPane` at `1024px` and wider in `PostsPage` or `MediaPage`) or slide-over Agent drawer

The command palette and the shortcut sheet sit in the same modal layer: opening one closes the other.

When `Escape` closes an overlay (popover, menu, context menu, dialog, drawer, command palette, shortcut sheet), it closes only the topmost one and focus goes back to the element that opened it: the trigger, or for a context menu the element that had focus before it opened.

A trigger (a `uiButton`, the view bar's Filter and Display icon buttons, the rail's workspace switcher and account, a `uiSelect`) keeps its pressed fill while its popover, menu or select is open (`aria-expanded`) and fades it over `150ms` on plain `ease` when the overlay closes (`motionMs.controlFade`, `motionEasing.ease`).

Focus when an overlay opens:

- A dropdown menu opened from the keyboard (Enter, Space, ArrowDown or ArrowUp on its trigger) highlights its first item (its last for ArrowUp); opened with the pointer, focus goes to the menu itself, or to its filter input when it has one. `uiDropdownMenu`'s `openedByKeyboard` gives a menu a shortcut opened the same first-item highlight; the caller clears it when the menu closes, or the next pointer open highlights the first item too. A menu's caller also sets its open submenu (`submenuOpen`) back to none when the menu closes.
- A select opens with focus on the selected option, which sits over the trigger. Inside a `Display` popover, `PopoverSelect` runs with `modal: false` and `alignItemWithTrigger: false` so sibling controls (such as the sort direction toggle) stay accessible while its listbox is open; pressing `Escape` closes only the select listbox and leaves the parent popover open, and a second `Escape` closes the parent popover and returns focus to the Display trigger.
- A confirm dialog (`uiAlertDialog`) opens with focus on the first field of its body when it has one (a type-to-confirm input), otherwise on its safe answer (Cancel, "Keep it"), never on the destructive one. A form dialog (`uiDialog`) opens on its first field. Escape closes it and focus goes back to the element that opened it: its trigger, such as an API key's Revoke button. Once a revoke is confirmed, that button goes, so focus moves to the list of keys. `uiContextMenu` keeps its menu drawn until the kit's close has ended (`mounted`), so the kit's own return runs. A confirm a menu item opened loses that item when the menu closes, and the dialog, already open, doesn't follow the menu's return, so the menu's trigger carries the dialog's `id` (`uiAlertDialog`'s `id`, `uiContextMenu`'s `finalFocusFor`) and takes focus back: a post's row after its row menu's "Cancel the post" or "Discard the draft".
- A context menu opened from the keyboard (the Menu key or Shift+F10) opens below the element it belongs to, aligned to its start and `4px` along x (as at the pointer), and highlights its first item. Escape, or choosing an item, gives focus back to the element that had it before the menu opened; a right click puts focus in the row first, so a menu opened with the pointer gives focus back there too.
- `F6` moves focus into the toast region ("Notifications (F6)") while it holds a toast and, pressed again, back to where it was in the page; the kit's `ToastProvider` provides it. Inside, Tab moves through the toasts and their buttons and Escape closes the focused toast.
- A tooltip opens `500ms` after the pointer rests on its trigger, and at once when the trigger gets keyboard focus. It stays open while the pointer moves from the trigger onto the tooltip and rests there (WCAG 1.4.13), and closes at once when the pointer leaves both, focus moves away, the trigger is pressed or Escape is pressed. It never takes focus. Its keys, when they are one key or a chord, are also the trigger's `aria-keyshortcuts`. On the view bar's Filter and Display icon buttons (`uiIconPopover`) the tooltip doesn't show while their popover is open, and pressing one closes its tooltip.

## 5. Pointer-vs-Keyboard Modality Arbitration

`packages/peal-ui/src/effect/keyboard/modality.ts` prevents stationary pointers from stealing row highlight during keyboard navigation in `KeymapProvider` and `uiDataList` / `PostsPage`:

- Keyboard navigation (`j`, `k`, `Shift+J`, `Shift+K` in `PostsPage`, and matched bindings in `KeymapProvider`) switches modality to `"keyboard"` and clears any prior pointer origin so sub-threshold pointer jitter cannot accumulate across keypresses.
- While modality is `"keyboard"`, `uiDataList` sets `data-modality="keyboard"` (suppressing CSS row hover highlight and hover-only checkbox reveal, and drawing the cursor's ring on the active row), and `PostsPage.HoveredRow` ignores `pointerenter` (it also ignores `pointerenter` while a row context menu is open).
- `uiDataList` and `KeymapProvider` attach `pointermove` and `pointerdown` listeners only while modality is `"keyboard"`.
- Modality returns to `"pointer"` after `pointermove` moves at least `4px` Manhattan distance from the recorded pointer origin, or on an explicit `pointerdown` / row click.

## 6. State Preservation & Hydration Safety

- Components holding secrets (`Schema.Redacted`) isolate secret input state in leaf components so parent route models stay serializable and hydrate cleanly during SSR. `KeymapProvider` opts out of state restoration with `restore: false`.
- Pages with URL-backed view/filter/display state (`PostsPage`, `ChannelsPage`, `MediaPage`, `InboxList`) synchronize discrete tab, filter, layout, ordering, and clear actions via `Router.replace` from live model state (never replacing history on every search keystroke) and subscribe to `FollowedAddress` so browser Back/Forward navigation updates the mounted page cleanly. On `PostsPage`, choosing a view-matching status (`draft`, `scheduled`, `pendingApproval`) from the Filter popover keeps the matching view tab's `aria-current="page"` in sync, and the `Scheduled` tab filters server-side via `status: "scheduled"`. On `InboxList`, `ClearedFilters` resets only the active view's filters and closes the Filter popover.
- Pages with in-flight submission/upload or modal state (`WorkspaceArea`, `PostsPage`, `PostComposerPage`, `MediaPage`, `InboxList`, `AgentChatList`, `AgentPage`) define `restore` sanitizers that clear transient flags (`bulkBusy`, `submitting`, open overlays with the command palette's and the shortcut sheet's queries and a shortcut sheet still pending on the palette, uploading attachments, and keyboard modality).

## 7. Signed-out pages' focus

The signed-out pages (`/login` and its second step, `/signup`, `/forgot-password`, `/reset-password`, `/verify-email`, `/confirm-email`, `/invitations/:id`, `/device`) and the workspace creation form (DESIGN.md, Signed-out pages):

- On submit the browser checks what it can (a required field, an email's shape, a new password's `12` characters) and focuses the first invalid field; nothing is sent until they pass.
- When the server refuses what one field holds (an invalid email, a password too short or too long, an address already in use, a wrong code, the device code), its error shows under the field and focus moves to that field (`HtmlCommand.focus` on the field's ref), whose `aria-describedby` reads the error; the error itself is no alert, so it is read once. A refusal about no one field ("The email or the password is incorrect.", a rate limit) is the form's alert above the main action, and focus stays where it was.
- On `/device`, when a session that ended (`401`) swaps Allow for "Sign in", focus moves to that link (`HtmlCommand.focus` on `DeviceSignInLink`), which took the place of the button just pressed (WCAG 2.4.3); the form's alert above it says why.
- When a form gives way to the next form on the same page (the password to the second step's code), focus moves to the new form's first field.
- When a form gives way to its status on the same page (Check your inbox after signing up or asking for a reset link, Email confirmed, a reset or confirmation link that no longer works, the command line connected), focus moves to the page's `h1` (`tabindex="-1"`, `SignedOutHeading`), so a screen reader reads the new state.
