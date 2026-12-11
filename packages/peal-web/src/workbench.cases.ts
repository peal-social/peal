import { DateTime, Effect, Layer, Option, Redacted, Schema, Stream } from "effect";
import { Command, Query, Router, UiSchema } from "effect/ui";
import type { View } from "effect/ui";
import { Html, HtmlCommand } from "effect/ui/html";
import { Toaster } from "effect/ui/kit";
import { Case } from "effect/ui/testing";
import {
  Activity,
  ArrowRightLeft,
  ArrowUpRight,
  Bell,
  BookOpen,
  Calendar as CalendarIcon,
  Box,
  ChevronLeft,
  ChevronRight,
  Copy,
  Ellipsis,
  HelpCircle,
  Inbox,
  Keyboard,
  LayoutList,
  LifeBuoy,
  ListFilter,
  Link2,
  LoaderCircle,
  MessageSquare,
  Music,
  Pencil,
  PenSquare,
  Plus,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  Sparkles,
  SquarePen,
  Star,
  Trash2,
  Upload,
} from "lucide";
import { Slug } from "peal-domain-access/Workspace/Slug.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { platformMark } from "peal-ui/effect/brand-mark";
import { uiBarChart, uiLineChart } from "peal-ui/effect/chart";
import {
  emptyAdsIllustration,
  emptyAnalyticsIllustration,
  emptyAssistantIllustration,
  emptyAuditIllustration,
  emptyAutomationsIllustration,
  emptyBillingIllustration,
  emptyBlogsIllustration,
  emptyChannelsIllustration,
  emptyInboxIllustration,
  emptyLinksIllustration,
  emptyMediaIllustration,
  emptyMembersIllustration,
  emptyMessagesIllustration,
  emptyNotificationsIllustration,
  emptyPostsIllustration,
  emptyReviewsIllustration,
  emptySearchIllustration,
  emptySecurityIllustration,
  emptyTagsIllustration,
  emptyWebhooksIllustration,
} from "peal-ui/effect/empty-illustrations";
import { icon } from "peal-ui/effect/icon";
import {
  initialListSelection,
  ListSelectionState,
  toggleSelected,
} from "peal-ui/effect/keyboard/list-selection";
import { uiShortcutSheet } from "peal-ui/effect/keyboard/shortcut-sheet";
import {
  uiAccordion,
  uiAlertDialog,
  uiCalendar,
  uiCombobox,
  uiCommand,
  uiContextMenu,
  uiDatePicker,
  uiDialog,
  uiDrawer,
  uiDropdownMenu,
  uiIconMenu,
  uiPopover,
  uiSelect,
  uiTabs,
  uiTooltip,
  withTooltips,
} from "peal-ui/effect/overlays";
import type { CommandItem } from "peal-ui/effect/overlays";
import { IconPopover } from "peal-ui/effect/overlays/icon-popover";
import {
  uiAlert,
  uiAvatar,
  uiBadge,
  uiButton,
  uiCard,
  uiCardContent,
  uiCardDescription,
  uiCardFooter,
  uiCardHeader,
  uiCardTitle,
  uiCheckbox,
  uiEmptyState,
  uiField,
  uiFieldset,
  uiFileDrop,
  uiFileDropArea,
  uiFileInput,
  uiForm,
  uiInput,
  uiKbd,
  uiKbdSequence,
  uiLinkButton,
  uiListFrame,
  uiListToolbar,
  uiNativeSelect,
  uiProgress,
  uiRadioGroup,
  uiScrollArea,
  uiSearchField,
  uiSelectionBar,
  uiSeparator,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsRow,
  uiSkeleton,
  uiSlider,
  uiSwitch,
  uiTable,
  uiTableBody,
  uiTableCell,
  uiTableHead,
  uiTableHeader,
  uiTableRow,
  uiAvatarEmpty,
  uiTag,
  uiTagGroup,
  uiTextarea,
  uiThemeToggle,
} from "peal-ui/effect/primitives";
import { uiCollapsible } from "peal-ui/effect/primitives/collapsible";
import {
  uiCopyButton,
  uiFilterChip,
  uiKeyValueRow,
  uiMetricTile,
  uiStatusDot,
} from "peal-ui/effect/primitives/display";
import type { StatusTone } from "peal-ui/effect/primitives/display";
import { uiToggle, uiToggleGroup } from "peal-ui/effect/primitives/toggle";
import { uiToolbar } from "peal-ui/effect/primitives/toolbar";
import { withToasts } from "peal-ui/effect/toast";
import {
  uiAgentComposer,
  uiAgentNewChat,
  uiAgentPersonMessage,
  uiAgentReply,
  uiAgentSuggestion,
  uiAgentSuggestions,
  uiAgentThread,
  uiAgentWidgetCard,
} from "peal-ui/effect/workspace/agent-page";
import {
  CalendarMore,
  uiCalendarDay,
  uiCalendarEventList,
  uiCalendarGrid,
  uiCalendarToolbar,
} from "peal-ui/effect/workspace/calendar";
import { uiComposerDialog } from "peal-ui/effect/workspace/composer-dialog";
import { uiDataGroup, uiDataList, uiDataRow } from "peal-ui/effect/workspace/data-list";
import {
  propertyButtonClass,
  uiCommentComposer,
  uiCommentRow,
  uiDetailPage,
  uiDetailSection,
  uiPropertyRow,
  uiPropertySection,
  uiPropertyValue,
} from "peal-ui/effect/workspace/detail-page";
import {
  uiBottomBar,
  uiContextCompose,
  uiContextHeader,
  uiContextList,
  uiRail,
  uiRailAccount,
  uiRailItem,
  uiRailSwitcher,
} from "peal-ui/effect/workspace/rail";
import { uiSettingsDialog } from "peal-ui/effect/workspace/settings-dialog";
import { uiWorkspaceShell } from "peal-ui/effect/workspace/shell";
import {
  uiSettingsSidebar,
  uiSidebarItem,
  uiSidebarSection,
} from "peal-ui/effect/workspace/sidebar";
import { uiInspectorPane, uiSplitPane } from "peal-ui/effect/workspace/split-pane";
import { uiViewBar, uiViewTabs } from "peal-ui/effect/workspace/view-bar";
import { calendarPx } from "peal-ui/lib/design-tokens";
import { applyTheme } from "peal-ui/lib/theme";
import type { ThemePreference } from "peal-ui/lib/theme";
import { agentSuggestionsOf } from "#agent/suggestions.ts";
import type { AgentSuggestion } from "#agent/suggestions.ts";
import {
  activityView,
  analyticsWidgetCard,
  widgetBreakdown,
  widgetEmpty,
  widgetMetric,
} from "#analytics/widget-view.ts";
import type { Figures } from "#analytics/widgets.ts";
import { AccessUI, PublishingUI, ReviewVisitorUI } from "#api/domain-ui.ts";
import { NewEntitySuffix } from "#api/entity-ids.ts";
import { commandFailureAlert } from "#api/ui-errors.ts";
import { ShowToastCommand, SignInSettingsQuery } from "#app-context.ts";
import {
  AuthAcceptInvitationCommand,
  AuthApproveDeviceCommand,
  AuthOAuthConsentCommand,
  AuthOAuthContinueCommand,
  AuthRequestPasswordResetCommand,
  AuthSignInCommand,
  AuthSignInProviderCommand,
  AuthSignUpCommand,
  AuthVerifyTotpCommand,
  TakeSignedOutNoticeCommand,
} from "#auth/commands.ts";
import { ReadRouterHashCommand } from "#browser/router-commands.ts";
import {
  CompleteAdsCallbackCommand,
  CompletePlatformCallbackCommand,
  RememberConnectLinkCommand,
  SubmitAdsChoiceCommand,
  SubmitPlatformChoiceCommand,
} from "#browser/storage-commands.ts";
import type { Channel } from "#channels/accounts.ts";
import { channelListView, channelRowView } from "#channels/channel-row.ts";
import { CatalogSearchInput, catalogView } from "#channels/connect-view.ts";
import { agents } from "#home/agents.ts";
import { homeView } from "#home/home-view.ts";
import { createTranslator } from "#i18n/translator.ts";
import { authorAvatar, formatTimestamp, replyComposer, sentRow } from "#inbox/inbox-detail.ts";
import { inboxConversationRow, inboxReviewRow, inboxThreadRow } from "#inbox/inbox-rows.ts";
import { replyFit } from "#inbox/reply-text.ts";
import { ForgotPasswordPage, InvitationPage, LoginPage, SignupPage } from "#pages/auth.ts";
import { NewChannelSecretForm, platformPageView } from "#pages/channels.ts";
import { AdsConnectCallbackPage, PlatformConnectCallbackPage } from "#pages/connect-callback.ts";
import { CalendarEvent } from "#pages/posts/calendar-event.ts";
import {
  ConnectLinkPage,
  ContractPage,
  DevicePage,
  OAuthConsentPage,
  OAuthWorkspacePage,
  renderDataDeletionPage,
  ReviewPage,
} from "#pages/public.ts";
import { workspaceFrame } from "#pages/shell.ts";
import { notFoundPage } from "#pages/signed-out.ts";
import { staffHealthCard, staffQueueCard } from "#pages/staff/operations.ts";
import { staffAccountRow } from "#pages/staff/workspaces.ts";
import { AppRoute } from "#routes.ts";
import { settingsSidebarGroupsOf } from "#shell/settings-sidebar.ts";
import { staffPage, staffRows, staffSearchForm } from "#staff/layout.ts";
import { studioEditorView } from "#studio/editor-view.ts";
import type { StudioEditorClip, StudioLibraryFile } from "#studio/editor-view.ts";
import { permissionsOf } from "#workspaces/permissions.ts";

class ApplyWorkbenchThemeCommand extends Command.Service<ApplyWorkbenchThemeCommand>()(
  "peal/workbench/ApplyTheme",
  {
    args: Schema.Struct({
      preference: Schema.Literals(["system", "light", "dark"]),
    }),
    success: Schema.Void,
  },
) {
  static readonly layer = this.toLayer(
    Effect.succeed(({ preference }) =>
      Effect.sync(() => {
        applyTheme(preference);
      }),
    ),
  );
}

const WorkbenchServicesLayer = Layer.mergeAll(
  ApplyWorkbenchThemeCommand.layer,
  Layer.provideMerge(ShowToastCommand.layer, Toaster.layer),
);

const FIXED_MONTH = DateTime.makeUnsafe("2026-12-01T00:00:00Z");
const FIXED_TODAY = DateTime.makeUnsafe("2026-12-06T00:00:00Z");

// ---------------------------------------------------------------------------
// 1. Primitives & Controls Workbench
// ---------------------------------------------------------------------------

const PrimitivesMsg = UiSchema.TaggedEnum({
  ChangedNativeSelect: { value: Schema.String },
  ChangedRadio: { value: Schema.String },
  ChangedSelectCompact: { value: Schema.String },
  ChangedSelectDefault: { value: Schema.String },
  ChangedSlider: { value: Schema.Finite },
  ChangedTheme: { preference: Schema.Literals(["system", "light", "dark"]) },
  ChangedToggleGroup: { value: Schema.Array(Schema.String) },
  ClosedSelectCompact: {},
  ClosedSelectDefault: {},
  CopiedText: {},
  OpenedSelectCompact: {},
  OpenedSelectDefault: {},
  PickedFiles: { count: Schema.Finite },
  SubmittedForm: {},
  ToggledCheckbox: { checked: Schema.Boolean },
  ToggledCollapsible: { open: Schema.Boolean },
  ToggledSwitchCompact: { checked: Schema.Boolean },
  ToggledSwitchDefault: { checked: Schema.Boolean },
  ToggledToggle: { pressed: Schema.Boolean },
  TypedEmail: { value: Schema.String },
  TypedFilter: { value: Schema.String },
  TypedNotes: { value: Schema.String },
  TypedSearch: { value: Schema.String },
});

const PrimitivesModel = Schema.Struct({
  checkboxChecked: Schema.Boolean,
  collapsibleOpen: Schema.Boolean,
  copied: Schema.Boolean,
  email: Schema.String,
  fileCount: Schema.Finite,
  filter: Schema.String,
  formSubmitted: Schema.Boolean,
  nativeSelect: Schema.String,
  notes: Schema.String,
  radio: Schema.String,
  search: Schema.String,
  selectCompact: Schema.String,
  selectCompactOpen: Schema.Boolean,
  selectDefault: Schema.String,
  selectDefaultOpen: Schema.Boolean,
  slider: Schema.Finite,
  switchCompact: Schema.Boolean,
  switchDefault: Schema.Boolean,
  theme: Schema.Literals(["system", "light", "dark"]),
  toggleGroup: Schema.Array(Schema.String),
  togglePressed: Schema.Boolean,
});

const workbenchButtonStates: readonly {
  readonly hover: string;
  readonly label: string;
  readonly pressed: string;
  readonly variant: "brand" | "default" | "destructive" | "ghost" | "outline" | "secondary";
}[] = [
  { hover: "bg-brand-hover", label: "Brand", pressed: "bg-brand-pressed", variant: "brand" },
  { hover: "bg-primary/88", label: "Default", pressed: "bg-primary/88", variant: "default" },
  {
    hover: "bg-control-hover text-foreground",
    label: "Secondary",
    pressed: "bg-control-hover text-foreground shadow-control-ring-pressed",
    variant: "secondary",
  },
  {
    hover: "bg-control-hover text-foreground",
    label: "Outline",
    pressed: "bg-control-hover text-foreground shadow-control-ring-pressed",
    variant: "outline",
  },
  {
    hover: "bg-control-hover text-foreground",
    label: "Ghost",
    pressed: "bg-control-hover text-foreground",
    variant: "ghost",
  },
  {
    hover: "bg-destructive/15",
    label: "Destructive",
    pressed: "bg-destructive/15",
    variant: "destructive",
  },
];

const workbenchInputStates: readonly {
  readonly className: string;
  readonly disabled: boolean;
  readonly invalid: boolean;
  readonly label: string;
  readonly readOnly: boolean;
  readonly value: string;
}[] = [
  { className: "", disabled: false, invalid: false, label: "Rest", readOnly: false, value: "" },
  {
    className: "border-input-hover",
    disabled: false,
    invalid: false,
    label: "Hover",
    readOnly: false,
    value: "",
  },
  {
    className: "border-input-hover outline-1 -outline-offset-1 outline-brand-focus",
    disabled: false,
    invalid: false,
    label: "Focus",
    readOnly: false,
    value: "Northwind",
  },
  { className: "", disabled: false, invalid: true, label: "Invalid", readOnly: false, value: "N" },
  {
    className: "",
    disabled: true,
    invalid: false,
    label: "Disabled",
    readOnly: false,
    value: "Northwind Studio",
  },
  {
    className: "",
    disabled: false,
    invalid: false,
    label: "Read-only",
    readOnly: true,
    value: "Northwind Studio",
  },
];

/** Switch and checkbox states for the workbench (DESIGN.md, Switches and checkboxes). */
const workbenchToggleStates: readonly {
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly focus: boolean;
  readonly indeterminate: boolean;
  readonly label: string;
}[] = [
  { checked: false, disabled: false, focus: false, indeterminate: false, label: "Off" },
  { checked: true, disabled: false, focus: false, indeterminate: false, label: "On" },
  { checked: false, disabled: false, focus: false, indeterminate: true, label: "Mixed" },
  { checked: true, disabled: true, focus: false, indeterminate: false, label: "Disabled" },
  { checked: false, disabled: false, focus: true, indeterminate: false, label: "Focus" },
];

export const PrimitivesWorkbench = Html.component({
  message: PrimitivesMsg,
  model: PrimitivesModel,
  name: "PrimitivesWorkbench",
}).make({
  init: () => ({
    checkboxChecked: true,
    collapsibleOpen: true,
    copied: false,
    email: "alex@peal.social",
    fileCount: 0,
    filter: "launch week",
    formSubmitted: false,
    nativeSelect: "scheduled",
    notes: "Launch thread copy ready for review.",
    radio: "immediate",
    search: "",
    selectCompact: "priority",
    selectCompactOpen: false,
    selectDefault: "utc",
    selectDefaultOpen: false,
    slider: 24,
    switchCompact: true,
    switchDefault: true,
    theme: "system" as ThemePreference,
    toggleGroup: ["list"],
    togglePressed: false,
  }),
  update: {
    ChangedNativeSelect: ($, { value }) => $.evolve({ nativeSelect: value }),
    ChangedRadio: ($, { value }) => $.evolve({ radio: value }),
    ChangedSelectCompact: ($, { value }) =>
      $.evolve({ selectCompact: value, selectCompactOpen: false }),
    ChangedSelectDefault: ($, { value }) =>
      $.evolve({ selectDefault: value, selectDefaultOpen: false }),
    ChangedSlider: ($, { value }) => $.evolve({ slider: value }),
    ChangedTheme: ($, { preference }) =>
      $.evolve({ theme: preference }).run(
        ApplyWorkbenchThemeCommand.make({ preference }).pipe(Command.asNoop),
      ),
    ChangedToggleGroup: ($, { value }) =>
      $.evolve({ toggleGroup: value.length > 0 ? [...value] : $.model.toggleGroup }),
    ClosedSelectCompact: ($) => $.evolve({ selectCompactOpen: false }),
    ClosedSelectDefault: ($) => $.evolve({ selectDefaultOpen: false }),
    CopiedText: ($) => $.evolve({ copied: (c) => !c }),
    OpenedSelectCompact: ($) => $.evolve({ selectCompactOpen: true }),
    OpenedSelectDefault: ($) => $.evolve({ selectDefaultOpen: true }),
    PickedFiles: ($, { count }) => $.evolve({ fileCount: count }),
    SubmittedForm: ($) => $.evolve({ formSubmitted: true }),
    ToggledCheckbox: ($, { checked }) => $.evolve({ checkboxChecked: checked }),
    ToggledCollapsible: ($, { open }) => $.evolve({ collapsibleOpen: open }),
    ToggledSwitchCompact: ($, { checked }) => $.evolve({ switchCompact: checked }),
    ToggledSwitchDefault: ($, { checked }) => $.evolve({ switchDefault: checked }),
    ToggledToggle: ($, { pressed }) => $.evolve({ togglePressed: pressed }),
    TypedEmail: ($, { value }) => $.evolve({ email: value }),
    TypedFilter: ($, { value }) => $.evolve({ filter: value }),
    TypedNotes: ($, { value }) => $.evolve({ notes: value }),
    TypedSearch: ($, { value }) => $.evolve({ search: value }),
  },
  view: (h, model) =>
    h.div
      .attr("data-slot", "workbench-primitives")
      .class("min-h-dvh bg-canvas p-8 text-foreground")
      .children(
        h.div.class("mx-auto flex max-w-4xl flex-col gap-8").children(
          h.header.class("flex flex-wrap items-center justify-between gap-4").children(
            h.div
              .class("flex flex-col gap-0.5")
              .children(
                h.h1.class("text-base font-semibold tracking-tight").children("Peal UI Primitives"),
                h.p
                  .class("text-ui text-ink-tertiary")
                  .children(
                    "Buttons, inputs, selects, switches, radios, sliders, fields & toggles",
                  ),
              ),
            uiThemeToggle(h, {
              onChange: (preference) => PrimitivesMsg.ChangedTheme({ preference }),
              preference: model.theme,
            }),
          ),
          // Loading placeholders: invisible for 300ms, then fading in, so the
          // case shows them only once the page has been open that long; the
          // darkTheme and lightTheme cases show them in each theme.
          h.section
            .attr("data-slot", "workbench-skeletons")
            .class("hairline rounded-card bg-card p-5 shadow-panel flex flex-col gap-4")
            .children(
              h.h2.class("text-ui font-medium text-ink-muted").children("Loading placeholders"),
              h.div
                .class("flex items-center gap-3")
                .children(uiSkeleton(h, "size-5.5 rounded-sm"), uiSkeleton(h, "h-6 w-48")),
              h.div
                .class("flex flex-col gap-2")
                .children(
                  uiSkeleton(h, "h-3 w-2/3"),
                  uiSkeleton(h, "h-3 w-1/2"),
                  uiSkeleton(h, "h-9 w-full"),
                ),
            ),
          h.section
            .class("hairline rounded-card bg-card p-5 shadow-panel flex flex-col gap-4")
            .children(
              h.h2
                .class("text-ui font-medium text-ink-muted")
                .children("Buttons — variants & sizes"),
              // Each variant at rest, under the pointer, pressed (or open),
              // disabled and loading. Hover and pressed are drawn with the
              // classes the pointer would add, so the case shows them still.
              h.div
                .attr("data-slot", "workbench-button-states")
                .class("flex flex-col gap-2")
                .children(
                  ...workbenchButtonStates.map((row) =>
                    h.div
                      .key(row.variant)
                      .class("flex flex-wrap items-center gap-2")
                      .children(
                        h.span.class("w-24 text-ui-xs text-ink-tertiary").children(row.label),
                        uiButton(h, { variant: row.variant }).children("Rest"),
                        uiButton(h, { className: row.hover, variant: row.variant }).children(
                          "Hover",
                        ),
                        uiButton(h, { className: row.pressed, variant: row.variant }).children(
                          "Pressed",
                        ),
                        // A toggle button that is on (aria-pressed).
                        (row.variant === "secondary" ||
                          row.variant === "outline" ||
                          row.variant === "ghost") &&
                          uiButton(h, { pressed: true, variant: row.variant }).children("On"),
                        uiButton(h, { disabled: true, variant: row.variant }).children("Disabled"),
                        uiButton(h, { disabled: true, variant: row.variant })
                          .attr("aria-busy", "true")
                          .children(
                            icon(h, LoaderCircle, "size-3.5 motion-safe:animate-spin"),
                            "Loading",
                          ),
                      ),
                  ),
                  h.div.class("flex flex-wrap items-center gap-2").children(
                    h.span.class("w-24 text-ui-xs text-ink-tertiary").children("Inline link"),
                    uiLinkButton(h, {
                      href: "#preview",
                      size: "inline",
                      variant: "link",
                    }).children("Read more", icon(h, ArrowUpRight, "size-3")),
                    uiButton(h, { variant: "link" }).children("Link 32px"),
                    uiLinkButton(h, { href: "#preview", variant: "outline" }).children(
                      "Link button",
                    ),
                  ),
                ),
              h.div.class("flex flex-wrap items-center gap-2").children(
                uiButton(h, { size: "xs", variant: "brand" }).children(
                  icon(h, Plus, "size-3.5"),
                  "XS 28px",
                ),
                uiButton(h, { size: "sm", variant: "ghost" }).children(
                  icon(h, Plus, "size-3.5"),
                  "New post",
                ),
                uiButton(h, { size: "sm", variant: "outline" }).children("SM 28px"),
                uiButton(h, { size: "default", variant: "secondary" }).children("Default 32px"),
                uiButton(h, { size: "lg", variant: "brand" }).children("LG 38px"),
                uiButton(h, {
                  ariaLabel: "Add XS",
                  size: "icon-xs",
                  variant: "secondary",
                }).children(icon(h, Plus, "size-3.5")),
                uiButton(h, { ariaLabel: "Add SM", size: "icon-sm", variant: "ghost" }).children(
                  icon(h, Plus, "size-3.5"),
                ),
                uiButton(h, { ariaLabel: "Add", size: "icon", variant: "outline" }).children(
                  icon(h, Plus, "size-4"),
                ),
                uiCopyButton(h, {
                  copied: model.copied,
                  copiedLabel: "Copied",
                  label: "Copy token",
                  onCopy: PrimitivesMsg.CopiedText(),
                }),
              ),
              h.div.class("flex flex-wrap items-center gap-3").children(
                uiToolbar(h, {
                  ariaLabel: "Sample toolbar",
                  controls: [
                    {
                      icon: Search,
                      kind: "button",
                      label: "Filter",
                      onPress: PrimitivesMsg.CopiedText(),
                      value: "filter",
                      variant: "ghost",
                    },
                    {
                      icon: SlidersHorizontal,
                      kind: "button",
                      label: "Display",
                      onPress: PrimitivesMsg.CopiedText(),
                      value: "display",
                      variant: "outline",
                    },
                    { kind: "separator" },
                    {
                      icon: Plus,
                      kind: "button",
                      label: "New post",
                      onPress: PrimitivesMsg.SubmittedForm(),
                      value: "new",
                      variant: "brand",
                    },
                  ],
                  key: "wb-toolbar",
                }),
                uiToggle(h, {
                  children: [h.span.children("Auto-queue")],
                  onToggle: (pressed) => PrimitivesMsg.ToggledToggle({ pressed }),
                  pressed: model.togglePressed,
                }),
                uiToggleGroup(h, {
                  ariaLabel: "Layout pill",
                  items: [
                    { icon: LayoutList, label: "List", value: "list" },
                    { icon: CalendarIcon, label: "Calendar", value: "calendar" },
                  ],
                  key: "wb-toggle-pill",
                  onChange: (value) => PrimitivesMsg.ChangedToggleGroup({ value: [...value] }),
                  value: model.toggleGroup,
                  variant: "pill",
                }),
                uiToggleGroup(h, {
                  ariaLabel: "Layout segmented",
                  items: [
                    { label: "List", value: "list" },
                    { label: "Board", value: "board" },
                  ],
                  key: "wb-toggle-seg",
                  onChange: (value) => PrimitivesMsg.ChangedToggleGroup({ value: [...value] }),
                  value: model.toggleGroup,
                  variant: "segmented",
                }),
              ),
            ),
          uiForm(
            h,
            {
              className: "hairline rounded-card bg-card p-5 shadow-panel",
              key: "wb-form",
              onSubmit: () => PrimitivesMsg.SubmittedForm(),
            },
            uiFieldset(
              h,
              {
                description: "Controlled Effect UI inputs, selects, and form bindings.",
                key: "wb-fieldset",
                legend: "Form controls",
              },
              h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-2").children(
                uiField(h, {
                  control: (bind) =>
                    bind(
                      uiInput(h, {
                        onUpdate: (value) => PrimitivesMsg.TypedEmail({ value }),
                        placeholder: "you@peal.social",
                        type: "email",
                        value: model.email,
                      }),
                    ),
                  description: "32px tall, a 1px border, 8px radius.",
                  key: "wb-email-field",
                  label: "Work email",
                  required: true,
                }),
                h.div
                  .attr("data-slot", "workbench-search-fields")
                  .class("flex flex-col gap-1.5")
                  .children(
                    h.span.class("text-ui font-medium").children("Search field (28px pill)"),
                    uiSearchField(h, {
                      ariaLabel: "Filter campaigns",
                      name: "wb-search-empty",
                      onUpdate: (value) => PrimitivesMsg.TypedSearch({ value }),
                      placeholder: "Filter by name…",
                      value: model.search,
                    }),
                    uiSearchField(h, {
                      ariaLabel: "Filter posts",
                      name: "wb-search-filled",
                      onUpdate: (value) => PrimitivesMsg.TypedFilter({ value }),
                      placeholder: "Filter by name…",
                      value: model.filter,
                    }),
                  ),
              ),
              // Text input states. Hover and focus are drawn with the classes
              // the pointer and focus would add, so the case shows them still.
              h.div
                .attr("data-slot", "workbench-input-states")
                .class("grid grid-cols-2 gap-3 sm:grid-cols-3")
                .children(
                  ...workbenchInputStates.map((state) =>
                    h.div
                      .key(state.label)
                      .class("flex flex-col gap-1.5")
                      .children(
                        h.span
                          .class("text-ui-xs font-medium text-ink-tertiary")
                          .children(state.label),
                        uiInput(h, {
                          ariaLabel: `Channel name (${state.label})`,
                          className: state.className,
                          disabled: state.disabled,
                          invalid: state.invalid,
                          name: `wb-input-${state.label.toLowerCase()}`,
                          onUpdate: (value) => PrimitivesMsg.TypedEmail({ value }),
                          placeholder: "Northwind Studio",
                          readOnly: state.readOnly,
                          value: state.value,
                        }),
                      ),
                  ),
                ),
              h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-3").children(
                h.div.class("flex flex-col gap-1.5").children(
                  h.span
                    .class("text-ui-xs font-medium text-ink-tertiary")
                    .children("Input SM (30px)"),
                  uiInput(h, {
                    ariaLabel: "Compact input sm",
                    name: "wb-input-sm",
                    onUpdate: (value) => PrimitivesMsg.TypedSearch({ value }),
                    placeholder: "30px small input…",
                    size: "sm",
                    value: model.search,
                  }),
                ),
                h.div.class("flex flex-col gap-1.5").children(
                  h.span
                    .class("text-ui-xs font-medium text-ink-tertiary")
                    .children("Input XS (28px)"),
                  uiInput(h, {
                    ariaLabel: "Compact input xs",
                    name: "wb-input-xs",
                    onUpdate: (value) => PrimitivesMsg.TypedSearch({ value }),
                    placeholder: "28px xs input…",
                    size: "xs",
                    value: model.search,
                  }),
                ),
                h.div.class("flex flex-col gap-1.5").children(
                  h.span
                    .class("text-ui-xs font-medium text-ink-tertiary")
                    .children("Input plain (borderless)"),
                  h.div.class("hairline rounded-lg bg-surface-1 px-2.5").children(
                    uiInput(h, {
                      ariaLabel: "Plain input",
                      className: "h-8 text-ui",
                      name: "wb-input-plain",
                      onUpdate: (value) => PrimitivesMsg.TypedSearch({ value }),
                      placeholder: "Borderless input…",
                      value: model.search,
                      variant: "plain",
                    }),
                  ),
                ),
              ),
              h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-4").children(
                h.div.class("flex flex-col gap-1.5").children(
                  h.span.class("text-ui font-medium").children("Native select (32px)"),
                  uiNativeSelect(h, {
                    ariaLabel: "Status",
                    name: "wb-native-select",
                    onChange: (value) => PrimitivesMsg.ChangedNativeSelect({ value }),
                    options: [
                      { label: "Scheduled", value: "scheduled" },
                      { label: "Draft", value: "draft" },
                      { label: "Published", value: "published" },
                    ],
                    value: model.nativeSelect,
                  }),
                ),
                h.div.class("flex flex-col gap-1.5").children(
                  h.span.class("text-ui font-medium").children("Select trigger (30px)"),
                  uiSelect(h, {
                    ariaLabel: "Timezone",
                    items: [
                      { label: "UTC", value: "utc" },
                      { label: "Europe/Paris", value: "paris" },
                      { label: "America/New_York", value: "ny" },
                    ],
                    key: "wb-select-default",
                    onChange: (value) => PrimitivesMsg.ChangedSelectDefault({ value }),
                    onClose: () => PrimitivesMsg.ClosedSelectDefault(),
                    onOpen: () => PrimitivesMsg.OpenedSelectDefault(),
                    open: model.selectDefaultOpen,
                    value: model.selectDefault,
                  }),
                ),
                h.div.class("flex flex-col gap-1.5").children(
                  h.span.class("text-ui font-medium").children("Select trigger, hover"),
                  uiSelect(h, {
                    ariaLabel: "Timezone (hover)",
                    className: "bg-control-hover",
                    items: [{ label: "Europe/Paris", value: "paris" }],
                    key: "wb-select-hover",
                    onChange: () => PrimitivesMsg.ClosedSelectDefault(),
                    onClose: () => PrimitivesMsg.ClosedSelectDefault(),
                    onOpen: () => PrimitivesMsg.ClosedSelectDefault(),
                    open: false,
                    value: "paris",
                  }),
                ),
                h.div.class("flex flex-col gap-1.5").children(
                  h.span.class("text-ui font-medium").children("Select trigger XS (24px)"),
                  uiSelect(h, {
                    ariaLabel: "Ordering",
                    items: [
                      { label: "Priority", value: "priority" },
                      { label: "Updated", value: "updated" },
                      { label: "Created", value: "created" },
                    ],
                    key: "wb-select-compact",
                    onChange: (value) => PrimitivesMsg.ChangedSelectCompact({ value }),
                    onClose: () => PrimitivesMsg.ClosedSelectCompact(),
                    onOpen: () => PrimitivesMsg.OpenedSelectCompact(),
                    open: model.selectCompactOpen,
                    size: "xs",
                    value: model.selectCompact,
                  }),
                ),
              ),
              uiTextarea(h, {
                ariaLabel: "Post caption",
                name: "wb-textarea-caption",
                onUpdate: (value) => PrimitivesMsg.TypedNotes({ value }),
                rows: 3,
                value: model.notes,
              }),
              h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-3").children(
                h.div.class("flex flex-col gap-3").children(
                  h.label.class("flex items-center gap-2 text-ui").children(
                    uiCheckbox(h, {
                      ariaLabel: "Notify reviewers",
                      checked: model.checkboxChecked,
                      id: "wb-checkbox",
                      onToggle: (checked) => PrimitivesMsg.ToggledCheckbox({ checked }),
                    }),
                    "Notify reviewers",
                  ),
                  h.label.class("flex items-center gap-2 text-ui").children(
                    uiSwitch(h, {
                      ariaLabel: "Auto-publish (30x20)",
                      checked: model.switchDefault,
                      id: "wb-switch-default",
                      onToggle: (checked) => PrimitivesMsg.ToggledSwitchDefault({ checked }),
                      size: "default",
                    }),
                    "Switch 30×20",
                  ),
                  h.label.class("flex items-center gap-2 text-ui").children(
                    uiSwitch(h, {
                      ariaLabel: "Create more (22x14)",
                      checked: model.switchCompact,
                      id: "wb-switch-compact",
                      onToggle: (checked) => PrimitivesMsg.ToggledSwitchCompact({ checked }),
                      size: "sm",
                    }),
                    "Switch 22×14",
                  ),
                  h.label.class("flex items-center gap-2 text-ui").children(
                    uiSwitch(h, {
                      ariaLabel: "Unchecked switch (30x20)",
                      checked: !model.switchDefault,
                      id: "wb-switch-unchecked",
                      onToggle: (checked) =>
                        PrimitivesMsg.ToggledSwitchDefault({ checked: !checked }),
                      size: "default",
                    }),
                    "Switch unchecked",
                  ),
                ),
                uiRadioGroup(h, {
                  ariaLabel: "Publishing cadence",
                  items: [
                    {
                      description: "Publish right after approval",
                      label: "Immediate",
                      value: "immediate",
                    },
                    {
                      description: "Place in next open queue slot",
                      label: "Queue",
                      value: "queue",
                    },
                  ],
                  key: "wb-radio",
                  onChange: (value) => PrimitivesMsg.ChangedRadio({ value }),
                  value: model.radio,
                }),
                h.div.class("flex flex-col gap-2").children(
                  h.span
                    .class("text-ui font-medium tabular-nums")
                    .children(`Connected accounts: ${String(model.slider)}`),
                  uiSlider(h, {
                    ariaLabel: "Connected accounts",
                    key: "wb-slider",
                    max: 50,
                    min: 1,
                    onMove: (value) => PrimitivesMsg.ChangedSlider({ value }),
                    value: model.slider,
                  }),
                  uiCollapsible(h, {
                    children: [
                      h.p
                        .class("px-1.5 text-ui-xs text-ink-tertiary")
                        .children("Collapsible details panel content."),
                    ],
                    count: 1,
                    key: "wb-collapsible",
                    onToggle: (open) => PrimitivesMsg.ToggledCollapsible({ open }),
                    open: model.collapsibleOpen,
                    title: "Advanced options",
                  }),
                ),
              ),
              // Switch and checkbox states (DESIGN.md, Switches and
              // checkboxes). Focus is drawn with the ring keyboard focus adds,
              // so the case shows it still.
              h.div.class("grid grid-cols-2 gap-3 sm:grid-cols-5").children(
                ...workbenchToggleStates.map((state) =>
                  h.div
                    .key(state.label)
                    .class("flex flex-col gap-2")
                    .children(
                      h.span
                        .class("text-ui-xs font-medium text-ink-tertiary")
                        .children(state.label),
                      uiSwitch(h, {
                        ariaLabel: `Switch (${state.label})`,
                        checked: state.checked,
                        ...(state.focus ? { className: "ring-1 ring-brand-focus" } : {}),
                        disabled: state.disabled,
                        id: `wb-switch-${state.label.toLowerCase()}`,
                        onToggle: (checked) => PrimitivesMsg.ToggledSwitchDefault({ checked }),
                      }),
                      uiCheckbox(h, {
                        ariaLabel: `Checkbox (${state.label})`,
                        checked: state.checked,
                        ...(state.focus
                          ? {
                              className: "ring-1 ring-brand-focus ring-offset-1 ring-offset-canvas",
                            }
                          : {}),
                        disabled: state.disabled,
                        id: `wb-checkbox-${state.label.toLowerCase()}`,
                        indeterminate: state.indeterminate,
                        onToggle: (checked) => PrimitivesMsg.ToggledCheckbox({ checked }),
                      }),
                    ),
                ),
              ),
              h.div.class("flex flex-col gap-2").children(
                uiFileDrop(h, {
                  description: "PNG, JPG, MP4 up to 50 MB",
                  key: "wb-file-drop",
                  label:
                    model.fileCount > 0
                      ? `${String(model.fileCount)} files selected`
                      : "Drop media or browse",
                  multiple: true,
                  onPick: (files) => PrimitivesMsg.PickedFiles({ count: files.length }),
                }),
                uiFileInput(h, { ariaLabel: "Hidden file input", name: "wb-file-input" }),
              ),
              h.div
                .class("flex items-center justify-end gap-2")
                .children(
                  model.formSubmitted && uiBadge(h, "Saved", "success"),
                  uiButton(h, { type: "submit", variant: "brand" }).children("Save form"),
                ),
            ),
          ),
        ),
      ),
});

export const PrimitivesWorkbenchCases = Case.make(PrimitivesWorkbench, {
  controlsActive: {
    layer: WorkbenchServicesLayer,
    messages: [PrimitivesMsg.OpenedSelectDefault(), PrimitivesMsg.ToggledToggle({ pressed: true })],
    props: {},
  },
  default: {
    layer: WorkbenchServicesLayer,
    props: {},
  },
  darkTheme: {
    layer: WorkbenchServicesLayer,
    messages: [PrimitivesMsg.ChangedTheme({ preference: "dark" })],
    props: {},
  },
  lightTheme: {
    layer: WorkbenchServicesLayer,
    messages: [PrimitivesMsg.ChangedTheme({ preference: "light" })],
    props: {},
  },
});

// ---------------------------------------------------------------------------
// 2. Data Display, Tables, Charts & Settings Workbench
// ---------------------------------------------------------------------------

const DataDisplayMsg = UiSchema.TaggedEnum({
  ChangedName: { value: Schema.String },
  ChangedSegment: { value: Schema.Array(Schema.String) },
  ChangedView: { value: Schema.String },
  ChangedRole: { value: Schema.String },
  ClearedSelection: {},
  ClosedRole: {},
  OpenedRole: {},
  RemovedChip: {},
  ToggledDigest: { checked: Schema.Boolean },
});

const DataDisplayModel = Schema.Struct({
  chipVisible: Schema.Boolean,
  segment: Schema.Array(Schema.String),
  view: Schema.String,
  digest: Schema.Boolean,
  fullName: Schema.String,
  role: Schema.String,
  roleOpen: Schema.Boolean,
  selectedCount: Schema.Finite,
});

export const DataDisplayWorkbench = Html.component({
  message: DataDisplayMsg,
  model: DataDisplayModel,
  name: "DataDisplayWorkbench",
  props: Schema.Struct({
    section: Schema.optionalKey(
      Schema.Literals(["all", "emptyPage", "emptyState", "settings", "tabsPills"]),
    ),
  }),
}).make({
  init: () => ({
    chipVisible: true,
    digest: true,
    fullName: "Alex Mercer",
    role: "editor",
    roleOpen: false,
    segment: ["list"],
    selectedCount: 2,
    view: "all",
  }),
  update: {
    ChangedName: ($, { value }) => $.evolve({ fullName: value }),
    ChangedSegment: ($, { value }) => $.evolve({ segment: value }),
    ChangedView: ($, { value }) => $.evolve({ view: value }),
    ChangedRole: ($, { value }) => $.evolve({ role: value, roleOpen: false }),
    ClearedSelection: ($) => $.evolve({ selectedCount: 0 }),
    ClosedRole: ($) => $.evolve({ roleOpen: false }),
    OpenedRole: ($) => $.evolve({ roleOpen: true }),
    RemovedChip: ($) => $.evolve({ chipVisible: false }),
    ToggledDigest: ($, { checked }) => $.evolve({ digest: checked }),
  },
  view: (h, model) => {
    const mode = h.props.section ?? "all";

    if (mode === "settings") {
      const roleSelect = (key: string) =>
        uiSelect(h, {
          ariaLabel: "Workspace role",
          items: [
            { label: "Owner", value: "owner" },
            { label: "Editor", value: "editor" },
            { label: "Reviewer", value: "reviewer" },
          ],
          key,
          onChange: (value) => DataDisplayMsg.ChangedRole({ value }),
          onClose: () => DataDisplayMsg.ClosedRole(),
          onOpen: () => DataDisplayMsg.OpenedRole(),
          open: key === "wb-settings-role" && model.roleOpen,
          value: model.role,
        });

      return h.div.class("min-h-dvh bg-card text-foreground").children(
        uiSettingsPage(
          h,
          uiSettingsGroup(
            h,
            {
              description: "Manage your profile, notifications, and workspace defaults.",
              heading: "page",
              title: "Profile",
            },
            uiSettingsCard(
              h,
              uiSettingsRow(
                h,
                {
                  description: "Shown across posts, reviews, and approval logs.",
                  htmlFor: "wb-settings-name",
                  label: "Full name",
                },
                uiInput(h, {
                  className: "w-full @lg:w-64",
                  id: "wb-settings-name",
                  onUpdate: (value) => DataDisplayMsg.ChangedName({ value }),
                  value: model.fullName,
                }),
              ),
              uiSettingsRow(
                h,
                {
                  description: "Default workspace publishing permission.",
                  label: "Workspace role",
                },
                roleSelect("wb-settings-role"),
              ),
              uiSettingsRow(
                h,
                { label: "Daily digest" },
                uiSwitch(h, {
                  ariaLabel: "Daily digest",
                  checked: model.digest,
                  onToggle: (checked) => DataDisplayMsg.ToggledDigest({ checked }),
                  size: "sm",
                }),
              ),
              uiSettingsRow(
                h,
                {
                  description:
                    "Posts scheduled without a time zone use this one, and the calendar shows its hours. Read more in the publishing guide.",
                  label:
                    "Default time zone for scheduled posts, approvals, and the weekly digest sent to every reviewer",
                },
                uiLinkButton(h, { href: "#time-zone", size: "inline", variant: "link" }).children(
                  "Read more",
                ),
              ),
            ),
          ),
          uiSettingsGroup(
            h,
            { title: "One row" },
            uiSettingsCard(
              h,
              uiSettingsRow(
                h,
                { description: "Who can see this workspace's tags.", label: "Tags" },
                uiButton(h, { variant: "brand" }).children("New tag"),
              ),
            ),
          ),
          uiSettingsGroup(
            h,
            {
              description: "Libellés et descriptions en français, plus longs qu'en anglais.",
              title: "Espace de travail",
            },
            uiSettingsCard(
              h,
              uiSettingsRow(
                h,
                {
                  description: "Affiché dans la barre latérale et les invitations.",
                  htmlFor: "wb-settings-name-fr",
                  label: "Nom de l'espace de travail",
                },
                uiInput(h, {
                  className: "w-full @lg:w-64",
                  id: "wb-settings-name-fr",
                  onUpdate: (value) => DataDisplayMsg.ChangedName({ value }),
                  value: "Studio Nordvent",
                }),
              ),
              uiSettingsRow(
                h,
                {
                  description: "Utilisé pour les publications programmées sans fuseau horaire.",
                  label: "Fuseau horaire par défaut",
                },
                roleSelect("wb-settings-role-fr"),
              ),
              uiSettingsRow(
                h,
                { label: "Groupes de chaînes" },
                uiButton(h, { variant: "outline" }).children("Nouveau groupe"),
              ),
            ),
          ),
          uiSettingsGroup(
            h,
            {
              danger: true,
              description: "Permanent actions that cannot be undone.",
              title: "Danger zone",
            },
            uiSettingsCard(
              h,
              uiSettingsCardBody(
                h,
                h.div
                  .class("flex items-center justify-between gap-4")
                  .children(
                    h.span
                      .class("text-ui text-ink-muted")
                      .children("Archive this workspace and revoke tokens."),
                    uiButton(h, { variant: "destructive" }).children("Archive workspace"),
                  ),
              ),
            ),
          ),
        ),
      );
    }

    if (mode === "tabsPills") {
      // Tabs, segmented controls, tag pills, avatars and empty states in
      // every state DESIGN.md names; hover and focus come from the pointer
      // and Tab.
      const panel = (
        title: string,
        ...children: readonly View.Input<typeof DataDisplayMsg.Type>[]
      ) =>
        h.section
          .class("hairline flex flex-col gap-3 rounded-card bg-card p-4")
          .children(h.h2.class("text-ui font-medium text-foreground").children(title), ...children);
      const avatarImage =
        "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 18 18'><rect width='18' height='18' fill='%23415eee'/><circle cx='9' cy='7' r='3' fill='%23ffffff'/><rect x='3' y='11' width='12' height='7' rx='3.5' fill='%23ffffff'/></svg>";

      return h.div
        .attr("data-slot", "workbench-tabs-pills")
        .class("grid min-h-dvh grid-cols-1 gap-4 bg-canvas p-4 text-foreground lg:grid-cols-2")
        .children(
          panel(
            "View tabs (links, aria-current)",
            uiViewBar(h, {
              left: uiViewTabs(h, {
                ariaLabel: "Post views",
                tabs: ["all", "drafts", "scheduled", "approvals"].map((value) => ({
                  current: model.view === value,
                  href: `#${value}`,
                  key: value,
                  label: value === "all" ? "Posts" : value[0]?.toUpperCase() + value.slice(1),
                  onSelect: DataDisplayMsg.ChangedView({ value }),
                })),
              }),
            }),
          ),
          panel(
            "Tabs (in-place panels, kit Tabs)",
            uiTabs(h, {
              ariaLabel: "Inbox lists",
              key: "wb-tp-tabs",
              onChange: (value) => DataDisplayMsg.ChangedView({ value }),
              panel: (active) => h.p.class("text-ui text-ink-muted").children(`Panel: ${active}`),
              tabs: [
                { count: 3, label: "Comments", value: "all" },
                { label: "Reviews", value: "drafts" },
                { disabled: true, label: "Messages", value: "scheduled" },
              ],
              value: model.view,
            }),
            uiTabs(h, {
              ariaLabel: "Segmented tabs",
              key: "wb-tp-tabs-seg",
              onChange: (value) => DataDisplayMsg.ChangedView({ value }),
              panel: (active) => h.p.class("text-ui text-ink-muted").children(`Panel: ${active}`),
              tabs: [
                { label: "Posts", value: "all" },
                { label: "Drafts", value: "drafts" },
              ],
              value: model.view,
              variant: "segmented",
            }),
          ),
          panel(
            "Segmented control (popover width)",
            h.div
              .class(
                "flex w-84 flex-col gap-3 rounded-overlay border border-hairline bg-popover p-4",
              )
              .children(
                uiToggleGroup(h, {
                  ariaLabel: "Two items",
                  items: [
                    { icon: LayoutList, label: "List", value: "list" },
                    { icon: CalendarIcon, label: "Calendar", value: "calendar" },
                  ],
                  key: "wb-tp-seg-2",
                  onChange: (value) => DataDisplayMsg.ChangedSegment({ value: [...value] }),
                  value: model.segment,
                }),
                uiToggleGroup(h, {
                  ariaLabel: "Three items",
                  items: [
                    { label: "List", value: "list" },
                    { label: "Board", value: "board" },
                    { label: "Calendar", value: "calendar" },
                  ],
                  key: "wb-tp-seg-3",
                  onChange: (value) => DataDisplayMsg.ChangedSegment({ value: [...value] }),
                  value: model.segment,
                }),
                uiToggleGroup(h, {
                  ariaLabel: "Four items, one disabled",
                  items: [
                    { label: "Day", value: "day" },
                    { label: "Week", value: "week" },
                    { label: "Month", value: "list" },
                    { disabled: true, label: "Year", value: "year" },
                  ],
                  key: "wb-tp-seg-4",
                  onChange: (value) => DataDisplayMsg.ChangedSegment({ value: [...value] }),
                  value: model.segment,
                }),
                uiToggleGroup(h, {
                  ariaLabel: "Disabled group",
                  disabled: true,
                  items: [
                    { label: "List", value: "list" },
                    { label: "Board", value: "board" },
                  ],
                  key: "wb-tp-seg-off",
                  onChange: (value) => DataDisplayMsg.ChangedSegment({ value: [...value] }),
                  value: model.segment,
                }),
              ),
            h.div.class("flex flex-wrap items-center gap-3").children(
              uiThemeToggle(h, {
                onChange: () => DataDisplayMsg.ClearedSelection(),
                preference: "light",
              }),
              uiThemeToggle(h, {
                compact: true,
                onChange: () => DataDisplayMsg.ClearedSelection(),
                preference: "dark",
              }),
            ),
          ),
          panel(
            "Tag pills",
            h.div.class("flex flex-wrap items-center gap-1.5").children(
              uiTag(h, { colour: "blue", label: "Product launch" }),
              uiTag(h, { colour: "green", label: "Approved" }),
              uiTag(h, { icon: Box, label: "Spring campaign" }),
              uiTag(h, { icon: CalendarIcon, label: "Dec 24" }),
              uiTag(h, {
                colour: "purple",
                label: "A very long label that truncates at one hundred and sixty pixels",
              }),
            ),
            uiDataList(h, {
              ariaLabel: "Rows with labels",
              children: [
                uiDataRow(h, {
                  identifier: "PST-12",
                  rowKey: "wb-tp-row-1",
                  timestamp: "Dec 24",
                  title: "Spring collection teaser",
                  tone: "brand",
                  trailing: [
                    uiTagGroup(h, [
                      uiTag(h, { colour: "blue", label: "Product launch" }),
                      uiTag(h, { icon: Box, label: "Spring campaign" }),
                    ]),
                    uiAvatar(h, {
                      alt: "Alex Mercer",
                      fallback: "AM",
                      key: "wb-tp-row-av",
                      size: "xs",
                    }),
                  ],
                }),
                uiDataRow(h, {
                  identifier: "PST-13",
                  rowKey: "wb-tp-row-2",
                  timestamp: "Dec 26",
                  title: "Holiday hours",
                  tone: "neutral",
                  trailing: [
                    uiTagGroup(h, [uiTag(h, { colour: "amber", label: "Editorial" })]),
                    uiAvatarEmpty(h, { label: "No one assigned" }),
                  ],
                }),
              ],
            }),
          ),
          panel(
            "Avatars",
            h.div.class("flex flex-wrap items-center gap-3").children(
              uiAvatar(h, {
                alt: "Sam Rivera",
                fallback: "SR",
                key: "wb-tp-av-img",
                size: "xs",
                src: avatarImage,
              }),
              uiAvatar(h, {
                alt: "Sam Rivera",
                fallback: "SR",
                key: "wb-tp-av-img-md",
                size: "md",
                src: avatarImage,
              }),
              uiAvatar(h, { alt: "Alex Mercer", fallback: "AM", key: "wb-tp-av-xs", size: "xs" }),
              uiAvatar(h, { alt: "Alex Mercer", fallback: "AM", key: "wb-tp-av-sm", size: "sm" }),
              uiAvatar(h, { alt: "Alex Mercer", fallback: "AM", key: "wb-tp-av-md", size: "md" }),
              uiAvatar(h, { alt: "Alex Mercer", fallback: "AM", key: "wb-tp-av-lg", size: "lg" }),
              uiAvatarEmpty(h, { label: "No one assigned" }),
            ),
          ),
          panel(
            "Empty states",
            h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-2").children(
              h.div
                .class("hairline rounded-card w-80")
                .children(uiEmptyState(h, { title: "No comments", variant: "list" })),
              h.div.class("hairline rounded-card w-80").children(
                uiEmptyState(h, {
                  action: uiButton(h, { variant: "ghost" }).children("Clear filters"),
                  description: "Try another channel or clear the search.",
                  title: "No comment matches these filters",
                  variant: "list",
                }),
              ),
              h.div.class("hairline rounded-card").children(
                uiEmptyState(h, {
                  description: "Choose a comment, a review or a conversation in the list.",
                  illustration: emptyInboxIllustration(h),
                  title: "Nothing open",
                }),
              ),
              h.div.class("hairline rounded-card").children(
                uiEmptyState(h, {
                  action: uiButton(h, { size: "sm", variant: "brand" }).children("New post"),
                  description: "Draft or schedule your first post across channels.",
                  illustration: emptyPostsIllustration(h),
                  title: "No posts yet",
                }),
              ),
              h.div.class("hairline rounded-card").children(
                uiEmptyState(h, {
                  action: uiButton(h, { size: "sm", variant: "brand" }).children(
                    "Connecter un compte",
                  ),
                  description: "Vous vous connectez sur la plateforme, puis revenez ici.",
                  illustration: emptyChannelsIllustration(h),
                  title: "Aucun compte n'est encore connecté à cet espace de travail.",
                }),
              ),
              h.div.class("hairline rounded-card w-80").children(
                uiEmptyState(h, {
                  action: uiButton(h, { variant: "ghost" }).children("Effacer les filtres"),
                  title: "Aucun commentaire ne correspond à ces filtres de recherche",
                  variant: "list",
                }),
              ),
            ),
          ),
        );
    }

    if (mode === "emptyPage") {
      // The page empty state (DESIGN.md, Empty states: Page) in panels as a
      // page has them: a view bar, then the block centred in what is left.
      // With and without an illustration, one and two paragraphs, one and
      // two actions, a drop target, French, and a phone-width panel.
      const pagePanel = (
        key: string,
        className: string,
        content: View.Input<typeof DataDisplayMsg.Type>,
      ) =>
        h.section
          .key(key)
          .class(
            `hairline flex flex-col overflow-hidden rounded-card bg-card shadow-card ${className}`,
          )
          .children(
            h.div
              .class("hairline-b flex h-11 shrink-0 items-center px-4 text-ui font-medium")
              .children(key),
            content,
          );

      return h.div
        .attr("data-slot", "workbench-empty-page")
        .class("grid min-h-dvh grid-cols-1 gap-4 bg-canvas p-4 text-foreground xl:grid-cols-2")
        .children(
          pagePanel(
            "Ads",
            "h-150",
            uiEmptyState(h, {
              action: [
                uiButton(h, { corners: "round", size: "sm", variant: "brand" }).children(
                  icon(h, Plus, "size-3.5"),
                  "Connect an ad account on Meta",
                ),
                uiButton(h, { corners: "round", size: "sm", variant: "outline" }).children(
                  icon(h, Plus, "size-3.5"),
                  "Connect an ad account on Google Ads",
                ),
              ],
              description:
                "The ad accounts connected to this workspace, their campaigns and what they spent. The ad network bills each ad account directly, on its own payment method: Peal never handles the money.",
              illustration: emptyAdsIllustration(h),
              note: "This server reads ad accounts only: boosting posts is not turned on.",
              title: "No ad account is connected yet.",
              variant: "page",
            }),
          ),
          pagePanel(
            "Posts",
            "h-150",
            uiEmptyState(h, {
              action: uiButton(h, { size: "sm", variant: "brand" }).children(
                icon(h, PenSquare, "size-3.5"),
                "New post",
              ),
              description:
                "Every post of the workspace shows here, whatever its state: drafts, scheduled, out. Write one with New post, or press C.",
              illustration: emptyPostsIllustration(h),
              title: "No posts yet",
              variant: "page",
            }),
          ),
          pagePanel(
            "No illustration",
            "h-100",
            uiEmptyState(h, {
              action: uiButton(h, { size: "sm", variant: "brand" }).children("New view"),
              description: "A block with no illustration starts with its title.",
              title: "No views yet",
              variant: "page",
            }),
          ),
          ...(["h-150", "h-180 w-97.5 max-w-full"] as const).map((className) =>
            pagePanel(
              className === "h-150" ? "Publicité" : "Publicité (390)",
              className,
              uiEmptyState(h, {
                action: [
                  uiButton(h, { corners: "round", size: "sm", variant: "brand" }).children(
                    icon(h, Plus, "size-3.5"),
                    "Connecter un compte publicitaire sur Meta",
                  ),
                  uiButton(h, { corners: "round", size: "sm", variant: "outline" }).children(
                    icon(h, Plus, "size-3.5"),
                    "Connecter un compte publicitaire sur Google Ads",
                  ),
                ],
                description:
                  "Les comptes publicitaires connectés à cet espace de travail, leurs campagnes et ce qu’ils ont dépensé. Le réseau publicitaire facture directement chaque compte publicitaire, sur son propre moyen de paiement\u00a0: Peal ne manipule jamais l’argent.",
                illustration: emptyAdsIllustration(h),
                note: "Ce serveur ne fait que lire les comptes publicitaires\u00a0: la mise en avant des publications n’y est pas activée.",
                title: "Aucun compte publicitaire n’est encore connecté.",
                variant: "page",
              }),
            ),
          ),
          pagePanel(
            "Médias",
            "h-150",
            uiFileDropArea(h, {
              content: (trigger) =>
                uiEmptyState(h, {
                  action: trigger,
                  description:
                    "Importez des images, des vidéos ou des PDF pour les utiliser dans vos publications.",
                  illustration: emptyMediaIllustration(h),
                  note: "Images JPEG, PNG, GIF et WebP jusqu’à 16 Mo, vidéos MP4 et QuickTime jusqu’à 1 Go, audio MP3, M4A et WAV jusqu’à 100 Mo, documents PDF jusqu’à 100 Mo et 300 pages (pour LinkedIn).",
                  title: "Aucun fichier",
                  variant: "page",
                }),
              icon: Upload,
              key: "wb-empty-page-drop",
              label: "Choisir des fichiers à importer",
              multiple: true,
              onPick: () => DataDisplayMsg.ClearedSelection(),
            }),
          ),
          pagePanel(
            "Blogs",
            "h-150 w-97.5 max-w-full",
            uiEmptyState(h, {
              action: uiButton(h, { size: "sm", variant: "brand" }).children("Go to Channels"),
              description:
                "Connect a WordPress site, WordPress.com, DEV or Hashnode on the Channels page to write its articles here.",
              illustration: emptyBlogsIllustration(h),
              title: "No website connected",
              variant: "page",
            }),
          ),
        );
    }

    if (mode === "emptyState") {
      return h.div
        .class(
          "grid min-h-dvh grid-cols-1 divide-y divide-hairline bg-card text-foreground md:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-y",
        )
        .children(
          uiEmptyState(h, {
            description: "Choose a comment, a review or a conversation in the list.",
            illustration: emptyInboxIllustration(h),
            title: "Nothing open",
          }),
          uiEmptyState(h, {
            action: uiButton(h, { size: "xs", variant: "brand" }).children(
              "Connect channel",
              uiKbdSequence(h, ["N", "C"]),
            ),
            description: "You sign in on the platform, then come back here.",
            illustration: emptyChannelsIllustration(h),
            title: "No account is connected yet.",
          }),
          uiEmptyState(h, {
            action: uiButton(h, { size: "xs", variant: "brand" }).children(
              "New post",
              uiKbdSequence(h, ["N", "P"]),
            ),
            description: "Draft or schedule your first post across channels.",
            illustration: emptyPostsIllustration(h),
            title: "No posts yet",
          }),
          uiEmptyState(h, {
            description: "Upload images or video clips to reuse in posts.",
            illustration: emptyMediaIllustration(h),
            title: "Library is empty",
          }),
          uiEmptyState(h, {
            description: "Add charts to track organic reach and engagement.",
            illustration: emptyAnalyticsIllustration(h),
            title: "No widgets on this board",
          }),
          uiEmptyState(h, {
            description: "Connect a publishing site or draft an article.",
            illustration: emptyBlogsIllustration(h),
            title: "No blogs yet",
          }),
          uiEmptyState(h, {
            description: "Workspace alerts and mentions will show up here.",
            illustration: emptyNotificationsIllustration(h),
            title: "All caught up",
          }),
          uiEmptyState(h, {
            description: "Connect an ad account to boost posts.",
            illustration: emptyAdsIllustration(h),
            title: "No ad accounts yet",
          }),
          uiEmptyState(h, {
            description: "Reviews from connected locations will appear here.",
            illustration: emptyReviewsIllustration(h),
            title: "No reviews",
          }),
          uiEmptyState(h, {
            description: "Direct conversations will appear here.",
            illustration: emptyMessagesIllustration(h),
            title: "No messages",
          }),
          uiEmptyState(h, {
            description: "Try clearing a filter or searching another term.",
            illustration: emptySearchIllustration(h),
            title: "No matches",
          }),
          uiEmptyState(h, {
            description: "Build queues, follow-ups, and automated workflows.",
            illustration: emptyAutomationsIllustration(h),
            title: "No automations",
          }),
          uiEmptyState(h, {
            description: "Add provider connections and agent skills.",
            illustration: emptyAssistantIllustration(h),
            title: "No skills yet",
          }),
          uiEmptyState(h, {
            description: "Create an API key to authenticate scripts and apps.",
            illustration: emptySecurityIllustration(h),
            title: "No API keys",
          }),
          uiEmptyState(h, {
            description: "Subscribe an endpoint to receive workspace events.",
            illustration: emptyWebhooksIllustration(h),
            title: "No webhooks",
          }),
          uiEmptyState(h, {
            description: "Shortened links appear here once shared in posts.",
            illustration: emptyLinksIllustration(h),
            title: "No short links",
          }),
          uiEmptyState(h, {
            description: "Invite teammates to collaborate in this workspace.",
            illustration: emptyMembersIllustration(h),
            title: "No members",
          }),
          uiEmptyState(h, {
            description: "Workspace activity entries will be recorded here.",
            illustration: emptyAuditIllustration(h),
            title: "No audit events",
          }),
          uiEmptyState(h, {
            description: "Organize posts and assets with reusable tags.",
            illustration: emptyTagsIllustration(h),
            title: "No tags",
          }),
          uiEmptyState(h, {
            description: "Account billing records and contracts appear here.",
            illustration: emptyBillingIllustration(h),
            title: "No billing records",
          }),
        );
    }

    return h.div
      .attr("data-slot", "workbench-data-display")
      .class("min-h-dvh bg-canvas p-8 pb-24 text-foreground")
      .children(
        h.div.class("mx-auto flex max-w-5xl flex-col gap-6").children(
          h.div.class("flex flex-wrap items-center gap-2").children(
            uiBadge(h, "Brand", "brand"),
            uiBadge(h, "Default", "default"),
            uiBadge(h, "Secondary", "secondary"),
            uiBadge(h, "Outline", "outline"),
            uiBadge(h, "Success", "success"),
            uiBadge(h, "Warning", "warning"),
            uiBadge(h, "Destructive", "destructive"),
            uiBadge(h, "Unconfirmed", "unconfirmed"),
            uiTag(h, { colour: "blue", label: "Product launch" }),
            uiTag(h, { colour: "purple", label: "Editorial" }),
            uiTag(h, { colour: "green", label: "Approved" }),
            uiStatusDot(h, "brand", { ariaLabel: "Scheduled" }),
            uiStatusDot(h, "success", { ariaLabel: "Published" }),
            uiKbd(h, "Tab"),
            uiKbd(h, "K"),
            uiKbdSequence(h, ["G", "P"]),
            uiKbdSequence(h, ["⌘", "K"]),
            model.chipVisible &&
              uiFilterChip(h, {
                label: "Status",
                onRemove: DataDisplayMsg.RemovedChip(),
                tone: "brand",
                value: "Scheduled",
              }),
          ),
          h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-3").children(
            uiMetricTile(h, {
              caption: "Organic impressions (last 7 days)",
              delta: "+14.2%",
              label: "Organic reach",
              tone: "brand",
              value: "48,920",
            }),
            uiMetricTile(h, {
              caption: "Scheduled across 6 channels",
              delta: "12 queued",
              label: "Publishing queue",
              tone: "success",
              value: "28",
            }),
            uiCard(h).children(
              uiCardHeader(h).children(
                uiCardTitle(h).children("Workspace health"),
                uiCardDescription(h).children("All channels connected and healthy."),
              ),
              uiCardContent(h).children(
                uiProgress(h, 72, 100, "", "Monthly post quota"),
                uiKeyValueRow(h, { children: "6 / 10 accounts", label: "Channels" }),
                uiSkeleton(h, "h-3 w-2/3"),
              ),
              uiCardFooter(h).children(
                uiAvatar(h, { alt: "Alex Mercer", fallback: "AM", key: "wb-av-sm", size: "sm" }),
                uiAvatar(h, { alt: "Alex Mercer", fallback: "AM", key: "wb-av-md", size: "md" }),
                uiButton(h, { size: "xs", variant: "outline" }).children("Inspect"),
              ),
            ),
          ),
          uiCard(h, undefined, "sm").children(
            uiCardHeader(h).children(
              uiCardTitle(h).children("Compact card (size=sm)"),
              uiCardDescription(h).children(
                "Verifies 12px padding and 8px gap without cascade override.",
              ),
            ),
          ),
          h.div.class("grid grid-cols-1 gap-3 sm:grid-cols-2").children(
            uiAlert(h, {
              description: "Workspace defaults apply to all newly created campaigns.",
              title: "Workspace defaults",
              variant: "default",
            }),
            uiAlert(h, {
              description: "All publishing queues are processing within SLA.",
              title: "Publishing operational",
              variant: "success",
            }),
            uiAlert(h, {
              description: "Reconnect LinkedIn token before Dec 14 to keep auto-publishing active.",
              title: "Token expiring soon",
              variant: "warning",
            }),
            uiAlert(h, {
              description: "Webhook endpoint returned HTTP 500 three times in a row.",
              title: "Delivery failed",
              variant: "destructive",
            }),
          ),
          uiSeparator(h, "horizontal"),
          uiListToolbar(h, {
            leading: h.span.class("text-ui font-medium").children("Connected channels"),
            trailing: uiButton(h, { size: "xs", variant: "brand" }).children("Connect channel"),
          }),
          uiTable(
            h,
            {},
            uiTableHeader(
              h,
              uiTableRow(
                h,
                undefined,
                uiTableHead(h, undefined, "Channel"),
                uiTableHead(h, undefined, "Status"),
                uiTableHead(h, undefined, "Scheduled"),
              ),
            ),
            uiTableBody(
              h,
              uiTableRow(
                h,
                undefined,
                uiTableCell(h, undefined, "@peal_studio"),
                uiTableCell(h, undefined, uiBadge(h, "Connected", "success")),
                uiTableCell(h, undefined, "14"),
              ),
              uiTableRow(
                h,
                undefined,
                uiTableCell(h, undefined, "Peal Engineering"),
                uiTableCell(h, undefined, uiBadge(h, "Review", "warning")),
                uiTableCell(h, undefined, "6"),
              ),
            ),
          ),
          h.div.class("grid grid-cols-1 gap-4 lg:grid-cols-3").children(
            uiListFrame(
              h,
              h.div.class("p-4").children(
                uiBarChart(
                  h,
                  [
                    { label: "Mon", value: 14 },
                    { label: "Tue", value: 22 },
                    { label: "Wed", value: 18 },
                    { label: "Thu", value: 31 },
                    { label: "Fri", value: 26 },
                  ],
                  { ariaLabel: "Organic posts per day" },
                ),
              ),
            ),
            uiListFrame(
              h,
              h.div.class("p-4").children(
                uiLineChart(
                  h,
                  [
                    { label: "W1", value: 120 },
                    { label: "W2", value: 185 },
                    { label: "W3", value: 164 },
                    { label: "W4", value: 242 },
                  ],
                  { ariaLabel: "Weekly impressions" },
                ),
              ),
            ),
            h.div
              .class("flex flex-col gap-2")
              .children(
                uiScrollArea(
                  h,
                  { className: "hairline h-20 rounded-lg bg-card p-2", key: "wb-scroll" },
                  h.p.class("text-ui-xs text-ink-tertiary").children("Scrollable area line 1"),
                  h.p.class("text-ui-xs text-ink-tertiary").children("Scrollable area line 2"),
                  h.p.class("text-ui-xs text-ink-tertiary").children("Scrollable area line 3"),
                  h.p.class("text-ui-xs text-ink-tertiary").children("Scrollable area line 4"),
                ),
              ),
          ),
          uiSelectionBar(h, {
            actions: h.div
              .class("contents")
              .children(
                uiButton(h, { size: "xs", variant: "secondary" }).children("Reschedule"),
                uiButton(h, { size: "xs", variant: "destructive" }).children("Archive"),
              ),
            count: model.selectedCount,
            countLabel: `${String(model.selectedCount)} selected`,
            onClear: DataDisplayMsg.ClearedSelection(),
          }),
        ),
      );
  },
});

export const DataDisplayWorkbenchCases = Case.make(DataDisplayWorkbench, {
  default: {
    layer: WorkbenchServicesLayer,
    props: { section: "all" },
  },
  emptyPage: {
    layer: WorkbenchServicesLayer,
    props: { section: "emptyPage" },
  },
  emptyState: {
    layer: WorkbenchServicesLayer,
    props: { section: "emptyState" },
  },
  settings: {
    layer: WorkbenchServicesLayer,
    props: { section: "settings" },
  },
  settingsSelectOpen: {
    layer: WorkbenchServicesLayer,
    messages: [DataDisplayMsg.OpenedRole()],
    props: { section: "settings" },
  },
  tabsPills: {
    layer: WorkbenchServicesLayer,
    props: { section: "tabsPills" },
  },
  tabsPillsSelected: {
    layer: WorkbenchServicesLayer,
    messages: [
      DataDisplayMsg.ChangedView({ value: "drafts" }),
      DataDisplayMsg.ChangedSegment({ value: ["calendar"] }),
    ],
    props: { section: "tabsPills" },
  },
});

// ---------------------------------------------------------------------------
// 3. Overlays & Popups Workbench
// ---------------------------------------------------------------------------

const OverlaysMsg = UiSchema.TaggedEnum({
  ChangedAccordion: { open: Schema.Array(Schema.String) },
  ChangedCalendarMonth: { month: Schema.String },
  ChangedComboboxInput: { text: Schema.String },
  ChangedComboboxValue: { value: Schema.NullOr(Schema.String) },
  ChangedCommandQuery: { query: Schema.String },
  ChangedDisplaySort: { value: Schema.String },
  ChangedSelect: { value: Schema.String },
  ChangedShortcutSheetQuery: { query: Schema.String },
  ChangedTab: { value: Schema.String },
  ClosedAll: {},
  ClosedDropdownSubmenu: {},
  OpenedAlertDialog: {},
  OpenedAlertDialogTertiary: {},
  OpenedCombobox: {},
  OpenedCommand: {},
  OpenedComposerDialog: {},
  OpenedContextMenu: {},
  OpenedDatePicker: {},
  OpenedDialog: {},
  OpenedDisplaySort: {},
  OpenedDrawer: {},
  OpenedDropdown: {},
  OpenedDropdownByKeyboard: {},
  OpenedDropdownSubmenu: { value: Schema.String },
  OpenedPopover: {},
  OpenedSelect: {},
  OpenedShortcutSheet: {},
  OpenedTooltip: {},
  OpenedTooltipPlain: {},
  PickedDate: { date: Schema.NullOr(Schema.String) },
  PoppedCommandSubpage: {},
  SelectedCommand: { id: Schema.String },
  SelectedMenuItem: { value: Schema.String },
  ToggledCreateMore: { checked: Schema.Boolean },
  TriggeredToast: { kind: Schema.Literals(["success", "info", "warning", "error"]) },
  TypedDialogName: { value: Schema.String },
});

const OverlaysModel = Schema.Struct({
  accordion: Schema.Array(Schema.String),
  alertOpen: Schema.Boolean,
  alertTertiaryOpen: Schema.Boolean,
  comboboxInput: Schema.String,
  comboboxOpen: Schema.Boolean,
  comboboxValue: Schema.NullOr(Schema.String),
  commandOpen: Schema.Boolean,
  commandQuery: Schema.String,
  commandSubpage: Schema.NullOr(Schema.Struct({ id: Schema.String, title: Schema.String })),
  composerOpen: Schema.Boolean,
  contextMenuOpen: Schema.Boolean,
  createMore: Schema.Boolean,
  dateIso: Schema.NullOr(Schema.String),
  datePickerOpen: Schema.Boolean,
  dialogName: Schema.String,
  dialogOpen: Schema.Boolean,
  displaySort: Schema.String,
  displaySortOpen: Schema.Boolean,
  drawerOpen: Schema.Boolean,
  dropdownByKeyboard: Schema.Boolean,
  dropdownOpen: Schema.Boolean,
  dropdownSubmenu: Schema.NullOr(Schema.String),
  monthIso: Schema.String,
  popoverOpen: Schema.Boolean,
  selectOpen: Schema.Boolean,
  selectValue: Schema.String,
  shortcutSheetOpen: Schema.Boolean,
  shortcutSheetQuery: Schema.String,
  tab: Schema.String,
  tooltipOpen: Schema.Boolean,
  tooltipPlainOpen: Schema.Boolean,
});

const overlayCommands: readonly CommandItem[] = [
  {
    group: "Navigation",
    icon: LayoutList,
    id: "nav:posts",
    label: "Go to Posts",
    shortcut: ["G", "P"],
  },
  { group: "Navigation", icon: Inbox, id: "nav:inbox", label: "Go to Inbox", shortcut: ["G", "I"] },
  { group: "Actions", icon: Plus, id: "act:new-post", label: "Create new post", shortcut: ["C"] },
  { group: "Workspace", hasSubpage: true, icon: Settings, id: "sub:theme", label: "Switch theme…" },
  {
    group: "Help",
    hasSubpage: true,
    icon: HelpCircle,
    id: "sub:help",
    label: "Help…",
    shortcut: ["?"],
  },
];

const overlayThemeSubCommands: readonly CommandItem[] = [
  { group: "Theme", id: "theme:dark", label: "Dark mode" },
  { group: "Theme", id: "theme:light", label: "Light mode" },
];

// The command menu's Help page (INTERACTIONS.md, Command Palette).
const overlayHelpSubCommands: readonly CommandItem[] = [
  {
    group: "Help",
    icon: Keyboard,
    id: "act:shortcuts",
    label: "Keyboard shortcuts",
    shortcut: ["⌘", "/"],
  },
  { group: "Help", icon: BookOpen, id: "ext:docs", label: "Docs" },
  { group: "Help", icon: LifeBuoy, id: "act:support", label: "Contact support" },
  { group: "Help", icon: Sparkles, id: "ext:changelog", label: "What’s new" },
  { group: "Help", icon: Activity, id: "ext:status", label: "Status page" },
];

const overlaySubCommandsOf = (subpage: { readonly id: string } | null): readonly CommandItem[] =>
  subpage === null
    ? overlayCommands
    : subpage.id === "help"
      ? overlayHelpSubCommands
      : overlayThemeSubCommands;

// The keyboard shortcuts sheet's synthetic groups, in the workspace's order.
const overlayShortcutGroups = [
  {
    id: "general",
    rows: [
      { keys: ["⌘", "K"], label: "Open the command menu" },
      { keys: ["⌘", "/"], label: "Show keyboard shortcuts" },
      { keys: ["C"], label: "New post" },
      { keys: ["⌘", "Z"], label: "Undo the last change" },
    ],
    title: "General",
  },
  {
    id: "goTo",
    rows: [
      { keys: ["G", "H"], label: "Go to Home" },
      { keys: ["G", "P"], label: "Go to Posts" },
      { keys: ["G", "D"], label: "Go to Drafts" },
      { keys: ["G", "I"], label: "Go to Inbox" },
    ],
    title: "Go to",
  },
  {
    id: "lists",
    rows: [
      { keys: ["J"], label: "Next row" },
      { keys: ["K"], label: "Previous row" },
      { keys: ["X"], label: "Select the row" },
      { keys: ["O"], label: "Open the row" },
    ],
    title: "Lists",
  },
  {
    id: "selection",
    rows: [
      { keys: ["V"], label: "Approve the posts" },
      { keys: ["L"], label: "Change or add tags" },
    ],
    title: "Selected posts",
  },
];

export const OverlaysWorkbench = Html.component({
  message: OverlaysMsg,
  model: OverlaysModel,
  name: "OverlaysWorkbench",
}).make({
  init: () => ({
    accordion: ["shipping"],
    alertOpen: false,
    alertTertiaryOpen: false,
    comboboxInput: "",
    comboboxOpen: false,
    comboboxValue: "linkedin",
    commandOpen: false,
    commandQuery: "",
    commandSubpage: null,
    composerOpen: false,
    contextMenuOpen: false,
    createMore: false,
    dateIso: "2026-12-08T00:00:00Z",
    datePickerOpen: false,
    dialogName: "Northwind Studio",
    dialogOpen: false,
    displaySort: "manual",
    displaySortOpen: false,
    drawerOpen: false,
    dropdownByKeyboard: false,
    dropdownOpen: false,
    dropdownSubmenu: null,
    monthIso: "2026-12-01T00:00:00Z",
    popoverOpen: false,
    selectOpen: false,
    selectValue: "weekly",
    shortcutSheetOpen: false,
    shortcutSheetQuery: "",
    tab: "overview",
    tooltipOpen: false,
    tooltipPlainOpen: false,
  }),
  update: {
    ChangedAccordion: ($, { open }) => $.evolve({ accordion: [...open] }),
    ChangedCalendarMonth: ($, { month }) => $.evolve({ monthIso: month }),
    ChangedComboboxInput: ($, { text }) => $.evolve({ comboboxInput: text }),
    ChangedComboboxValue: ($, { value }) => $.evolve({ comboboxOpen: false, comboboxValue: value }),
    ChangedCommandQuery: ($, { query }) => $.evolve({ commandQuery: query }),
    ChangedDisplaySort: ($, { value }) => $.evolve({ displaySort: value, displaySortOpen: false }),
    ChangedSelect: ($, { value }) => $.evolve({ selectOpen: false, selectValue: value }),
    ChangedShortcutSheetQuery: ($, { query }) => $.evolve({ shortcutSheetQuery: query }),
    ChangedTab: ($, { value }) => $.evolve({ tab: value }),
    ClosedAll: ($) =>
      $.evolve({
        alertOpen: false,
        alertTertiaryOpen: false,
        comboboxOpen: false,
        commandOpen: false,
        composerOpen: false,
        contextMenuOpen: false,
        datePickerOpen: false,
        dialogOpen: false,
        displaySortOpen: false,
        drawerOpen: false,
        dropdownByKeyboard: false,
        dropdownOpen: false,
        dropdownSubmenu: null,
        popoverOpen: false,
        selectOpen: false,
        shortcutSheetOpen: false,
        shortcutSheetQuery: "",
        tooltipOpen: false,
        tooltipPlainOpen: false,
      }),
    ClosedDropdownSubmenu: ($) => $.evolve({ dropdownSubmenu: null }),
    OpenedAlertDialog: ($) => $.evolve({ alertOpen: true }),
    OpenedAlertDialogTertiary: ($) => $.evolve({ alertTertiaryOpen: true }),
    OpenedCombobox: ($) => $.evolve({ comboboxOpen: true }),
    OpenedCommand: ($) => $.evolve({ commandOpen: true, commandQuery: "", commandSubpage: null }),
    OpenedComposerDialog: ($) => $.evolve({ composerOpen: true }),
    OpenedContextMenu: ($) => $.evolve({ contextMenuOpen: true }),
    OpenedDatePicker: ($) => $.evolve({ datePickerOpen: true }),
    OpenedDialog: ($) => $.evolve({ dialogOpen: true }),
    OpenedDisplaySort: ($) => $.evolve({ displaySortOpen: true }),
    OpenedDrawer: ($) => $.evolve({ drawerOpen: true }),
    OpenedDropdown: ($) => $.evolve({ dropdownOpen: true }),
    OpenedDropdownByKeyboard: ($) => $.evolve({ dropdownByKeyboard: true, dropdownOpen: true }),
    OpenedDropdownSubmenu: ($, { value }) => $.evolve({ dropdownSubmenu: value }),
    OpenedPopover: ($) => $.evolve({ popoverOpen: true }),
    OpenedSelect: ($) => $.evolve({ selectOpen: true }),
    OpenedShortcutSheet: ($) => $.evolve({ shortcutSheetOpen: true }),
    OpenedTooltip: ($) => $.evolve({ tooltipOpen: true }),
    OpenedTooltipPlain: ($) => $.evolve({ tooltipPlainOpen: true }),
    PickedDate: ($, { date }) => $.evolve({ dateIso: date, datePickerOpen: false }),
    PoppedCommandSubpage: ($) => $.evolve({ commandQuery: "", commandSubpage: null }),
    SelectedCommand: ($, { id }) =>
      id === "sub:theme"
        ? $.evolve({ commandQuery: "", commandSubpage: { id: "theme", title: "Theme" } })
        : id === "sub:help"
          ? $.evolve({ commandQuery: "", commandSubpage: { id: "help", title: "Help" } })
          : id === "act:shortcuts"
            ? $.evolve({
                commandOpen: false,
                commandQuery: "",
                commandSubpage: null,
                shortcutSheetOpen: true,
                shortcutSheetQuery: "",
              })
            : $.evolve({ commandOpen: false, commandQuery: "", commandSubpage: null }),
    SelectedMenuItem: ($) =>
      $.evolve({
        contextMenuOpen: false,
        dropdownByKeyboard: false,
        dropdownOpen: false,
        dropdownSubmenu: null,
      }),
    ToggledCreateMore: ($, { checked }) => $.evolve({ createMore: checked }),
    TriggeredToast: ($, { kind }) =>
      $.run(
        ShowToastCommand.make(
          kind === "success"
            ? {
                description: "Scheduled for Dec 8 at 09:00 UTC across 3 channels.",
                id: "wb-toast-success",
                title: "Post scheduled",
                type: "success",
              }
            : kind === "error"
              ? {
                  description: "The channel refused the post. Try again in a few minutes.",
                  id: "wb-toast-error",
                  title: "The post could not be scheduled.",
                  type: "error",
                }
              : kind === "warning"
                ? {
                    description: "One channel is reconnecting; the others publish on time.",
                    id: "wb-toast-warning",
                    title: "The post went out to 2 of 3 channels.",
                    type: "warning",
                  }
                : { id: "wb-toast-info", title: "Link copied." },
        ).pipe(Command.asNoop),
      ),
    TypedDialogName: ($, { value }) => $.evolve({ dialogName: value }),
  },
  view: (h, model) => {
    const selectedDate = model.dateIso === null ? null : DateTime.makeUnsafe(model.dateIso);
    const activeMonth = DateTime.makeUnsafe(model.monthIso);
    const commandItems = overlaySubCommandsOf(model.commandSubpage);

    return withToasts(
      h,
      withTooltips(
        h,
        h.div
          .attr("data-slot", "workbench-overlays")
          .class("min-h-dvh bg-canvas p-8 text-foreground")
          .children(
            h.div.class("mx-auto flex max-w-4xl flex-col gap-6").children(
              h.h1.class("text-base font-semibold tracking-tight").children("Peal UI Overlays"),
              h.div.class("flex flex-wrap items-center gap-2").children(
                uiButton(h, {
                  onPress: OverlaysMsg.OpenedDialog(),
                  size: "xs",
                  variant: "outline",
                }).children("Dialog"),
                uiButton(h, {
                  onPress: OverlaysMsg.OpenedComposerDialog(),
                  size: "xs",
                  variant: "brand",
                }).children("Composer modal (750px)"),
                uiButton(h, {
                  onPress: OverlaysMsg.OpenedAlertDialog(),
                  size: "xs",
                  variant: "destructive",
                }).children("AlertDialog"),
                uiButton(h, {
                  onPress: OverlaysMsg.OpenedDrawer(),
                  size: "xs",
                  variant: "outline",
                }).children("Drawer"),
                uiButton(h, {
                  onPress: OverlaysMsg.OpenedCommand(),
                  size: "xs",
                  variant: "outline",
                }).children("Command (⌘K)"),
                uiButton(h, {
                  onPress: OverlaysMsg.OpenedShortcutSheet(),
                  size: "xs",
                  variant: "outline",
                }).children("Shortcuts (?)"),
                uiButton(h, {
                  onPress: OverlaysMsg.OpenedAlertDialogTertiary(),
                  size: "xs",
                  variant: "outline",
                }).children("Confirm with tertiary"),
                uiButton(h, {
                  onPress: OverlaysMsg.TriggeredToast({ kind: "success" }),
                  size: "xs",
                  variant: "secondary",
                }).children("Show toast"),
                uiButton(h, {
                  onPress: OverlaysMsg.TriggeredToast({ kind: "info" }),
                  size: "xs",
                  variant: "secondary",
                }).children("Info toast"),
                uiButton(h, {
                  onPress: OverlaysMsg.TriggeredToast({ kind: "warning" }),
                  size: "xs",
                  variant: "secondary",
                }).children("Warning toast"),
                uiButton(h, {
                  onPress: OverlaysMsg.TriggeredToast({ kind: "error" }),
                  size: "xs",
                  variant: "secondary",
                }).children("Error toast"),
                uiPopover(h, {
                  content: h.div.class("flex flex-col gap-3").children(
                    h.div.class("flex items-center justify-between gap-2").children(
                      h.span.class("text-ui-xs font-medium text-ink-tertiary").children("Ordering"),
                      uiSelect(h, {
                        ariaLabel: "Ordering",
                        className: "w-28",
                        items: [
                          { label: "Manual", value: "manual" },
                          { label: "Scheduled", value: "scheduled" },
                        ],
                        key: "wb-pop-select",
                        onChange: (value) => OverlaysMsg.ChangedDisplaySort({ value }),
                        onClose: () => OverlaysMsg.ClosedAll(),
                        onOpen: () => OverlaysMsg.OpenedDisplaySort(),
                        open: model.displaySortOpen,
                        size: "xs",
                        value: model.displaySort,
                      }),
                    ),
                    h.p
                      .class("text-ui-xs text-ink-tertiary")
                      .children("12px radius, 1px hairline border, overlay shadow."),
                  ),
                  key: "wb-popover",
                  onClose: () => OverlaysMsg.ClosedAll(),
                  onOpen: () => OverlaysMsg.OpenedPopover(),
                  open: model.popoverOpen,
                  trigger: "Display popover",
                }),
                uiDropdownMenu(h, {
                  items: [
                    { icon: Copy, label: "Duplicate", shortcut: "D", value: "duplicate" },
                    { checked: true, label: "Pin to top", value: "pin" },
                    { disabled: true, label: "Archive", shortcut: ["G", "A"], value: "archive" },
                    {
                      checked: true,
                      label: "List",
                      radioGroup: "layout",
                      separatorBefore: true,
                      value: "layout:list",
                    },
                    { checked: false, label: "Board", radioGroup: "layout", value: "layout:board" },
                    {
                      icon: ArrowRightLeft,
                      label: "Move to",
                      separatorBefore: true,
                      submenu: [
                        { label: "Drafts", value: "move:drafts" },
                        { label: "Scheduled", value: "move:scheduled" },
                      ],
                      value: "move",
                    },
                    { destructive: true, label: "Delete", separatorBefore: true, value: "delete" },
                  ],
                  key: "wb-dropdown",
                  onClose: () => OverlaysMsg.ClosedAll(),
                  onOpen: () => OverlaysMsg.OpenedDropdown(),
                  onSelect: (value) => OverlaysMsg.SelectedMenuItem({ value }),
                  onSubmenuClose: () => OverlaysMsg.ClosedDropdownSubmenu(),
                  onSubmenuOpen: (value) => OverlaysMsg.OpenedDropdownSubmenu({ value }),
                  open: model.dropdownOpen,
                  openedByKeyboard: model.dropdownByKeyboard,
                  submenuOpen: model.dropdownSubmenu,
                  trigger: "Actions menu",
                }),
                uiSelect(h, {
                  ariaLabel: "Digest cadence",
                  className: "w-32",
                  items: [
                    { label: "Daily", value: "daily" },
                    { label: "Weekly", value: "weekly" },
                    { label: "Monthly", value: "monthly" },
                    { disabled: true, label: "Hourly", value: "hourly" },
                  ],
                  key: "wb-select",
                  onChange: (value) => OverlaysMsg.ChangedSelect({ value }),
                  onClose: () => OverlaysMsg.ClosedAll(),
                  onOpen: () => OverlaysMsg.OpenedSelect(),
                  open: model.selectOpen,
                  value: model.selectValue,
                }),
                uiTooltip(h, {
                  key: "wb-tooltip",
                  label: "Open command menu",
                  onClose: () => OverlaysMsg.ClosedAll(),
                  onOpen: () => OverlaysMsg.OpenedTooltip(),
                  open: model.tooltipOpen,
                  shortcut: ["⌘", "K"],
                  trigger: icon(h, HelpCircle, "size-4 text-ink-tertiary"),
                }),
                uiTooltip(h, {
                  key: "wb-tooltip-plain",
                  label: "Refresh",
                  onClose: () => OverlaysMsg.ClosedAll(),
                  onOpen: () => OverlaysMsg.OpenedTooltipPlain(),
                  open: model.tooltipPlainOpen,
                  trigger: icon(h, RefreshCw, "size-4 text-ink-tertiary"),
                }),
              ),
              h.div
                .attr("data-slot", "workbench-keycaps")
                .class("flex flex-wrap items-center gap-3 text-ui text-ink-muted")
                .children(
                  h.span.children("Keycaps:"),
                  uiKbd(h, "K"),
                  uiKbd(h, "Esc"),
                  uiKbdSequence(h, ["⌘", "K"]),
                  uiKbdSequence(h, ["G", "P"]),
                  h.span.children("Compact (tooltips):"),
                  uiKbd(h, "C", undefined, "compact"),
                  uiKbdSequence(h, ["⌘", "K"], undefined, "compact"),
                ),
              h.div.class("grid grid-cols-1 gap-4 sm:grid-cols-2").children(
                h.div.class("hairline rounded-card bg-card p-4 flex flex-col gap-3").children(
                  h.span.class("text-ui font-medium").children("Combobox & DatePicker"),
                  uiCombobox(h, {
                    ariaLabel: "Target platform",
                    inputValue: model.comboboxInput,
                    items: [
                      { label: "LinkedIn", value: "linkedin" },
                      { label: "Bluesky", value: "bluesky" },
                      { label: "Instagram", value: "instagram" },
                      { label: "YouTube", value: "youtube" },
                    ],
                    key: "wb-combobox",
                    onChange: (value) => OverlaysMsg.ChangedComboboxValue({ value }),
                    onClose: () => OverlaysMsg.ClosedAll(),
                    onInputValue: (text) => OverlaysMsg.ChangedComboboxInput({ text }),
                    onOpen: () => OverlaysMsg.OpenedCombobox(),
                    open: model.comboboxOpen,
                    placeholder: "Select channel…",
                    value: model.comboboxValue,
                  }),
                  uiDatePicker(h, {
                    ariaLabel: "Publish date",
                    key: "wb-date-picker",
                    month: activeMonth,
                    onClose: () => OverlaysMsg.ClosedAll(),
                    onMonthChange: (month) =>
                      OverlaysMsg.ChangedCalendarMonth({ month: DateTime.formatIso(month) }),
                    onOpen: () => OverlaysMsg.OpenedDatePicker(),
                    onPick: (date) =>
                      OverlaysMsg.PickedDate({
                        date: date === null ? null : DateTime.formatIso(date),
                      }),
                    open: model.datePickerOpen,
                    today: FIXED_TODAY,
                    value: selectedDate,
                  }),
                ),
                uiContextMenu(h, {
                  items: [
                    { label: "Copy link", shortcut: "L", value: "copy" },
                    { checked: true, label: "Pin to top", value: "pin" },
                    { checked: false, label: "Mute thread", value: "mute" },
                    { label: "Move to draft", value: "draft" },
                    { destructive: true, label: "Delete", separatorBefore: true, value: "delete" },
                  ],
                  key: "wb-context-menu",
                  onClose: () => OverlaysMsg.ClosedAll(),
                  onOpen: () => OverlaysMsg.OpenedContextMenu(),
                  onSelect: (value) => OverlaysMsg.SelectedMenuItem({ value }),
                  open: model.contextMenuOpen,
                  target: h.div
                    .class(
                      "hairline rounded-card bg-card flex h-full min-h-32 items-center justify-center p-4 text-ui text-ink-tertiary",
                    )
                    .children("Right-click here for ContextMenu"),
                }),
              ),
              h.div.class("grid grid-cols-1 gap-4 lg:grid-cols-2").children(
                h.div.class("hairline rounded-card bg-card p-4 flex flex-col gap-4").children(
                  uiTabs(h, {
                    key: "wb-tabs",
                    onChange: (value) => OverlaysMsg.ChangedTab({ value }),
                    panel: (active) =>
                      h.p.class("text-ui text-ink-muted").children(`Active tab: ${active}`),
                    tabs: [
                      { label: "Overview", value: "overview" },
                      { count: 4, label: "Approvals", value: "approvals" },
                      { label: "Activity", value: "activity" },
                    ],
                    value: model.tab,
                  }),
                  uiTabs(h, {
                    key: "wb-tabs-line",
                    onChange: (value) => OverlaysMsg.ChangedTab({ value }),
                    panel: (active) =>
                      h.p.class("text-ui text-ink-muted").children(`Line tab: ${active}`),
                    tabs: [
                      { label: "Overview", value: "overview" },
                      { count: 4, label: "Approvals", value: "approvals" },
                      { label: "Activity", value: "activity" },
                    ],
                    value: model.tab,
                    variant: "line",
                  }),
                  uiAccordion(h, {
                    items: [
                      {
                        content: h.p.children("Schedule posts across channels in one composer."),
                        title: "Multi-channel publishing",
                        value: "shipping",
                      },
                      {
                        content: h.p.children("Share review links with external stakeholders."),
                        title: "External approvals",
                        value: "review",
                      },
                    ],
                    key: "wb-accordion",
                    onChange: (open) => OverlaysMsg.ChangedAccordion({ open: [...open] }),
                    value: model.accordion,
                  }),
                ),
                uiCalendar(h, {
                  key: "wb-calendar",
                  month: activeMonth,
                  onMonthChange: (month) =>
                    OverlaysMsg.ChangedCalendarMonth({ month: DateTime.formatIso(month) }),
                  onPick: (date) => OverlaysMsg.PickedDate({ date: DateTime.formatIso(date) }),
                  today: FIXED_TODAY,
                  value: selectedDate,
                }),
              ),
            ),
            uiDialog(h, {
              content: h.div.class("flex flex-col gap-1.5").children(
                h.label
                  .attr("for", "wb-dialog-name")
                  .class("text-ui font-medium text-foreground")
                  .children("Workspace name"),
                uiInput(h, {
                  id: "wb-dialog-name",
                  name: "wb-dialog-name",
                  onUpdate: (value) => OverlaysMsg.TypedDialogName({ value }),
                  value: model.dialogName,
                }),
              ),
              description: "Changes apply immediately to all members.",
              footer: [
                uiButton(h, { onPress: OverlaysMsg.ClosedAll(), variant: "outline" }).children(
                  "Cancel",
                ),
                uiButton(h, { onPress: OverlaysMsg.ClosedAll(), variant: "brand" }).children(
                  "Save changes",
                ),
              ],
              key: "wb-dialog",
              onClose: () => OverlaysMsg.ClosedAll(),
              open: model.dialogOpen,
              title: "Workspace settings",
            }),
            uiDialog(h, {
              content: h.div.class("flex flex-col gap-4").children(
                uiInput(h, {
                  ariaLabel: "Post title",
                  autoFocus: true,
                  className: "text-ui-lg font-medium",
                  name: "wb-post-title",
                  onUpdate: (query) => OverlaysMsg.ChangedCommandQuery({ query }),
                  placeholder: "Post title…",
                  value: model.commandQuery,
                  variant: "plain",
                }),
                h.p
                  .class("text-ui-lg text-ink-muted")
                  .children(
                    "Draft multi-channel post copy, attach media, and pick a schedule slot.",
                  ),
                h.div
                  .class("flex flex-wrap items-center gap-1.5")
                  .children(
                    uiFilterChip(h, { label: "Status", tone: "brand", value: "Scheduled" }),
                    uiFilterChip(h, { label: "Channel", value: "LinkedIn" }),
                    uiFilterChip(h, { label: "Tag", tone: "success", value: "Launch" }),
                  ),
              ),
              footer: [
                h.label
                  .class("mr-auto flex items-center gap-2 text-ui-xs text-ink-tertiary")
                  .children(
                    uiSwitch(h, {
                      ariaLabel: "Create more",
                      checked: model.createMore,
                      onToggle: (checked) => OverlaysMsg.ToggledCreateMore({ checked }),
                      size: "sm",
                    }),
                    "Create more",
                  ),
                uiButton(h, {
                  onPress: OverlaysMsg.ClosedAll(),
                  size: "xs",
                  variant: "brand",
                }).children("Create post"),
              ],
              key: "wb-composer-dialog",
              onClose: () => OverlaysMsg.ClosedAll(),
              open: model.composerOpen,
              size: "composer",
              title: "New scheduled post",
            }),
            uiAlertDialog(h, {
              confirmLabel: "Delete post",
              description: "This removes the scheduled post from all connected channels.",
              destructive: true,
              key: "wb-alert-dialog",
              onCancel: () => OverlaysMsg.ClosedAll(),
              onConfirm: () => OverlaysMsg.ClosedAll(),
              open: model.alertOpen,
              title: "Delete scheduled post?",
            }),
            uiAlertDialog(h, {
              cancelLabel: "Keep it",
              confirmLabel: "Delete label",
              description:
                "Posts keep their other labels. Archive it instead to hide it from pickers and keep it on past posts.",
              destructive: true,
              key: "wb-alert-dialog-tertiary",
              onCancel: () => OverlaysMsg.ClosedAll(),
              onConfirm: () => OverlaysMsg.ClosedAll(),
              open: model.alertTertiaryOpen,
              tertiary: { label: "Archive", onPress: OverlaysMsg.ClosedAll() },
              title: "Delete the label Launch?",
            }),
            uiDrawer(h, {
              content: h.p
                .class("text-ui text-ink-muted")
                .children("Slide-over inspection drawer backed by Effect UI Drawer."),
              description: "Swipe or press Escape to close.",
              footer: uiButton(h, {
                onPress: OverlaysMsg.ClosedAll(),
                variant: "outline",
              }).children("Done"),
              key: "wb-drawer",
              onClose: () => OverlaysMsg.ClosedAll(),
              open: model.drawerOpen,
              side: "right",
              title: "Post details",
            }),
            uiCommand(h, {
              items: commandItems,
              key: "wb-command",
              onClose: () => OverlaysMsg.ClosedAll(),
              onPopSubpage: () => OverlaysMsg.PoppedCommandSubpage(),
              onQueryChange: (query) => OverlaysMsg.ChangedCommandQuery({ query }),
              onSelect: (id) => OverlaysMsg.SelectedCommand({ id }),
              open: model.commandOpen,
              query: model.commandQuery,
              subpage: model.commandSubpage,
              title: "Command menu",
            }),
            uiShortcutSheet(h, {
              emptyText: `No shortcut matches “${model.shortcutSheetQuery.trim()}”.`,
              groups: overlayShortcutGroups,
              key: "wb-shortcuts",
              onClose: () => OverlaysMsg.ClosedAll(),
              onQueryChange: (query) => OverlaysMsg.ChangedShortcutSheetQuery({ query }),
              open: model.shortcutSheetOpen,
              query: model.shortcutSheetQuery,
              searchLabel: "Search shortcuts",
              title: "Keyboard shortcuts",
            }),
          ),
      ),
    );
  },
});

export const OverlaysWorkbenchCases = Case.make(OverlaysWorkbench, {
  alertDialogOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedAlertDialog()],
    props: {},
  },
  alertDialogTertiary: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedAlertDialogTertiary()],
    props: {},
  },
  comboboxOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedCombobox()],
    props: {},
  },
  commandNoResults: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedCommand(), OverlaysMsg.ChangedCommandQuery({ query: "zzz" })],
    props: {},
  },
  commandHelpPage: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedCommand(), OverlaysMsg.SelectedCommand({ id: "sub:help" })],
    props: {},
  },
  commandOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedCommand()],
    props: {},
  },
  commandResults: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedCommand(), OverlaysMsg.ChangedCommandQuery({ query: "post" })],
    props: {},
  },
  composerDialogOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedComposerDialog()],
    props: {},
  },
  contextMenuOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedContextMenu()],
    props: {},
  },
  datePickerOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedDatePicker()],
    props: {},
  },
  default: {
    layer: WorkbenchServicesLayer,
    props: {},
  },
  dialogOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedDialog()],
    props: {},
  },
  drawerOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedDrawer()],
    props: {},
  },
  dropdownHighlighted: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedDropdownByKeyboard()],
    props: {},
  },
  dropdownOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedDropdown()],
    props: {},
  },
  dropdownSubmenu: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedDropdown(), OverlaysMsg.OpenedDropdownSubmenu({ value: "move" })],
    props: {},
  },
  keycaps: {
    layer: WorkbenchServicesLayer,
    props: {},
  },
  popoverOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedPopover()],
    props: {},
  },
  selectOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedSelect()],
    props: {},
  },
  selectSelected: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.ChangedSelect({ value: "monthly" })],
    props: {},
  },
  shortcutSheetFiltered: {
    layer: WorkbenchServicesLayer,
    messages: [
      OverlaysMsg.OpenedShortcutSheet(),
      OverlaysMsg.ChangedShortcutSheetQuery({ query: "go to" }),
    ],
    props: {},
  },
  shortcutSheetNoMatch: {
    layer: WorkbenchServicesLayer,
    messages: [
      OverlaysMsg.OpenedShortcutSheet(),
      OverlaysMsg.ChangedShortcutSheetQuery({ query: "zzz" }),
    ],
    props: {},
  },
  shortcutSheetOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedShortcutSheet()],
    props: {},
  },
  toastError: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.TriggeredToast({ kind: "error" })],
    props: {},
  },
  toastInfo: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.TriggeredToast({ kind: "info" })],
    props: {},
  },
  toastOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.TriggeredToast({ kind: "success" })],
    props: {},
  },
  toastWarning: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.TriggeredToast({ kind: "warning" })],
    props: {},
  },
  tooltipOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedTooltip()],
    props: {},
  },
  tooltipPlainOpen: {
    layer: WorkbenchServicesLayer,
    messages: [OverlaysMsg.OpenedTooltipPlain()],
    props: {},
  },
});

// ---------------------------------------------------------------------------
// 4. Workspace Shell, ViewBar, DataList, SplitPane & Inspector Workbench
// ---------------------------------------------------------------------------

const WorkspaceMsg = UiSchema.TaggedEnum({
  ChangedTooltip: { tooltip: Schema.NullOr(Schema.String) },
  ChangedCommandQuery: { query: Schema.String },
  ChangedShortcutsQuery: { query: Schema.String },
  ChangedLayout: { value: Schema.Array(Schema.String) },
  ChangedTheme: { preference: Schema.Literals(["system", "light", "dark"]) },
  ClosedAccountMenu: {},
  ClosedCommand: {},
  ClosedInspector: {},
  ClosedMobile: {},
  ClosedShortcuts: {},
  ClosedSwitcher: {},
  OpenedAccountMenu: {},
  OpenedCommand: {},
  OpenedInspector: { key: Schema.String },
  OpenedMobile: {},
  OpenedShortcuts: {},
  OpenedSwitcher: {},
  PoppedCommandSubpage: {},
  SelectedCommand: { id: Schema.String },
  SelectedRow: { key: Schema.String },
  ToggledCollapsed: {},
  ToggledSection: { open: Schema.Boolean },
});

const WorkspaceModel = Schema.Struct({
  accountOpen: Schema.Boolean,
  tooltip: Schema.NullOr(Schema.String),
  collapsed: Schema.Boolean,
  commandOpen: Schema.Boolean,
  commandQuery: Schema.String,
  commandSubpage: Schema.NullOr(Schema.Struct({ id: Schema.String, title: Schema.String })),
  inspectorKey: Schema.NullOr(Schema.String),
  layout: Schema.Array(Schema.String),
  mobileOpen: Schema.Boolean,
  sectionOpen: Schema.Boolean,
  selection: ListSelectionState,
  shortcutsOpen: Schema.Boolean,
  shortcutsQuery: Schema.String,
  switcherOpen: Schema.Boolean,
  theme: Schema.Literals(["system", "light", "dark"]),
});

const workspaceRows = [
  {
    date: "Dec 8",
    id: "PST-104",
    key: "pst-104",
    title: "Spring launch thread",
    tone: "brand" as const,
  },
  {
    date: "Dec 9",
    id: "PST-105",
    key: "pst-105",
    title: "Dual-theme token notes",
    tone: "success" as const,
  },
  {
    date: "Dec 12",
    id: "PST-108",
    key: "pst-108",
    title: "Campaign reel awaiting review",
    tone: "warning" as const,
  },
];

const workspaceKeys = workspaceRows.map((row) => row.key);

export const WorkspaceWorkbench = Html.component({
  message: WorkspaceMsg,
  model: WorkspaceModel,
  name: "WorkspaceWorkbench",
}).make({
  init: () => ({
    accountOpen: false,
    collapsed: false,
    tooltip: null,
    commandOpen: false,
    commandQuery: "",
    commandSubpage: null,
    inspectorKey: null,
    layout: ["list"],
    mobileOpen: false,
    sectionOpen: true,
    selection: { ...initialListSelection, activeKey: "pst-104" },
    shortcutsOpen: false,
    shortcutsQuery: "",
    switcherOpen: false,
    theme: "system" as ThemePreference,
  }),
  update: {
    ChangedCommandQuery: ($, { query }) => $.evolve({ commandQuery: query }),
    ChangedLayout: ($, { value }) =>
      $.evolve({ layout: value.length > 0 ? [...value] : $.model.layout }),
    ChangedTheme: ($, { preference }) =>
      $.evolve({ theme: preference }).run(
        ApplyWorkbenchThemeCommand.make({ preference }).pipe(Command.asNoop),
      ),
    ClosedAccountMenu: ($) => $.evolve({ accountOpen: false }),
    ClosedCommand: ($) => $.evolve({ commandOpen: false, commandQuery: "", commandSubpage: null }),
    ClosedInspector: ($) => $.evolve({ inspectorKey: null }),
    ClosedMobile: ($) => $.evolve({ mobileOpen: false }),
    ChangedShortcutsQuery: ($, { query }) => $.evolve({ shortcutsQuery: query }),
    ClosedShortcuts: ($) => $.evolve({ shortcutsOpen: false, shortcutsQuery: "" }),
    ClosedSwitcher: ($) => $.evolve({ switcherOpen: false }),
    OpenedAccountMenu: ($) => $.evolve({ accountOpen: true }),
    OpenedCommand: ($) => $.evolve({ commandOpen: true, commandQuery: "", commandSubpage: null }),
    OpenedInspector: ($, { key }) => $.evolve({ inspectorKey: key }),
    OpenedMobile: ($) => $.evolve({ mobileOpen: true }),
    OpenedShortcuts: ($) => $.evolve({ shortcutsOpen: true }),
    OpenedSwitcher: ($) => $.evolve({ switcherOpen: true }),
    PoppedCommandSubpage: ($) => $.evolve({ commandQuery: "", commandSubpage: null }),
    SelectedCommand: ($, { id }) =>
      id === "sub:theme"
        ? $.evolve({ commandQuery: "", commandSubpage: { id: "theme", title: "Theme" } })
        : $.evolve({ commandOpen: false, commandQuery: "", commandSubpage: null }),
    SelectedRow: ($, { key }) =>
      $.evolve({ selection: (sel) => toggleSelected(sel, workspaceKeys, key) }),
    ChangedTooltip: ($, { tooltip }) => $.evolve({ tooltip }),
    ToggledCollapsed: ($) => $.evolve({ collapsed: (v) => !v }),
    ToggledSection: ($, { open }) => $.evolve({ sectionOpen: open }),
  },
  view: (h, model) => {
    const activeLayout = model.layout[0] ?? "list";
    const inspected = workspaceRows.find((row) => row.key === model.inspectorKey);
    const commandItems = overlaySubCommandsOf(model.commandSubpage);

    return uiWorkspaceShell(h, {
      actions: uiToolbar(h, {
        ariaLabel: "Page actions",
        controls: [
          {
            icon: Search,
            kind: "button",
            label: "Search",
            onPress: WorkspaceMsg.OpenedCommand(),
            value: "search",
            variant: "ghost",
          },
          {
            icon: Plus,
            kind: "button",
            label: "New post",
            onPress: WorkspaceMsg.OpenedShortcuts(),
            value: "new",
            variant: "brand",
          },
        ],
        key: "wb-shell-toolbar",
      }),
      bottomTray: [
        uiButton(h, {
          onPress: WorkspaceMsg.OpenedCommand(),
          size: "xs",
          variant: "ghost",
        }).children(icon(h, Sparkles, "size-3.5"), "Agent"),
      ],
      breadcrumbs: [{ label: "Peal Studio" }],
      collapsed: model.collapsed,
      drawerKey: "wb-mobile-drawer",
      main: h.div.class("flex min-h-0 flex-1 flex-col").children(
        uiViewBar(h, {
          left: [
            uiToggleGroup(h, {
              ariaLabel: "View mode",
              items: [
                { icon: LayoutList, label: "All posts", value: "list" },
                { icon: Inbox, label: "Inbox split", value: "split" },
              ],
              key: "wb-view-tabs",
              onChange: (value) => WorkspaceMsg.ChangedLayout({ value: [...value] }),
              value: model.layout,
              variant: "pill",
            }),
            uiFilterChip(h, { label: "Status", tone: "brand", value: "Scheduled" }),
          ],
          right: [
            uiButton(h, {
              ariaLabel: "Filter",
              size: "icon-xs",
              variant: "secondary",
            }).children(icon(h, SlidersHorizontal, "size-3.5")),
            uiButton(h, {
              ariaLabel: "Notifications",
              size: "icon-xs",
              variant: "secondary",
            }).children(icon(h, Bell, "size-3.5")),
          ],
        }),
        activeLayout === "split"
          ? uiSplitPane(h, {
              detail: h.div
                .class("flex flex-col gap-4 p-6")
                .children(
                  h.h2.class("text-[15px] font-medium").children("Conversation thread"),
                  h.p
                    .class("text-ui text-ink-muted")
                    .children(
                      "400px split-pane list with 0.5px right hairline divider and 50px entity rows.",
                    ),
                ),
              list: uiDataList(h, {
                ariaLabel: "Inbox threads",
                children: workspaceRows.map((row) =>
                  uiDataRow(h, {
                    active: model.selection.activeKey === row.key,
                    density: "entity",
                    identifier: row.id,
                    onOpen: WorkspaceMsg.OpenedInspector({ key: row.key }),
                    rowKey: row.key,
                    timestamp: row.date,
                    title: row.title,
                    tone: row.tone,
                  }),
                ),
              }),
            })
          : h.div.class("flex min-h-0 flex-1").children(
              h.div.class("min-w-0 flex-1").children(
                uiDataList(h, {
                  ariaLabel: "Posts",
                  children: [
                    uiDataGroup(h, {
                      header: {
                        count: workspaceRows.length,
                        title: "Scheduled",
                        tone: "brand",
                      },
                      id: "wb-workspace-scheduled",
                      children: workspaceRows.map((row) =>
                        uiDataRow(h, {
                          active: model.selection.activeKey === row.key,
                          identifier: row.id,
                          onOpen: WorkspaceMsg.OpenedInspector({ key: row.key }),
                          onToggleSelect: WorkspaceMsg.SelectedRow({ key: row.key }),
                          rowKey: row.key,
                          selectable: true,
                          selected: model.selection.selectedKeys.includes(row.key),
                          timestamp: row.date,
                          title: row.title,
                          tone: row.tone,
                        }),
                      ),
                    }),
                  ],
                  multiselectable: true,
                }),
              ),
              inspected !== undefined &&
                uiInspectorPane(h, {
                  body: [
                    uiKeyValueRow(h, { children: inspected.id, label: "ID" }),
                    uiKeyValueRow(h, { children: inspected.date, label: "Scheduled" }),
                    uiKeyValueRow(h, {
                      children: uiBadge(h, "Scheduled", "brand"),
                      label: "Status",
                    }),
                  ],
                  onClose: WorkspaceMsg.ClosedInspector(),
                  subtitle: inspected.id,
                  title: inspected.title,
                }),
            ),
      ),
      mobileOpen: model.mobileOpen,
      onCloseMobile: WorkspaceMsg.ClosedMobile(),
      onOpenMobile: WorkspaceMsg.OpenedMobile(),
      onToggleCollapsed: WorkspaceMsg.ToggledCollapsed(),
      overlays: [
        uiCommand(h, {
          items: commandItems,
          key: "wb-shell-command",
          onClose: () => WorkspaceMsg.ClosedCommand(),
          onPopSubpage: () => WorkspaceMsg.PoppedCommandSubpage(),
          onQueryChange: (query) => WorkspaceMsg.ChangedCommandQuery({ query }),
          onSelect: (id) => WorkspaceMsg.SelectedCommand({ id }),
          open: model.commandOpen,
          query: model.commandQuery,
          subpage: model.commandSubpage,
          title: "Command menu",
        }),
        uiShortcutSheet(h, {
          emptyText: `No shortcut matches “${model.shortcutsQuery.trim()}”.`,
          groups: overlayShortcutGroups,
          key: "wb-shell-shortcuts",
          onClose: () => WorkspaceMsg.ClosedShortcuts(),
          onQueryChange: (query) => WorkspaceMsg.ChangedShortcutsQuery({ query }),
          open: model.shortcutsOpen,
          query: model.shortcutsQuery,
          searchLabel: "Search shortcuts",
          title: "Keyboard shortcuts",
        }),
      ],
      rail: uiRail(h, {
        foot: [
          uiRailItem(h, {
            icon: HelpCircle,
            key: "wb-rail-help",
            label: "Help",
            onPress: WorkspaceMsg.OpenedShortcuts(),
            shortcut: ["?"],
          }),
          uiRailAccount(h, {
            items: [
              { label: "Settings", shortcut: ["G", "S"], value: "settings" },
              { label: "PealAPI", value: "api" },
              {
                checked: model.theme === "system",
                label: "System",
                radioGroup: "theme",
                separatorBefore: true,
                value: "theme:system",
              },
              {
                checked: model.theme === "light",
                label: "Light",
                radioGroup: "theme",
                value: "theme:light",
              },
              {
                checked: model.theme === "dark",
                label: "Dark",
                radioGroup: "theme",
                value: "theme:dark",
              },
              { destructive: true, label: "Sign out", separatorBefore: true, value: "signout" },
            ],
            key: "wb-account-menu",
            name: "Alex Mercer",
            onClose: () => WorkspaceMsg.ClosedAccountMenu(),
            onOpen: () => WorkspaceMsg.OpenedAccountMenu(),
            onSelect: () => WorkspaceMsg.ClosedAccountMenu(),
            onTooltipClose: () => WorkspaceMsg.ChangedTooltip({ tooltip: null }),
            onTooltipOpen: () => WorkspaceMsg.ChangedTooltip({ tooltip: "account" }),
            open: model.accountOpen,
            tooltipLabel: "Account of Alex",
            tooltipOpen: model.tooltip === "account",
            unread: true,
          }),
        ],
        items: [
          uiRailItem(h, {
            current: true,
            href: "#home",
            icon: Activity,
            key: "wb-rail-home",
            label: "Home",
            shortcut: ["G", "H"],
          }),
          uiRailItem(h, {
            href: "#inbox",
            icon: Inbox,
            key: "wb-rail-inbox",
            label: "Inbox",
            shortcut: ["G", "I"],
          }),
          uiRailItem(h, {
            href: "#agent",
            icon: MessageSquare,
            key: "wb-rail-agent",
            label: "Agent",
          }),
          uiRailItem(h, {
            icon: Search,
            key: "wb-rail-search",
            label: "Search or jump to…",
            onPress: WorkspaceMsg.OpenedCommand(),
            shortcut: ["⌘", "K"],
          }),
        ],
        label: "Main navigation",
        switcher: uiRailSwitcher(h, {
          createLabel: "New workspace",
          currentName: "Peal Studio",
          key: "wb-ws-switcher",
          onClose: () => WorkspaceMsg.ClosedSwitcher(),
          onOpen: () => WorkspaceMsg.OpenedSwitcher(),
          onSelectWorkspace: () => WorkspaceMsg.ClosedSwitcher(),
          onTooltipClose: () => WorkspaceMsg.ChangedTooltip({ tooltip: null }),
          onTooltipOpen: () => WorkspaceMsg.ChangedTooltip({ tooltip: "switcher" }),
          open: model.switcherOpen,
          tooltipLabel: "Peal Studio — Switch workspace",
          tooltipOpen: model.tooltip === "switcher",
          workspaces: [{ active: true, id: "ws-1", name: "Peal Studio" }],
        }),
      }),
      sidebar: h.div.class("flex min-h-0 flex-1 flex-col pt-4").children(
        uiContextHeader(h, {
          actions: uiContextCompose(h, {
            icon: SquarePen,
            key: "wb-context-compose",
            label: "New post",
            onPress: WorkspaceMsg.OpenedShortcuts(),
            shortcut: ["C"],
          }),
          title: "Home",
        }),
        h.nav
          .attr("aria-label", "Workspace")
          .class("flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pt-6.5")
          .children(
            uiSidebarSection(h, {
              children: [
                uiSidebarItem(h, {
                  active: true,
                  badge: 12,
                  icon: LayoutList,
                  label: "Posts",
                  shortcut: ["G", "P"],
                }),
                uiSidebarItem(h, { icon: CalendarIcon, label: "Calendar", shortcut: ["G", "C"] }),
              ],
              title: "Workspace",
            }),
            uiCollapsible(h, {
              children: [uiSidebarItem(h, { label: "Drafts", shortcut: ["G", "D"] })],
              count: 1,
              key: "wb-views-collapsible",
              onToggle: (open) => WorkspaceMsg.ToggledSection({ open }),
              open: model.sectionOpen,
              title: "Views",
            }),
          ),
      ),
      title: "Posts",
    });
  },
});

export const WorkspaceWorkbenchCases = Case.make(WorkspaceWorkbench, {
  collapsed: {
    layer: WorkbenchServicesLayer,
    messages: [WorkspaceMsg.ToggledCollapsed()],
    props: {},
  },
  commandOpen: {
    layer: WorkbenchServicesLayer,
    messages: [WorkspaceMsg.OpenedCommand()],
    props: {},
  },
  default: {
    layer: WorkbenchServicesLayer,
    props: {},
  },
  // At 880px wide and narrower the contextual sidebar hides and the header's
  // menu button opens it as this drawer; wider than 880px the drawer's
  // content is the contextual sidebar beside the rail and the inset panel.
  drawerOpen: {
    layer: WorkbenchServicesLayer,
    messages: [WorkspaceMsg.OpenedMobile()],
    props: {},
  },
  shortcutSheetOpen: {
    layer: WorkbenchServicesLayer,
    messages: [WorkspaceMsg.OpenedShortcuts()],
    props: {},
  },
  splitInbox: {
    layer: WorkbenchServicesLayer,
    messages: [WorkspaceMsg.ChangedLayout({ value: ["split"] })],
    props: {},
  },
  withInspector: {
    layer: WorkbenchServicesLayer,
    messages: [
      WorkspaceMsg.SelectedRow({ key: "pst-104" }),
      WorkspaceMsg.OpenedInspector({ key: "pst-104" }),
    ],
    props: {},
  },
});

// ---------------------------------------------------------------------------
// 5. Sidebar rows and sections (DESIGN.md, Workspace Geometry)
// ---------------------------------------------------------------------------

const SidebarMsg = UiSchema.TaggedEnum({
  ToggledViews: { open: Schema.Boolean },
});

const SidebarStateSchema = Schema.Literals(["all", "rest", "current", "hover", "longFrenchLabels"]);

type SidebarState = typeof SidebarStateSchema.Type;

/**
 * The sidebar's rows and sections, one `244px` column per state, on the
 * canvas the rail sits on: at rest, with a current row, with a row under the
 * pointer (drawn `highlighted`, the hover fill and text without a pointer),
 * and with long French labels, which truncate. The shell's own switch at
 * `880px` is the workspace workbench's: view it at `881px` and `880px` wide.
 */
export const SidebarWorkbench = Html.component({
  message: SidebarMsg,
  model: Schema.Struct({ viewsOpen: Schema.Boolean }),
  name: "SidebarWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(SidebarStateSchema) }),
}).make({
  init: () => ({ viewsOpen: true }),
  update: {
    ToggledViews: ($, { open }) => $.evolve({ viewsOpen: open }),
  },
  view: (h, model) => {
    const shown = h.props.state ?? "all";

    const column = (state: Exclude<SidebarState, "all">, title: string) => {
      const french = state === "longFrenchLabels";
      const rows = [
        {
          icon: Activity,
          label: french ? "Accueil de l’espace de travail partagé" : "Home",
          shortcut: ["G", "H"],
        },
        {
          icon: LayoutList,
          label: french ? "Publications programmées pour l’équipe marketing" : "Posts",
          shortcut: ["G", "P"],
        },
        {
          icon: Inbox,
          label: french ? "Boîte de réception des commentaires" : "Inbox",
          shortcut: ["G", "I"],
        },
      ];

      return h.div
        .key(state)
        .class("flex w-61 shrink-0 flex-col gap-2")
        .children(
          h.p.class("px-3 text-ui-xs text-ink-tertiary").children(title),
          h.nav
            .attrs({ "aria-label": title, "data-slot": "workbench-sidebar" })
            .class("flex flex-col bg-canvas px-3 py-2")
            .children(
              uiSidebarSection(h, {
                children: rows.map((row, index) =>
                  uiSidebarItem(h, {
                    active: state !== "rest" && index === 1,
                    highlighted: state === "hover" && index === 2,
                    href: `#${state}-${String(index)}`,
                    icon: row.icon,
                    label: row.label,
                    shortcut: row.shortcut,
                  }),
                ),
                title: french ? "Espace de travail partagé avec l’équipe" : "Workspace",
              }),
              uiCollapsible(h, {
                children: [
                  uiSidebarItem(h, {
                    href: `#${state}-calendar`,
                    icon: CalendarIcon,
                    label: french ? "Calendrier éditorial du trimestre" : "Calendar",
                    shortcut: ["G", "C"],
                  }),
                ],
                className: "mt-2",
                key: `wb-sidebar-views-${state}`,
                onToggle: (open) => SidebarMsg.ToggledViews({ open }),
                open: model.viewsOpen,
                title: french ? "Vues enregistrées" : "Views",
              }),
            ),
        );
    };

    const columns: readonly (readonly [Exclude<SidebarState, "all">, string])[] = [
      ["rest", "Rest"],
      ["current", "Current"],
      ["hover", "Hover"],
      ["longFrenchLabels", "Long French labels"],
    ];

    return h.div
      .attr("data-slot", "workbench-sidebar-states")
      .class("flex min-h-dvh flex-wrap items-start gap-6 bg-canvas p-6 text-foreground")
      .children(
        ...columns
          .filter(([state]) => shown === "all" || shown === state)
          .map(([state, title]) => column(state, title)),
      );
  },
});

export const SidebarWorkbenchCases = Case.make(SidebarWorkbench, {
  current: { props: { state: "current" as const } },
  default: { props: {} },
  hover: { props: { state: "hover" as const } },
  longFrenchLabels: { props: { state: "longFrenchLabels" as const } },
  rest: { props: { state: "rest" as const } },
});

// ---------------------------------------------------------------------------
// 5a. Rail, contextual sidebar and bottom tab bar (DESIGN.md, Rail)
// ---------------------------------------------------------------------------

const RailWorkbenchMsg = UiSchema.TaggedEnum({
  ChangedRailTooltip: { tooltip: Schema.NullOr(Schema.Literals(["account", "switcher"])) },
  ChangedTheme: { preference: Schema.Literals(["system", "light", "dark"]) },
  ClosedAccount: {},
  ClosedDrawer: {},
  ClosedMore: {},
  ClosedSwitcher: {},
  Ignored: {},
  OpenedAccount: {},
  OpenedDrawer: {},
  OpenedMore: {},
  OpenedSwitcher: {},
  ToggledSidebar: {},
});

const RailStateSchema = Schema.Literals([
  "home",
  "inbox",
  "inboxFrench",
  "agent",
  "agentFrench",
  "settings",
  "api",
  "staff",
  "viewer",
  "french",
  "collapsed",
  "pending",
]);

type RailState = typeof RailStateSchema.Type;

const railPaths: Readonly<Record<RailState, string>> = {
  agent: "/agent",
  agentFrench: "/agent",
  api: "/settings/api-keys",
  collapsed: "/posts",
  french: "/posts",
  home: "",
  inbox: "/inbox",
  inboxFrench: "/inbox",
  pending: "",
  settings: "/settings/tags",
  staff: "/posts",
  viewer: "",
};

/**
 * The inbox's and the agent's lists as their contexts draw them
 * (`uiContextList`, DESIGN.md, Contextual sidebar), for the workbench: the
 * inbox's Filter and Display buttons, its views and a few rows, the first
 * one open; the agent's New chat and today's chats, the first one open.
 * The pages draw them from their queries (`InboxList`, `AgentChatList`).
 */
const railContextList = (
  h: Html.H<typeof RailWorkbenchMsg.Type>,
  options: {
    readonly context: "agent" | "inbox";
    readonly surface: "drawer" | "sidebar";
    readonly menu: View.Input<typeof RailWorkbenchMsg.Type>;
    readonly locale: "en" | "fr";
    readonly workspaceId: string;
  },
) => {
  const tr = createTranslator(options.locale);
  const ws = options.workspaceId;

  if (options.context === "agent") {
    const chats = [
      { id: "c-launch", starred: true, title: "Launch week drafts for LinkedIn and Bluesky" },
      { id: "c-replies", starred: false, title: "Answer the waiting comments" },
      { id: "c-report", starred: false, title: "Weekly report" },
    ];

    return uiContextList(h, {
      ...(options.surface === "sidebar"
        ? {
            actions: uiContextCompose(h, {
              icon: SquarePen,
              key: "wb-agent-new-chat",
              label: tr.t("Agent.newChat"),
              onPress: RailWorkbenchMsg.Ignored(),
            }),
          }
        : {}),
      body: h.nav
        .attr("aria-label", tr.t("Agent.recent"))
        .class("flex flex-col gap-2")
        .children(
          options.surface === "drawer" &&
            uiSidebarItem(h, {
              icon: Plus,
              label: tr.t("Agent.newChat"),
              onPress: RailWorkbenchMsg.Ignored(),
            }),
          h.div.class("flex flex-col gap-px").children(
            h.div
              .attr("id", `wb-agent-today-${options.surface}`)
              .class("flex h-7 items-center px-1 text-ui-xs font-medium text-ink-muted")
              .children(tr.t("Agent.groups.today")),
            h.div
              .attrs({ "aria-labelledby": `wb-agent-today-${options.surface}`, role: "list" })
              .class("flex flex-col gap-px")
              .children(
                ...chats.map((chat, index) =>
                  h.div
                    .key(chat.id)
                    .attrs({ "data-slot": "agent-chat-row", role: "listitem" })
                    .class("relative flex items-center")
                    .children(
                      uiSidebarItem(h, {
                        active: index === 0,
                        badge: "2h",
                        href: `#${chat.id}`,
                        ...(chat.starred ? { icon: Star } : {}),
                        label: chat.title,
                      }),
                      h.span
                        .attr("data-slot", "agent-chat-row-menu")
                        .class("absolute end-0.5 top-1/2 inline-flex -translate-y-1/2")
                        .children(
                          uiIconMenu(h, {
                            align: "end",
                            ariaLabel: tr.t("Agent.menu.moreActionsFor", { title: chat.title }),
                            icon: icon(h, Ellipsis, "size-3.5"),
                            items: [
                              {
                                icon: Star,
                                label: chat.starred
                                  ? tr.t("Agent.menu.unstar")
                                  : tr.t("Agent.menu.star"),
                                value: "star",
                              },
                              {
                                icon: Pencil,
                                label: tr.t("Agent.menu.rename"),
                                value: "rename",
                              },
                              {
                                destructive: true,
                                icon: Trash2,
                                label: tr.t("Agent.menu.delete"),
                                separatorBefore: true,
                                value: "delete",
                              },
                            ],
                            key: `wb-chat-menu-${options.surface}-${chat.id}`,
                            label: tr.t("PostDetail.moreActions"),
                            onClose: () => RailWorkbenchMsg.Ignored(),
                            onOpen: () => RailWorkbenchMsg.Ignored(),
                            onSelect: () => RailWorkbenchMsg.Ignored(),
                            onTooltipClose: () => RailWorkbenchMsg.Ignored(),
                            onTooltipOpen: () => RailWorkbenchMsg.Ignored(),
                            open: false,
                            tooltipOpen: false,
                            triggerClassName:
                              "inline-grid size-6 cursor-pointer place-items-center rounded-full text-ink-tertiary outline-none transition-colors duration-(--speed-control-fade) ease-control hover:bg-control-hover hover:text-foreground aria-expanded:bg-control-pressed aria-expanded:text-foreground focus-visible:ring-1 focus-visible:ring-brand-focus",
                          }),
                        ),
                    ),
                ),
              ),
          ),
        ),
      menu: options.menu,
      surface: options.surface,
      title: tr.t("WorkspaceShell.pages.agent"),
    });
  }

  const rows = [
    inboxThreadRow(h, {
      channelLabel: "@northwind@mastodon.social on Mastodon",
      comments: 3,
      current: true,
      href: `/${ws}/inbox/t-current`,
      lastCommentAt: wbInboxAt,
      locale: options.locale,
      platform: "mastodon",
      rowKey: "wb-context-current",
      unanswered: 2,
    }),
    inboxThreadRow(h, {
      channelLabel: "northwind.bsky.social on Bluesky",
      comments: 4,
      current: false,
      href: `/${ws}/inbox/t-bluesky`,
      lastCommentAt: wbInboxAt,
      locale: options.locale,
      platform: "bluesky",
      rowKey: "wb-context-bluesky",
      unanswered: 1,
    }),
    inboxThreadRow(h, {
      channelLabel: "Northwind Studio — the long-form newsletter of the design team",
      comments: 6,
      current: false,
      href: `/${ws}/inbox/t-long`,
      lastCommentAt: wbInboxAt,
      locale: options.locale,
      platform: "linkedin",
      rowKey: "wb-context-long",
      unanswered: 0,
    }),
  ];

  return uiContextList(h, {
    actions: [
      IconPopover(h, {
        key: "wb-inbox-filter",
        onEmit: () => RailWorkbenchMsg.Ignored(),
        props: { label: tr.t("Lists.filters"), open: false },
        slots: { content: false, icon: icon(h, ListFilter, "size-3.5") },
      }),
      IconPopover(h, {
        key: "wb-inbox-display",
        onEmit: () => RailWorkbenchMsg.Ignored(),
        props: { label: tr.t("Lists.display"), open: false },
        slots: { content: false, icon: icon(h, SlidersHorizontal, "size-3.5") },
      }),
    ],
    body: uiDataList(h, {
      ariaLabel: tr.t("InboxList.comments"),
      semantics: "list",
      children: rows.map((row, index) =>
        h.div
          .key(`wb-context-row-${String(index)}`)
          .attr("role", "listitem")
          .children(row),
      ),
    }),
    bodyInset: "rows",
    menu: options.menu,
    surface: options.surface,
    title: tr.t("WorkspaceShell.pages.inbox"),
    toolbar: uiViewTabs(h, {
      ariaLabel: tr.t("InboxList.lists"),
      className: "min-w-0 flex-wrap",
      tabs: [
        {
          count: 2,
          current: true,
          href: "#comments",
          key: "comments",
          label: tr.t("InboxList.comments"),
        },
        { current: false, href: "#reviews", key: "reviews", label: tr.t("InboxList.reviews") },
        {
          count: 1,
          current: false,
          href: "#messages",
          key: "messages",
          label: tr.t("InboxList.messages"),
        },
      ],
    }),
  });
};

/**
 * The workspace frame with its rail and contextual sidebar (`workspaceFrame`),
 * for an owner of a synthetic workspace: on Home, the inbox and the agent
 * (their own lists in the contextual sidebar, also in French), a settings
 * page (the settings sidebar), PealAPI, as staff (the staff console in the
 * account menu), as a viewer (no New post, no agent), in French, and with
 * the contextual sidebar hidden. `open` opens the account menu, the
 * workspace switcher, the drawer (the context's list as `880px` and
 * narrower show it) or, below `640px`, the More sheet. View it at `1440px`,
 * `880px` (the drawer) and `390px` (the bottom tab bar).
 */
export const RailWorkbench = Html.component({
  message: RailWorkbenchMsg,
  model: Schema.Struct({
    accountOpen: Schema.Boolean,
    collapsed: Schema.Boolean,
    mobileOpen: Schema.Boolean,
    moreOpen: Schema.Boolean,
    railTooltip: Schema.NullOr(Schema.Literals(["account", "switcher"])),
    switcherOpen: Schema.Boolean,
    theme: Schema.Literals(["system", "light", "dark"]),
  }),
  name: "RailWorkbench",
  props: Schema.Struct({
    state: Schema.optionalKey(RailStateSchema),
    open: Schema.optionalKey(Schema.Literals(["account", "drawer", "more", "switcher"])),
  }),
}).make({
  init: ($) => ({
    accountOpen: $.props.open === "account",
    collapsed: $.props.state === "collapsed",
    mobileOpen: $.props.open === "drawer",
    moreOpen: $.props.open === "more",
    railTooltip: null,
    switcherOpen: $.props.open === "switcher",
    theme: "system" as const,
  }),
  update: {
    ChangedRailTooltip: ($, { tooltip }) => $.evolve({ railTooltip: tooltip }),
    ChangedTheme: ($, { preference }) => $.evolve({ accountOpen: false, theme: preference }),
    ClosedAccount: ($) => $.evolve({ accountOpen: false }),
    ClosedDrawer: ($) => $.evolve({ mobileOpen: false }),
    ClosedMore: ($) => $.evolve({ moreOpen: false }),
    ClosedSwitcher: ($) => $.evolve({ switcherOpen: false }),
    Ignored: ($) => $.evolve({ accountOpen: false, moreOpen: false, switcherOpen: false }),
    OpenedAccount: ($) => $.evolve({ accountOpen: true, switcherOpen: false }),
    OpenedDrawer: ($) => $.evolve({ mobileOpen: true }),
    OpenedMore: ($) => $.evolve({ moreOpen: true }),
    OpenedSwitcher: ($) => $.evolve({ accountOpen: false, switcherOpen: true }),
    ToggledSidebar: ($) => $.evolve({ collapsed: (collapsed) => !collapsed }),
  },
  view: (h, model) => {
    const state = h.props.state ?? "home";
    const locale =
      state === "french" || state === "inboxFrench" || state === "agentFrench" ? "fr" : "en";
    const listContext =
      state === "inbox" || state === "inboxFrench"
        ? ("inbox" as const)
        : state === "agent" || state === "agentFrench"
          ? ("agent" as const)
          : null;
    const tr = createTranslator(locale);
    const workspaceId = "northwind-studio";
    const permissions =
      state === "viewer"
        ? permissionsOf("viewer")
        : [...permissionsOf("owner"), "assistant:use", "media:upload"];

    return workspaceFrame(
      h,
      {
        accountMenuOpen: model.accountOpen,
        ...(listContext !== null
          ? {
              contextList: (
                surface: "drawer" | "sidebar",
                menu: View.Input<typeof RailWorkbenchMsg.Type>,
              ) => railContextList(h, { context: listContext, locale, menu, surface, workspaceId }),
            }
          : {}),
        locale,
        mobileMenuOpen: model.mobileOpen,
        moreOpen: model.moreOpen,
        onChangeTheme: (preference) => RailWorkbenchMsg.ChangedTheme({ preference }),
        onCloseAccountMenu: () => RailWorkbenchMsg.ClosedAccount(),
        onCloseMobileMenu: RailWorkbenchMsg.ClosedDrawer(),
        onCloseMore: RailWorkbenchMsg.ClosedMore(),
        onCloseSwitcher: () => RailWorkbenchMsg.ClosedSwitcher(),
        onCreateWorkspace: RailWorkbenchMsg.Ignored(),
        ...(state === "viewer" ? {} : { onNewPost: RailWorkbenchMsg.Ignored() }),
        onOpenAccountMenu: () => RailWorkbenchMsg.OpenedAccount(),
        onOpenCommandMenu: RailWorkbenchMsg.Ignored(),
        onOpenHelp: RailWorkbenchMsg.Ignored(),
        onOpenMobileMenu: RailWorkbenchMsg.OpenedDrawer(),
        onOpenMore: RailWorkbenchMsg.OpenedMore(),
        onOpenShortcuts: RailWorkbenchMsg.Ignored(),
        onOpenSwitcher: () => RailWorkbenchMsg.OpenedSwitcher(),
        onSelectAccountAction: (action) =>
          action === "action:sidebar"
            ? RailWorkbenchMsg.ToggledSidebar()
            : RailWorkbenchMsg.Ignored(),
        onSelectWorkspace: () => RailWorkbenchMsg.Ignored(),
        onToggleSidebar: RailWorkbenchMsg.ToggledSidebar(),
        onRailTooltip: (tooltip) => RailWorkbenchMsg.ChangedRailTooltip({ tooltip }),
        pathname: `/${workspaceId}${railPaths[state]}`,
        permissions: state === "pending" ? [] : permissions,
        permissionsPending: state === "pending",
        railTooltip: model.railTooltip,
        sidebarCollapsed: model.collapsed,
        switcherOpen: model.switcherOpen,
        theme: model.theme,
        tr,
        unreadNotifications: 3,
        user: {
          activeWorkspaceId: workspaceId,
          email: "alex.martin@example.com",
          emailVerified: true,
          id: "user-alex",
          impersonatedBy: null,
          language: locale,
          name: "Alex Martin",
          role: state === "staff" ? "admin" : null,
          twoFactorEnabled: true,
        },
        workspaceId,
        workspaceName: "Northwind Studio",
        workspaces: [
          { active: true, id: workspaceId, name: "Northwind Studio" },
          { active: false, id: "harbor-bakery", name: "Harbor Bakery" },
        ],
      },
      h.div
        .attr("data-slot", "workbench-rail-page")
        .class("p-6 text-ui text-ink-muted")
        .children(tr.t("WorkspaceShell.label")),
    );
  },
});

export const RailWorkbenchCases = Case.make(RailWorkbench, {
  accountOpen: { props: { open: "account" as const } },
  agent: { props: { state: "agent" as const } },
  agentDrawer: { props: { open: "drawer" as const, state: "agent" as const } },
  agentFrench: { props: { state: "agentFrench" as const } },
  api: { props: { state: "api" as const } },
  collapsed: { props: { state: "collapsed" as const } },
  default: { props: {} },
  french: { props: { state: "french" as const } },
  inbox: { props: { state: "inbox" as const } },
  inboxDrawer: { props: { open: "drawer" as const, state: "inbox" as const } },
  inboxFrench: { props: { state: "inboxFrench" as const } },
  moreOpen: { props: { open: "more" as const } },
  pending: { props: { state: "pending" as const } },
  settings: { props: { state: "settings" as const } },
  staffAccountOpen: { props: { open: "account" as const, state: "staff" as const } },
  switcherOpen: { props: { open: "switcher" as const } },
  viewer: { props: { state: "viewer" as const } },
});

const BottomBarStateSchema = Schema.Literals(["all", "home", "inbox", "agent", "more", "viewer"]);

type BottomBarState = typeof BottomBarStateSchema.Type;

/**
 * The bottom tab bar below `640px` (`uiBottomBar`), drawn in the flow in a
 * `390px` column per state: Home, Inbox or Agent current, More open, and a
 * viewer's (no Inbox, no compose button).
 */
export const BottomBarWorkbench = Html.component({
  message: RailWorkbenchMsg,
  model: Schema.Struct({}),
  name: "BottomBarWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(BottomBarStateSchema) }),
}).make({
  init: () => ({}),
  update: {
    ChangedRailTooltip: ($) => $.model,
    ChangedTheme: ($) => $.model,
    ClosedAccount: ($) => $.model,
    ClosedDrawer: ($) => $.model,
    ClosedMore: ($) => $.model,
    ClosedSwitcher: ($) => $.model,
    Ignored: ($) => $.model,
    OpenedAccount: ($) => $.model,
    OpenedDrawer: ($) => $.model,
    OpenedMore: ($) => $.model,
    OpenedSwitcher: ($) => $.model,
    ToggledSidebar: ($) => $.model,
  },
  view: (h) => {
    const shown = h.props.state ?? "all";
    const states: readonly Exclude<BottomBarState, "all">[] = [
      "home",
      "inbox",
      "agent",
      "more",
      "viewer",
    ];

    return h.div
      .attr("data-slot", "workbench-bottom-bars")
      .class("flex min-h-dvh flex-wrap items-start gap-6 bg-canvas p-6 text-foreground")
      .children(
        ...states
          .filter((state) => shown === "all" || shown === state)
          .map((state) =>
            h.div
              .key(state)
              .class("flex w-97.5 flex-col gap-2 bg-canvas px-3 py-3")
              .children(
                h.p.class("text-ui-xs text-ink-tertiary").children(state),
                uiBottomBar(h, {
                  ...(state === "viewer"
                    ? {}
                    : {
                        compose: {
                          icon: SquarePen,
                          label: "New post",
                          onPress: RailWorkbenchMsg.Ignored(),
                        },
                      }),
                  inline: true,
                  items: [
                    {
                      current: state === "home",
                      href: `#${state}-home`,
                      icon: Activity,
                      key: "home",
                      label: "Home",
                    },
                    ...(state === "viewer"
                      ? []
                      : [
                          {
                            current: state === "inbox",
                            href: `#${state}-inbox`,
                            icon: Inbox,
                            key: "inbox",
                            label: "Inbox",
                          },
                        ]),
                    {
                      current: state === "agent",
                      href: `#${state}-agent`,
                      icon: MessageSquare,
                      key: "agent",
                      label: "Agent",
                    },
                    {
                      icon: Search,
                      key: "search",
                      label: "Search or jump to…",
                      onPress: RailWorkbenchMsg.Ignored(),
                    },
                    {
                      dot: state !== "viewer",
                      expanded: state === "more",
                      icon: Ellipsis,
                      key: "more",
                      label: "More",
                      onPress: RailWorkbenchMsg.Ignored(),
                    },
                  ],
                  label: `Main navigation (${state})`,
                }),
              ),
          ),
      );
  },
});

export const BottomBarWorkbenchCases = Case.make(BottomBarWorkbench, {
  agent: { props: { state: "agent" as const } },
  default: { props: {} },
  home: { props: { state: "home" as const } },
  inbox: { props: { state: "inbox" as const } },
  more: { props: { state: "more" as const } },
  viewer: { props: { state: "viewer" as const } },
});

// ---------------------------------------------------------------------------
// 5b. Settings sidebar (DESIGN.md, Workspace Geometry: Settings sidebar)
// ---------------------------------------------------------------------------

const SettingsSidebarWorkbenchMsg = UiSchema.TaggedEnum({
  ChangedQuery: { query: Schema.String },
});

const SettingsSidebarStateSchema = Schema.Literals([
  "full",
  "filtered",
  "noMatch",
  "french",
  "member",
]);

/**
 * The settings sidebar on a `244px` rail of the canvas, with the pages an
 * owner may open from the Notifications page: all of them; filtered by a
 * query ("rep", which finds Repeating posts and Comment replies); with a
 * query that matches nothing; in French; and for a viewer, whose role opens
 * no billing, direct messages, assistant or agent settings, which stay out
 * of the sidebar. The search works: typing filters, Escape clears.
 */
export const SettingsSidebarWorkbench = Html.component({
  message: SettingsSidebarWorkbenchMsg,
  model: Schema.Struct({ query: Schema.String }),
  name: "SettingsSidebarWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(SettingsSidebarStateSchema) }),
}).make({
  init: ($) => ({
    query:
      $.props.state === "filtered" ? "rep" : $.props.state === "noMatch" ? "invoices 2019" : "",
  }),
  update: {
    ChangedQuery: ($, { query }) => $.evolve({ query }),
  },
  view: (h, model) => {
    const state = h.props.state ?? "full";
    const locale = state === "french" ? "fr" : "en";
    const tr = createTranslator(locale);
    const workspaceId = "northwind-studio";
    const groups = settingsSidebarGroupsOf({
      locale,
      pathname: `/${workspaceId}/notifications`,
      permissions: permissionsOf(state === "member" ? "viewer" : "owner"),
      unreadNotifications: 3,
      workspaceId,
    });

    return h.div
      .attr("data-slot", "workbench-settings-sidebar")
      .class("flex min-h-dvh bg-canvas text-foreground")
      .children(
        h.nav
          .attr("aria-label", tr.t("WorkspaceShell.sections.settings"))
          .class("flex w-61 shrink-0 flex-col px-3 pb-2")
          .children(
            uiSettingsSidebar(h, {
              back: { href: `#${workspaceId}`, label: tr.t("WorkspaceShell.back") },
              emptyAnnouncement: tr.t("WorkspaceShell.settingsSearch.none"),
              emptyText: tr.t("WorkspaceShell.settingsSearch.empty", {
                query: model.query.trim(),
              }),
              groups,
              onQueryChange: (query) => SettingsSidebarWorkbenchMsg.ChangedQuery({ query }),
              query: model.query,
              searchLabel: tr.t("WorkspaceShell.settingsSearch.label"),
              searchPlaceholder: tr.t("WorkspaceShell.settingsSearch.placeholder"),
            }),
          ),
      );
  },
});

export const SettingsSidebarWorkbenchCases = Case.make(SettingsSidebarWorkbench, {
  default: { props: {} },
  filtered: { props: { state: "filtered" as const } },
  french: { props: { state: "french" as const } },
  member: { props: { state: "member" as const } },
  noMatch: { props: { state: "noMatch" as const } },
});

// ---------------------------------------------------------------------------
// 5c. Settings dialog (DESIGN.md, Dialogs: Settings dialog)
// ---------------------------------------------------------------------------

const SettingsDialogWorkbenchMsg = UiSchema.TaggedEnum({
  ChangedQuery: { query: Schema.String },
  Closed: {},
  Followed: { href: Schema.String },
  ShowedList: {},
  Toggled: {},
});

const SettingsDialogStateSchema = Schema.Literals([
  "account",
  "preferences",
  "notifications",
  "notificationSettings",
  "accountSecurity",
  "agentSettings",
  "search",
  "noMatch",
  "list",
  "french",
]);

const settingsDialogPaths: Readonly<Record<string, string>> = {
  account: "/settings/account",
  accountSecurity: "/settings/account/security",
  agentSettings: "/settings/agent",
  notificationSettings: "/settings/notifications",
  notifications: "/notifications",
  preferences: "/settings/account/preferences",
};

/**
 * The settings dialog over a workspace page, open on each of the person's
 * own pages (a stand-in page: its title, then a card of synthetic rows); with
 * a search ("not", which finds Notifications and Email notifications), with
 * a query that matches nothing, below `640px` with the list in the page's
 * place (`list`; at a wider window the dialog shows both panes), and in
 * French. The search works and a row changes the page in place.
 */
export const SettingsDialogWorkbench = Html.component({
  message: SettingsDialogWorkbenchMsg,
  model: Schema.Struct({
    list: Schema.Boolean,
    open: Schema.Boolean,
    page: Schema.String,
    query: Schema.String,
  }),
  name: "SettingsDialogWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(SettingsDialogStateSchema) }),
}).make({
  init: ($) => {
    const state = $.props.state ?? "preferences";

    return {
      list: state === "list",
      open: true,
      page: state in settingsDialogPaths ? state : "preferences",
      query: state === "search" ? "not" : state === "noMatch" ? "invoices 2019" : "",
    };
  },
  update: {
    ChangedQuery: ($, { query }) => $.evolve({ query }),
    Closed: ($) => $.evolve({ open: false }),
    Followed: ($, { href }) => {
      const page = Object.keys(settingsDialogPaths).find((key) =>
        href.endsWith(settingsDialogPaths[key] ?? ""),
      );

      return $.evolve({ list: false, page: page ?? $.model.page });
    },
    ShowedList: ($) => $.evolve({ list: true }),
    Toggled: ($) => $.model,
  },
  view: (h, model) => {
    const state = h.props.state ?? "preferences";
    const locale = state === "french" ? "fr" : "en";
    const tr = createTranslator(locale);
    const workspaceId = "northwind-studio";
    const pathname = `/${workspaceId}${settingsDialogPaths[model.page] ?? "/settings/account"}`;
    const groups = settingsSidebarGroupsOf({
      locale,
      pathname,
      permissions: [...permissionsOf("owner"), "assistant:use"],
      unreadNotifications: 3,
      workspaceId,
    }).filter((group) => group.key === "personal");
    const title = tr.t(`WorkspaceShell.pages.${model.page}`);

    return h.div
      .attr("data-slot", "workbench-settings-dialog")
      .class("flex min-h-dvh bg-canvas text-foreground")
      .children(
        uiSettingsDialog(h, {
          closeLabel: tr.t("Shortcuts.close"),
          content: h.div.key(`wb-settings-dialog-${model.page}`).children(
            uiSettingsPage(
              h,
              uiSettingsGroup(
                h,
                { heading: "page", title },
                uiSettingsCard(
                  h,
                  uiSettingsRow(
                    h,
                    { description: "A synthetic setting of this page.", label: "First setting" },
                    uiSwitch(h, {
                      ariaLabel: "First setting",
                      checked: true,
                      onToggle: () => SettingsDialogWorkbenchMsg.Toggled(),
                    }),
                  ),
                  uiSettingsRow(
                    h,
                    { description: "Another synthetic setting.", label: "Second setting" },
                    uiSwitch(h, {
                      ariaLabel: "Second setting",
                      checked: false,
                      onToggle: () => SettingsDialogWorkbenchMsg.Toggled(),
                    }),
                  ),
                ),
              ),
            ),
          ),
          contentKey: model.page,
          key: "wb-settings-dialog",
          label: title,
          listLabel: tr.t("AccountSettings.title"),
          listShown: model.list,
          nav: uiSettingsSidebar(h, {
            emptyAnnouncement: tr.t("WorkspaceShell.settingsSearch.none"),
            emptyText: tr.t("WorkspaceShell.settingsSearch.empty", { query: model.query.trim() }),
            groups,
            onFollow: (href) => SettingsDialogWorkbenchMsg.Followed({ href }),
            onQueryChange: (query) => SettingsDialogWorkbenchMsg.ChangedQuery({ query }),
            query: model.query,
            searchLabel: tr.t("WorkspaceShell.settingsSearch.label"),
            searchPlaceholder: tr.t("WorkspaceShell.settingsSearch.placeholder"),
          }),
          navLabel: tr.t("AccountSettings.title"),
          onClose: () => SettingsDialogWorkbenchMsg.Closed(),
          onShowList: SettingsDialogWorkbenchMsg.ShowedList(),
          open: model.open,
        }),
      );
  },
});

export const SettingsDialogWorkbenchCases = Case.make(SettingsDialogWorkbench, {
  account: { props: { state: "account" as const } },
  accountSecurity: { props: { state: "accountSecurity" as const } },
  agentSettings: { props: { state: "agentSettings" as const } },
  default: { props: {} },
  french: { props: { state: "french" as const } },
  list: { props: { state: "list" as const } },
  noMatch: { props: { state: "noMatch" as const } },
  notificationSettings: { props: { state: "notificationSettings" as const } },
  notifications: { props: { state: "notifications" as const } },
  search: { props: { state: "search" as const } },
});

const ComposerDialogWorkbenchMsg = UiSchema.TaggedEnum({
  CancelledDiscard: {},
  ChangedText: { value: Schema.String },
  ChangedTitle: { value: Schema.String },
  ConfirmedDiscard: {},
  RequestedClose: {},
  RequestedExpand: {},
  ToggledChannel: { id: Schema.String },
});

const ComposerDialogStateSchema = Schema.Literals(["empty", "dirty", "mobile", "french"]);

const wbComposerChannels = [
  { handle: "@northwind.bsky.social", id: "ch_bsky", platform: "bluesky" as const },
  { handle: "@northwind@mastodon.example", id: "ch_masto", platform: "mastodon" as const },
] as const;

/**
 * The modal composer dialog (DESIGN.md, Dialogs: Composer dialog) over a
 * workspace canvas: empty, dirty with channels selected (asking before
 * discarding on Escape/Close), narrow mobile sheet, and French locale.
 */
export const ComposerDialogWorkbench = Html.component({
  message: ComposerDialogWorkbenchMsg,
  model: Schema.Struct({
    channels: Schema.Array(Schema.String),
    discardAction: Schema.Literals(["close", "expand"]),
    discardOpen: Schema.Boolean,
    expanded: Schema.Boolean,
    open: Schema.Boolean,
    text: Schema.String,
    title: Schema.String,
  }),
  name: "ComposerDialogWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(ComposerDialogStateSchema) }),
}).make({
  init: ($) => {
    const state = $.props.state ?? "empty";
    const dirty = state === "dirty";

    return {
      channels: dirty ? ["ch_bsky", "ch_masto"] : [],
      discardAction: "close" as const,
      discardOpen: false,
      expanded: false,
      open: true,
      text: dirty
        ? "Synthetic launch announcement for Northwind Studio across Bluesky and Mastodon."
        : "",
      title: dirty ? "Spring workshop" : "",
    };
  },
  update: {
    CancelledDiscard: ($) => $.evolve({ discardOpen: false }),
    ChangedText: ($, { value }) => $.evolve({ text: value }),
    ChangedTitle: ($, { value }) => $.evolve({ title: value }),
    ConfirmedDiscard: ($) =>
      $.evolve({
        discardAction: "close" as const,
        discardOpen: false,
        expanded: $.model.discardAction === "expand" ? true : $.model.expanded,
        open: false,
        text: "",
        title: "",
      }),
    RequestedClose: ($) =>
      $.model.text.trim() !== "" || $.model.title.trim() !== ""
        ? $.evolve({ discardAction: "close" as const, discardOpen: true })
        : $.evolve({ open: false }),
    RequestedExpand: ($) =>
      $.model.text.trim() !== "" || $.model.title.trim() !== ""
        ? $.evolve({ discardAction: "expand" as const, discardOpen: true })
        : $.evolve({ expanded: true, open: false }),
    ToggledChannel: ($, { id }) =>
      $.evolve({
        channels: (prev) =>
          prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
      }),
  },
  view: (h, model) => {
    const state = h.props.state ?? "empty";
    const locale = state === "french" ? "fr" : "en";
    const tr = createTranslator(locale);

    return h.div
      .attr("data-slot", "workbench-composer-dialog")
      .class(
        state === "mobile"
          ? "mx-auto flex min-h-dvh w-97.5 bg-canvas text-foreground"
          : "flex min-h-dvh bg-canvas text-foreground",
      )
      .children(
        uiComposerDialog(h, {
          body: h.div.class("flex flex-col").children(
            h.div.class("flex flex-col gap-2 px-6 pt-4 pb-3").children(
              uiInput(h, {
                ariaLabel: tr.t("Articles.editor.title"),
                className: "text-large font-semibold",
                id: "wb-post-title",
                onUpdate: (value) => ComposerDialogWorkbenchMsg.ChangedTitle({ value }),
                placeholder: tr.t("Articles.editor.title"),
                type: "text",
                value: model.title,
                variant: "plain",
              }),
              uiTextarea(h, {
                ariaLabel: tr.t("Posts.Composer.textLabel"),
                autoFocus: true,
                className: "min-h-36 resize-none text-regular leading-copy font-normal",
                id: "wb-post-text",
                onUpdate: (value) => ComposerDialogWorkbenchMsg.ChangedText({ value }),
                placeholder: tr.t("Posts.Composer.textPlaceholder"),
                rows: 6,
                value: model.text,
                variant: "plain",
              }),
            ),
            h.div.class("flex flex-wrap items-center gap-1.5 px-6 pb-4").children(
              ...wbComposerChannels.map((ch) => {
                const checked = model.channels.includes(ch.id);

                return uiButton(h, {
                  onPress: ComposerDialogWorkbenchMsg.ToggledChannel({ id: ch.id }),
                  pressed: checked,
                  size: "xs",
                  variant: "outline",
                }).children(platformMark(h, ch.platform, "size-3.5 shrink-0"), h.span(ch.handle));
              }),
            ),
            h.div
              .class("hairline-t flex items-center justify-end gap-1.5 bg-card px-6 py-2.5")
              .children(
                uiButton(h, { size: "xs", variant: "secondary" }).children(
                  tr.t("Posts.Composer.saveDraft"),
                ),
                uiButton(h, { disabled: true, size: "xs", variant: "secondary" }).children(
                  tr.t("Posts.Composer.schedule"),
                ),
                uiButton(h, { size: "xs", variant: "brand" }).children(
                  tr.t("Posts.Composer.publishNow"),
                ),
              ),
          ),
          closeLabel: tr.t("Shortcuts.close"),
          expandLabel: tr.t("Posts.Composer.expandDialog"),
          key: "wb-composer-dialog",
          onClose: () => ComposerDialogWorkbenchMsg.RequestedClose(),
          onExpand: () => ComposerDialogWorkbenchMsg.RequestedExpand(),
          open: model.open,
          title: tr.t("Posts.Composer.newTitle"),
        }),
        uiAlertDialog(h, {
          cancelLabel: tr.t("Posts.Composer.keepEditing"),
          confirmLabel: tr.t("Posts.Composer.discardUnsavedConfirm"),
          description: tr.t("Posts.Composer.discardUnsavedDescription"),
          destructive: true,
          key: "wb-composer-discard",
          onCancel: () => ComposerDialogWorkbenchMsg.CancelledDiscard(),
          onConfirm: () => ComposerDialogWorkbenchMsg.ConfirmedDiscard(),
          open: model.discardOpen,
          title: tr.t("Posts.Composer.discardUnsavedTitle"),
        }),
      );
  },
});

export const ComposerDialogWorkbenchCases = Case.make(ComposerDialogWorkbench, {
  default: { props: {} },
  dirty: { props: { state: "dirty" as const } },
  empty: { props: { state: "empty" as const } },
  french: { props: { state: "french" as const } },
  mobile: { props: { state: "mobile" as const } },
});

// ---------------------------------------------------------------------------
// 6. Data list rows and group headers (DESIGN.md, Data lists)
// ---------------------------------------------------------------------------

const ListRowsMsg = UiSchema.TaggedEnum({
  Created: {},
  Opened: {},
  ToggledGroup: {},
  ToggledRow: {},
});

const ListRowsStateSchema = Schema.Literals([
  "all",
  "rest",
  "hover",
  "cursor",
  "selected",
  "selectedCursor",
  "longTitle",
  "longDate",
  "french",
  "groupExpanded",
  "groupCollapsed",
  "groupWithCount",
  "groupWithCreate",
]);

type ListRowsState = typeof ListRowsStateSchema.Type;

/**
 * A data list's rows and group headers, one panel per state, each list
 * `720px` wide on a `--card` panel as in the workspace: three rows, the middle
 * one at rest, under the pointer (drawn `highlighted`), under the keyboard
 * cursor (the active row of a keyboard-driven list; keyboard focus on the
 * active row draws the same), selected, selected with the cursor, with a long
 * title that truncates, its date on one line in a `390px` list, and in
 * French. The dates are the Posts list's real labels (date and time). The
 * group headers: expanded, collapsed (its rows hidden), with a count only
 * (no chevron) and with a "+" button.
 */
export const ListRowsWorkbench = Html.component({
  message: ListRowsMsg,
  model: Schema.Struct({}),
  name: "ListRowsWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(ListRowsStateSchema) }),
}).make({
  init: () => ({}),
  update: {
    Created: ($) => $.model,
    Opened: ($) => $.model,
    ToggledGroup: ($) => $.model,
    ToggledRow: ($) => $.model,
  },
  view: (h) => {
    const shown = h.props.state ?? "all";
    const rows = [
      {
        date: "Dec 11, 09:41 AM",
        frenchDate: "11 déc., 09:41",
        id: "POST-1A2B",
        title: "Spring collection teaser",
        tone: "brand" as const,
      },
      {
        date: "Dec 24, 12:30 PM",
        frenchDate: "24 déc., 12:30",
        id: "POST-WMWM",
        title: "Holiday opening hours",
        tone: "warning" as const,
      },
      {
        date: "Dec 26, 08:05 AM",
        frenchDate: "26 déc., 08:05",
        id: "POST-5E6F",
        title: "Year in review thread",
        tone: "neutral" as const,
      },
    ];

    const rowList = (state: ListRowsState, title: string) => {
      const french = state === "french";
      const keyboard = state === "cursor" || state === "selectedCursor";

      return uiDataList(h, {
        ariaLabel: title,
        modality: keyboard ? "keyboard" : "pointer",
        multiselectable: true,
        children: rows.map((row, index) => {
          const middle = index === 1;

          return uiDataRow(h, {
            active: middle && keyboard,
            highlighted: middle && state === "hover",
            identifier: row.id,
            onOpen: ListRowsMsg.Opened(),
            onToggleSelect: ListRowsMsg.ToggledRow(),
            rowKey: `wb-rows-${state}-${String(index)}`,
            selectable: true,
            selected: middle && (state === "selected" || state === "selectedCursor"),
            timestamp: french ? row.frenchDate : row.date,
            title:
              middle && (state === "longTitle" || state === "longDate")
                ? "A very long post title that runs past the row's width and truncates before the labels, the avatar and the date"
                : middle && french
                  ? "Horaires d’ouverture pendant les fêtes de fin d’année pour toutes les boutiques"
                  : row.title,
            tone: row.tone,
            trailing: middle
              ? [
                  uiTagGroup(h, [
                    uiTag(h, { colour: "blue", label: french ? "Lancement" : "Product launch" }),
                  ]),
                  uiAvatar(h, {
                    alt: "Alex Mercer",
                    fallback: "AM",
                    key: `wb-rows-av-${state}`,
                    size: "xs",
                  }),
                ]
              : undefined,
          });
        }),
      });
    };

    const groupList = (state: ListRowsState, title: string) => {
      const collapsed = state === "groupCollapsed";

      return uiDataList(h, {
        ariaLabel: title,
        children: [
          uiDataGroup(h, {
            header: {
              count: 3,
              title: "Scheduled",
              tone: "brand",
              ...(state === "groupWithCount"
                ? {}
                : { collapsed, onToggle: ListRowsMsg.ToggledGroup() }),
              ...(state === "groupWithCreate"
                ? { createLabel: "New post in Scheduled", onCreate: ListRowsMsg.Created() }
                : {}),
            },
            id: `wb-group-${state}-scheduled`,
            children: collapsed
              ? []
              : rows.map((row, index) =>
                  uiDataRow(h, {
                    identifier: row.id,
                    onOpen: ListRowsMsg.Opened(),
                    rowKey: `wb-group-${state}-${String(index)}`,
                    timestamp: row.date,
                    title: row.title,
                    tone: "brand",
                  }),
                ),
          }),
          uiDataGroup(h, {
            children: [
              uiDataRow(h, {
                identifier: "POST-7G8H",
                onOpen: ListRowsMsg.Opened(),
                rowKey: `wb-group-${state}-draft`,
                timestamp: "Dec 27, 04:15 PM",
                title: "Draft for the new year",
                tone: "neutral",
              }),
            ],
            header: { count: 1, title: "Drafts", tone: "neutral" },
            id: `wb-group-${state}-drafts`,
          }),
        ],
      });
    };

    const panels: readonly (readonly [Exclude<ListRowsState, "all">, string])[] = [
      ["rest", "Rest"],
      ["hover", "Hover"],
      ["cursor", "Keyboard cursor"],
      ["selected", "Selected"],
      ["selectedCursor", "Selected with the cursor"],
      ["longTitle", "Long title"],
      ["longDate", "Long date in a narrow list"],
      ["french", "French"],
      ["groupExpanded", "Group header, expanded"],
      ["groupCollapsed", "Group header, collapsed"],
      ["groupWithCount", "Group header with a count"],
      ["groupWithCreate", "Group header with a create button"],
    ];

    return h.div
      .attr("data-slot", "workbench-list-rows")
      .class("flex min-h-dvh flex-col gap-4 bg-canvas p-6 text-foreground")
      .children(
        ...panels
          .filter(([state]) => shown === "all" || shown === state)
          .map(([state, title]) =>
            h.section
              .key(state)
              .class(
                Html.classNames(
                  "hairline flex max-w-full flex-col gap-1 rounded-card bg-card py-2",
                  state === "longDate" ? "w-97.5" : "w-180",
                ),
              )
              .children(
                h.h2.class("px-4 text-ui-xs text-ink-tertiary").children(title),
                state.startsWith("group") ? groupList(state, title) : rowList(state, title),
              ),
          ),
      );
  },
});

export const ListRowsWorkbenchCases = Case.make(ListRowsWorkbench, {
  cursor: { props: { state: "cursor" as const } },
  default: { props: {} },
  french: { props: { state: "french" as const } },
  groupCollapsed: { props: { state: "groupCollapsed" as const } },
  groupExpanded: { props: { state: "groupExpanded" as const } },
  groupWithCount: { props: { state: "groupWithCount" as const } },
  groupWithCreate: { props: { state: "groupWithCreate" as const } },
  hover: { props: { state: "hover" as const } },
  longDate: { props: { state: "longDate" as const } },
  longTitle: { props: { state: "longTitle" as const } },
  rest: { props: { state: "rest" as const } },
  selected: { props: { state: "selected" as const } },
  selectedCursor: { props: { state: "selectedCursor" as const } },
});

// ---------------------------------------------------------------------------
// 7. Post detail page (DESIGN.md, Detail pages)
// ---------------------------------------------------------------------------

const PostDetailWbMsg = UiSchema.TaggedEnum({
  ChangedComment: { value: Schema.String },
  ClosedMenu: {},
  ClosedTooltip: {},
  OpenedMenu: {},
  OpenedTooltip: {},
  Picked: { value: Schema.String },
  SentComment: {},
});

const PostDetailStateSchema = Schema.Literals([
  "scheduled",
  "draft",
  "publishedWithFailures",
  "multiPart",
  "longText",
  "french",
]);

type PostDetailState = typeof PostDetailStateSchema.Type;

/** The post page's words, from the app's catalogues, so the workbench says what the page says. */
const postDetailCopyOf = (locale: "en" | "fr") => {
  const tr = createTranslator(locale);

  return {
    cancelPost: tr.t("Posts.Composer.cancelPost"),
    channels: tr.t("PostDetail.channels"),
    channelsTitle: tr.t("PostDetail.channelsTitle"),
    comment: tr.t("Review.form.comment"),
    commentLabel: tr.t("Review.form.commentLabel"),
    comments: tr.t("Review.thread.title"),
    discard: tr.t("Posts.Composer.discard"),
    duplicate: tr.t("Posts.Duplicate.open"),
    edit: tr.t("Posts.Composer.editTitle"),
    failed: tr.t("PostDetail.failed", {
      reason: tr.t("PostDetail.result", { result: "contentRejected" }),
    }),
    linkCount: tr.t("PostDetail.reviewLinks", { count: 1 }),
    linksDescription: tr.t("Review.links.description"),
    linksTitle: tr.t("Review.links.title"),
    more: tr.t("PostDetail.moreActions"),
    notScheduled: tr.t("PostDetail.notScheduled"),
    notScheduledLabel: tr.t("PostDetail.scheduledForLabel", {
      value: tr.t("PostDetail.notScheduled"),
    }),
    part: (position: number) => tr.t("PostDetail.partText", { position }),
    properties: tr.t("PostDetail.properties"),
    publishNow: tr.t("Posts.Composer.publishNow"),
    repost: tr.t("PostDetail.repost"),
    unschedule: tr.t("Posts.Composer.unschedule"),
  };
};

/**
 * The post page, one state per case, in a `1186px` panel (the panel at a
 * `1440px` window) under its location header: a scheduled post, a draft, a
 * post published with a failure on one channel, a thread of three parts, a
 * long text, and a scheduled post in French. The page's own primitives draw
 * it (`uiDetailPage` and its sections, `uiIconMenu`, `uiCommentComposer`)
 * with synthetic data; the live page fills the same ones from its queries.
 */
export const PostDetailWorkbench = Html.component({
  message: PostDetailWbMsg,
  model: Schema.Struct({
    comment: Schema.String,
    menuOpen: Schema.Boolean,
    tooltipOpen: Schema.Boolean,
  }),
  name: "PostDetailWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(PostDetailStateSchema) }),
}).make({
  init: () => ({ comment: "", menuOpen: false, tooltipOpen: false }),
  update: {
    ChangedComment: ($, { value }) => $.evolve({ comment: value }),
    ClosedMenu: ($) => $.evolve({ menuOpen: false }),
    ClosedTooltip: ($) => $.evolve({ tooltipOpen: false }),
    OpenedMenu: ($) => $.evolve({ menuOpen: true, tooltipOpen: false }),
    OpenedTooltip: ($) => $.evolve({ tooltipOpen: true }),
    Picked: ($) => $.evolve({ menuOpen: false }),
    SentComment: ($) => $.evolve({ comment: "" }),
  },
  view: (h, model) => {
    const state: PostDetailState = h.props.state ?? "scheduled";
    const french = state === "french";
    const copy = postDetailCopyOf(french ? "fr" : "en");
    const draft = state === "draft";
    const published = state === "publishedWithFailures";
    const parts =
      state === "multiPart"
        ? [
            "We are opening a second shop on the harbour this spring.",
            "Doors open at nine on Saturday, with coffee for the first fifty visitors.",
            "Bring a friend: every visit this week enters you in the prize draw. #harbour",
          ]
        : state === "longText"
          ? [
              Array.from(
                { length: 6 },
                () =>
                  "A very long post that keeps going to check how the page wraps its text when it runs far wider than the column on a normal laptop screen and beyond.",
              ).join(" "),
            ]
          : french
            ? [
                "Les horaires d’ouverture pendant les fêtes changent : retrouvez-les sur notre site.",
              ]
            : ["Holiday opening hours are changing: find them on our site before you visit."];
    const status = draft
      ? { label: french ? "Brouillon" : "Draft", tone: "neutral" as const }
      : published
        ? { label: "Partly published", tone: "warning" as const }
        : { label: french ? "Programmé" : "Scheduled", tone: "brand" as const };
    const channels = [
      { handle: "northwind-studio", platform: "linkedin", platformName: "LinkedIn" },
      { handle: "@northwind@mastodon.social", platform: "mastodon", platformName: "Mastodon" },
    ];

    const header = h.header
      .attr("data-slot", "workspace-header")
      .class("hairline-b flex h-(--workspace-header-height) items-center gap-1.5 px-3.5")
      .children(
        h.span
          .class("text-ui font-medium text-ink-tertiary")
          .children(french ? "Publications" : "Posts"),
        h.span.attr("aria-hidden", "true").class("text-ui-xs text-ink-tertiary/60").children("›"),
        h.h1
          .class("flex min-w-0 items-center gap-1.5 text-foreground")
          .children(
            h.span.class("shrink-0 text-ui-id").children("POST-A7A7"),
            h.span.class("min-w-0 truncate text-ui font-medium").children(parts[0] ?? ""),
          ),
        uiIconMenu(h, {
          icon: icon(h, Ellipsis, "size-3.5"),
          items: [
            { label: copy.duplicate, value: "duplicate" },
            ...(draft
              ? [{ label: copy.publishNow, value: "publishNow" }]
              : published
                ? []
                : [{ label: copy.unschedule, value: "unschedule" }]),
            ...(published
              ? []
              : [
                  {
                    destructive: true,
                    label: draft ? copy.discard : copy.cancelPost,
                    separatorBefore: true,
                    value: "destructive",
                  },
                ]),
          ],
          key: `wb-post-menu-${state}`,
          label: copy.more,
          onClose: () => PostDetailWbMsg.ClosedMenu(),
          onOpen: () => PostDetailWbMsg.OpenedMenu(),
          onSelect: (value) => PostDetailWbMsg.Picked({ value }),
          onTooltipClose: () => PostDetailWbMsg.ClosedTooltip(),
          onTooltipOpen: () => PostDetailWbMsg.OpenedTooltip(),
          open: model.menuOpen,
          tooltipOpen: model.tooltipOpen,
        }),
      );

    const properties = h.div.class("contents").children(
      uiPropertySection(
        h,
        {},
        uiPropertyRow(
          h,
          h.span
            .class("inline-grid size-3.5 shrink-0 place-items-center")
            .children(uiStatusDot(h, status.tone)),
          uiPropertyValue(h, status.label),
        ),
        draft
          ? h.button
              .attrs({
                "aria-label": copy.notScheduledLabel,
                "data-slot": "property-button",
                type: "button",
              })
              .class(propertyButtonClass)
              .children(
                icon(h, CalendarIcon, "size-3.5 shrink-0"),
                uiPropertyValue(h, copy.notScheduled),
              )
          : uiPropertyRow(
              h,
              icon(h, CalendarIcon, "size-3.5 shrink-0"),
              uiPropertyValue(
                h,
                french ? "24 déc. 2026, 10:30 UTC+1" : "Dec 24, 2026, 10:30 AM GMT+1",
              ),
            ),
        !published &&
          uiPropertyRow(h, icon(h, Link2, "size-3.5 shrink-0"), uiPropertyValue(h, copy.linkCount)),
      ),
      uiPropertySection(
        h,
        { title: copy.channels },
        ...channels.map((channel) =>
          uiPropertyRow(
            h,
            platformMark(h, channel.platform, "size-3.5 shrink-0"),
            uiPropertyValue(h, channel.handle),
          ).key(`wb-prop-${channel.platform}`),
        ),
      ),
    );

    const content = h.div.class("contents").children(
      h.div
        .attr("data-slot", "post-detail-body")
        .class("border-b border-hairline pb-6")
        .children(
          h.div.class("flex flex-col gap-6").children(
            ...parts.map((text, index) =>
              h.div
                .key(`wb-part-${String(index)}`)
                .class("flex flex-col gap-2")
                .children(
                  parts.length > 1 &&
                    h.span
                      .class("text-ui-xs font-medium text-ink-muted")
                      .children(copy.part(index + 1)),
                  h.p
                    .class(
                      "text-regular leading-[25.5px] break-words whitespace-pre-wrap text-foreground",
                    )
                    .children(text),
                ),
            ),
            draft &&
              h.div.children(uiButton(h, { size: "xs", variant: "ghost" }).children(copy.edit)),
          ),
        ),
      uiDetailSection(
        h,
        { title: copy.channelsTitle },
        h.ul.class("flex flex-col").children(
          ...channels.map((channel, index) =>
            h.li
              .key(`wb-target-${channel.platform}`)
              .class("flex flex-col gap-2 py-2")
              .children(
                h.div
                  .class("flex min-h-7 min-w-0 items-center gap-2")
                  .children(
                    platformMark(h, channel.platform, "size-3.5 shrink-0"),
                    h.span
                      .class("min-w-0 truncate text-ui font-medium text-foreground")
                      .children(channel.handle),
                    h.span
                      .class("shrink-0 text-ui-xs text-ink-muted")
                      .children(channel.platformName),
                    h.span
                      .class("ms-auto shrink-0")
                      .children(
                        published
                          ? index === 0
                            ? uiBadge(h, "Published", "outline")
                            : uiBadge(h, "Failed", "destructive")
                          : uiBadge(h, french ? "En attente" : "Waiting", "secondary"),
                      ),
                  ),
                published &&
                  index === 1 &&
                  h.div
                    .class("flex flex-wrap items-center justify-between gap-2 ps-5.5")
                    .children(
                      h.p
                        .class("text-ui-xs leading-copy text-destructive-text")
                        .children(copy.failed),
                      uiButton(h, { size: "xs", variant: "outline" }).children(copy.repost),
                    ),
              ),
          ),
        ),
      ),
      !published &&
        uiDetailSection(h, { description: copy.linksDescription, title: copy.linksTitle }),
      !published &&
        uiDetailSection(
          h,
          { title: copy.comments },
          h.ul.class("flex flex-col gap-2").children(
            h.li.class("flex flex-col gap-1 py-2").children(
              h.div.class("flex items-center gap-2").children(
                uiAvatar(h, {
                  alt: "",
                  fallback: "AM",
                  key: `wb-comment-${state}`,
                  size: "xs",
                }),
                h.span.class("text-ui font-medium text-foreground").children("Alex Mercer"),
                h.span
                  .class("text-ui-xs text-ink-muted tabular-nums")
                  .children(french ? "11 déc., 09:41" : "Dec 11, 09:41 AM"),
              ),
              h.p
                .class("ps-6.5 text-ui leading-copy text-foreground")
                .children(
                  french
                    ? "Pouvons-nous ajouter l’adresse du magasin ?"
                    : "Can we add the shop's address?",
                ),
            ),
          ),
          uiCommentComposer(h, {
            label: copy.commentLabel,
            onSubmit: PostDetailWbMsg.SentComment(),
            onUpdate: (value) => PostDetailWbMsg.ChangedComment({ value }),
            sendLabel: copy.comment,
            value: model.comment,
          }),
        ),
    );

    return h.div
      .attr("data-slot", "workbench-post-detail")
      .class("flex min-h-dvh justify-center bg-canvas p-2 text-foreground")
      .children(
        h.div
          .class(
            "hairline flex w-296.5 max-w-full flex-col overflow-hidden rounded-xl bg-card shadow-panel",
          )
          .children(
            header,
            uiDetailPage(h, { content, properties, propertiesLabel: copy.properties }),
          ),
      );
  },
});

export const PostDetailWorkbenchCases = Case.make(PostDetailWorkbench, {
  default: { props: {} },
  draft: { props: { state: "draft" as const } },
  french: { props: { state: "french" as const } },
  longText: { props: { state: "longText" as const } },
  multiPart: { props: { state: "multiPart" as const } },
  publishedWithFailures: { props: { state: "publishedWithFailures" as const } },
  scheduled: { props: { state: "scheduled" as const } },
});

// ---------------------------------------------------------------------------
// 8. Home (DESIGN.md, Home)
// ---------------------------------------------------------------------------

const HomeWbMsg = UiSchema.TaggedEnum({
  Copied: { key: Schema.String },
  FocusedField: {},
  SelectedAgent: { agent: Schema.String },
  ToggledOtherConfig: {},
});

const HomeStateSchema = Schema.Literals(["newWorkspace", "setUp", "french"]);

/**
 * The workspace's Home in a `1186px` panel (the panel at a `1440px` window)
 * under its location header, drawn by the page's own `homeView` with
 * synthetic data: a new workspace (no channel yet, so the "Get started"
 * block shows, with "Platforms" beside "Connect a channel", and the quick
 * actions leave out connecting), a set-up workspace with three channels,
 * and the new workspace in French.
 */
export const HomeWorkbench = Html.component({
  message: HomeWbMsg,
  model: Schema.Struct({
    copiedKey: Schema.NullOr(Schema.String),
    selectedAgent: Schema.String,
    showOtherConfig: Schema.Boolean,
  }),
  name: "HomeWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(HomeStateSchema) }),
}).make({
  init: () => ({ copiedKey: null, selectedAgent: "claude", showOtherConfig: false }),
  update: {
    // The workbench copies nothing: it shows what a copy that went through
    // shows, the button's "Copied." and the toast.
    Copied: ($, { key }) =>
      $.evolve({ copiedKey: key }).run(
        ShowToastCommand.make({
          id: "wb-home-copy",
          title: createTranslator($.props.state === "french" ? "fr" : "en").t(
            "WorkspaceHome.copied",
          ),
          type: "success",
        }).pipe(Command.asNoop),
      ),
    FocusedField: ($) => $.model,
    SelectedAgent: ($, { agent }) => $.evolve({ copiedKey: null, selectedAgent: agent }),
    ToggledOtherConfig: ($) => $.evolve({ showOtherConfig: !$.model.showOtherConfig }),
  },
  view: (h, model) => {
    const state = h.props.state ?? "newWorkspace";
    const locale = state === "french" ? ("fr" as const) : ("en" as const);
    const tr = createTranslator(locale);
    const selectedAgent = agents.find((agent) => agent === model.selectedAgent) ?? "claude";

    return h.div
      .attr("data-slot", "workbench-home")
      .class("flex min-h-dvh justify-center bg-canvas p-2 text-foreground")
      .children(
        h.div
          .class(
            "hairline flex w-296.5 max-w-full flex-col overflow-hidden rounded-xl bg-card shadow-panel",
          )
          .children(
            h.header
              .attr("data-slot", "workspace-header")
              .class("hairline-b flex h-(--workspace-header-height) items-center px-3.5")
              .children(
                h.h1
                  .class("text-ui font-medium text-foreground")
                  .children(tr.t("WorkspaceShell.pages.home")),
              ),
            homeView(h, {
              canAskAgent: true,
              canCreate: true,
              connected: state === "setUp" ? 3 : 0,
              copiedKey: model.copiedKey,
              locale,
              onCopy: (key) => HomeWbMsg.Copied({ key }),
              onFocusField: () => HomeWbMsg.FocusedField(),
              onSelectAgent: (agent) => HomeWbMsg.SelectedAgent({ agent }),
              onToggleOtherConfig: HomeWbMsg.ToggledOtherConfig(),
              origin: "https://app.example.invalid",
              selectedAgent,
              showOtherConfig: model.showOtherConfig,
              workspaceId: "ws_00000000000000000000000000000001",
              workspaceName: state === "french" ? "Boulangerie du Port" : "Northwind Studio",
            }),
          ),
      );
  },
});

export const HomeWorkbenchCases = Case.make(HomeWorkbench, {
  default: { layer: WorkbenchServicesLayer, props: {} },
  french: { layer: WorkbenchServicesLayer, props: { state: "french" as const } },
  newWorkspace: { layer: WorkbenchServicesLayer, props: { state: "newWorkspace" as const } },
  setUp: { layer: WorkbenchServicesLayer, props: { state: "setUp" as const } },
});

// ---------------------------------------------------------------------------
// 9. Channels list rows (DESIGN.md, Data lists, entity rows)
// ---------------------------------------------------------------------------

const ChannelsWbMsg = UiSchema.TaggedEnum({
  Acted: {},
  ClosedContextMenu: {},
  ClosedMenu: {},
  ClosedTooltip: {},
  OpenedContextMenu: { key: Schema.String },
  OpenedMenu: { key: Schema.String },
  OpenedTooltip: { key: Schema.String },
});

const ChannelsStateSchema = Schema.Literals([
  "all",
  "healthy",
  "hover",
  "avatar",
  "attention",
  "off",
  "longName",
  "customLabel",
  "french",
  "groups",
]);

type ChannelsState = typeof ChannelsStateSchema.Type;

// Synthetic channels, on the platforms' sample handles.
const wbChannel = (id: string, overrides: Partial<Channel>): Channel => ({
  avatarUrl: null,
  connectedAt: Date.UTC(2026, 10, 14, 9, 30),
  displayName: null,
  handle: "@northwind@social.example",
  id,
  label: null,
  login: null,
  platform: "mastodon",
  reconnectNeeded: false,
  status: "active",
  ...overrides,
});

const wbChannels: Readonly<Record<Exclude<ChannelsState, "all" | "groups">, Channel>> = {
  attention: wbChannel("wb-ch-attention", {
    displayName: "Northwind Studio",
    handle: "@northwind.studio",
    platform: "instagram",
    reconnectNeeded: true,
    status: "reconnectNeeded",
  }),
  customLabel: wbChannel("wb-ch-label", {
    displayName: "Northwind",
    handle: "@northwind",
    label: "Spring campaign",
    platform: "x",
  }),
  french: wbChannel("wb-ch-french", {
    displayName: "Boulangerie du Port",
    handle: "@boulangerie.port",
    platform: "facebook",
    status: "pending",
  }),
  // A synthetic picture, drawn in place: a blue disc.
  avatar: wbChannel("wb-ch-avatar", {
    avatarUrl:
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Ccircle cx='12' cy='12' r='12' fill='%23415eee'/%3E%3C/svg%3E",
    displayName: "Northwind Photos",
    handle: "@northwind.photos",
    platform: "pinterest",
  }),
  healthy: wbChannel("wb-ch-healthy", { displayName: "Northwind on Mastodon" }),
  hover: wbChannel("wb-ch-hover", {
    displayName: "Northwind Studio",
    handle: "northwind-studio",
    platform: "linkedin",
  }),
  longName: wbChannel("wb-ch-long", {
    displayName:
      "Northwind Studio — the long-form newsletter of the design team, read across three continents",
    handle: "@northwind.studio.newsletter.example",
    platform: "bluesky",
  }),
  off: wbChannel("wb-ch-off", {
    displayName: "Northwind Videos",
    handle: "@northwindvideos",
    platform: "youtube",
    status: "disabled",
  }),
};

/**
 * The Channels list's rows, drawn by the page's own `channelRowView`, one
 * panel per state, each a `1186px` panel (the panel at a `1440px` window)
 * with the list's column header: a healthy channel, one under the pointer
 * (its `⋯` button shown), one to reconnect (its "Reconnect" pill), one
 * turned off ("Turn on"), a long name that truncates, a custom label (the
 * handle on the sub-line), one waiting for room in French, and the list
 * grouped by status.
 */
export const ChannelsWorkbench = Html.component({
  message: ChannelsWbMsg,
  model: Schema.Struct({
    contextKey: Schema.NullOr(Schema.String),
    menuKey: Schema.NullOr(Schema.String),
    tooltipKey: Schema.NullOr(Schema.String),
  }),
  name: "ChannelsWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(ChannelsStateSchema) }),
}).make({
  init: () => ({ contextKey: null, menuKey: null, tooltipKey: null }),
  update: {
    Acted: ($) => $.evolve({ contextKey: null, menuKey: null }),
    ClosedContextMenu: ($) => $.evolve({ contextKey: null }),
    ClosedMenu: ($) => $.evolve({ menuKey: null }),
    ClosedTooltip: ($) => $.evolve({ tooltipKey: null }),
    OpenedContextMenu: ($, { key }) => $.evolve({ contextKey: key, menuKey: null }),
    OpenedMenu: ($, { key }) => $.evolve({ contextKey: null, menuKey: key, tooltipKey: null }),
    OpenedTooltip: ($, { key }) => $.evolve({ tooltipKey: key }),
  },
  view: (h, model) => {
    const shown = h.props.state ?? "all";

    const row = (channel: Channel, locale: "en" | "fr", highlighted = false) =>
      channelRowView(h, {
        channel,
        contextMenuOpen: model.contextKey === channel.id,
        highlighted,
        locale,
        menuOpen: model.menuKey === channel.id,
        onAction: () => ChannelsWbMsg.Acted(),
        onContextMenuClose: () => ChannelsWbMsg.ClosedContextMenu(),
        onContextMenuOpen: () => ChannelsWbMsg.OpenedContextMenu({ key: channel.id }),
        onMenuClose: () => ChannelsWbMsg.ClosedMenu(),
        onMenuOpen: () => ChannelsWbMsg.OpenedMenu({ key: channel.id }),
        onTooltipClose: () => ChannelsWbMsg.ClosedTooltip(),
        onTooltipOpen: () => ChannelsWbMsg.OpenedTooltip({ key: channel.id }),
        onTurnOn: () => ChannelsWbMsg.Acted(),
        tooltipOpen: model.tooltipKey === channel.id,
        workspaceId: "ws_00000000000000000000000000000001",
      });

    // The page's own list view: the column header, then the rows flat or
    // grouped by status. The grouped case shows four channels again under
    // keys of their own.
    const list = (state: Exclude<ChannelsState, "all">, title: string) => {
      const locale = state === "french" ? ("fr" as const) : ("en" as const);
      const grouped = state === "groups";

      return channelListView(h, {
        ariaLabel: title,
        channels:
          state === "groups"
            ? [
                wbChannels.attention,
                wbChannels.healthy,
                wbChannels.customLabel,
                wbChannels.off,
              ].map((channel) => ({ ...channel, id: `${channel.id}-grouped` }))
            : [wbChannels[state]],
        groupBy: grouped ? "status" : "none",
        locale,
        row: (channel) => row(channel, locale, state === "hover"),
      });
    };

    const panels: readonly (readonly [Exclude<ChannelsState, "all">, string])[] = [
      ["healthy", "Healthy"],
      ["hover", "Under the pointer"],
      ["avatar", "With the account's picture"],
      ["attention", "Needs reconnecting"],
      ["off", "Turned off"],
      ["longName", "Long name"],
      ["customLabel", "Custom label"],
      ["french", "Waiting for room, in French"],
      ["groups", "Grouped by status"],
    ];

    return h.div
      .attr("data-slot", "workbench-channels")
      .class("flex min-h-dvh flex-col gap-4 bg-canvas p-6 text-foreground")
      .children(
        ...panels
          .filter(([state]) => shown === "all" || shown === state)
          .map(([state, title]) =>
            h.section
              .key(state)
              .class("hairline flex w-296.5 max-w-full flex-col gap-1 rounded-card bg-card py-2")
              .children(
                h.h2.class("px-4 text-ui-xs text-ink-tertiary").children(title),
                list(state, title),
              ),
          ),
      );
  },
});

export const ChannelsWorkbenchCases = Case.make(ChannelsWorkbench, {
  attention: { props: { state: "attention" as const } },
  avatar: { props: { state: "avatar" as const } },
  customLabel: { props: { state: "customLabel" as const } },
  default: { props: {} },
  french: { props: { state: "french" as const } },
  groups: { props: { state: "groups" as const } },
  healthy: { props: { state: "healthy" as const } },
  hover: { props: { state: "hover" as const } },
  longName: { props: { state: "longName" as const } },
  off: { props: { state: "off" as const } },
});

// ---------------------------------------------------------------------------
// Inbox: list rows, comment rows and the reply box (DESIGN.md, Inbox)
// ---------------------------------------------------------------------------

const InboxWbMsg = UiSchema.TaggedEnum({
  ChangedReply: { value: Schema.String },
  Pressed: {},
});

const InboxStateSchema = Schema.Literals([
  "rows",
  "rowsFrench",
  "rowsKeyboard",
  "comments",
  "composerEmpty",
  "composerOverLimit",
  "composerMastodon",
]);

type InboxWbState = typeof InboxStateSchema.Type;

const wbInboxAt = DateTime.makeUnsafe("2026-12-11T07:07:00Z");

/**
 * The inbox's parts, drawn by the page's own row and detail views with
 * synthetic data: its list rows in a `400px` pane (unread, read, the
 * current thread, under the pointer, a long title, a waiting review and an
 * unread conversation; again in French, and in the keyboard's modality,
 * where no row rings until one has focus), comment rows (waiting, answered,
 * the one being answered, with a reply that is still to check), and the
 * reply box empty, over the 500-character limit, and with the Mastodon
 * mention note.
 */
export const InboxWorkbench = Html.component({
  message: InboxWbMsg,
  model: Schema.Struct({ reply: Schema.String }),
  name: "InboxWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(InboxStateSchema) }),
}).make({
  init: ($) => ({
    reply:
      $.props.state === "composerOverLimit"
        ? "a".repeat(510)
        : $.props.state === "composerMastodon"
          ? "Yes, every Sunday from 9."
          : "",
  }),
  update: {
    ChangedReply: ($, { value }) => $.evolve({ reply: value }),
    Pressed: ($) => $.model,
  },
  view: (h, model) => {
    const shown = h.props.state ?? "rows";

    const rows = (locale: "en" | "fr", keyboard = false) => {
      const ws = "ws_00000000000000000000000000000001";

      return uiDataList(h, {
        ariaLabel: createTranslator(locale).t("InboxList.comments"),
        // As after a shortcut: the shell's keyboard modality, which draws no
        // ring on link rows (only the focused one shows it).
        ...(keyboard ? { modality: "keyboard" as const } : {}),
        semantics: "list",
        children: [
          inboxThreadRow(h, {
            channelLabel: "@northwind@mastodon.social on Mastodon",
            comments: 2,
            current: true,
            href: `/${ws}/inbox/t-current`,
            lastCommentAt: wbInboxAt,
            locale,
            platform: "mastodon",
            rowKey: `${locale}-current`,
            unanswered: 2,
          }),
          inboxThreadRow(h, {
            channelLabel: "northwind.bsky.social on Bluesky",
            comments: 3,
            current: false,
            highlighted: true,
            href: `/${ws}/inbox/t-hover`,
            lastCommentAt: wbInboxAt,
            locale,
            platform: "bluesky",
            rowKey: `${locale}-hover`,
            unanswered: 1,
          }),
          inboxThreadRow(h, {
            channelLabel: "Northwind Studio — the long-form newsletter of the design team",
            comments: 12,
            current: false,
            href: `/${ws}/inbox/t-long`,
            lastCommentAt: wbInboxAt,
            locale,
            platform: "linkedin",
            rowKey: `${locale}-long`,
            unanswered: 12,
          }),
          inboxThreadRow(h, {
            channelLabel: "@northwind@mastodon.social on Mastodon",
            comments: 4,
            current: false,
            href: `/${ws}/inbox/t-read`,
            lastCommentAt: wbInboxAt,
            locale,
            platform: "mastodon",
            rowKey: `${locale}-read`,
            unanswered: 0,
          }),
          inboxReviewRow(h, {
            current: false,
            href: `/${ws}/inbox/reviews/r-1`,
            locale,
            platform: "googleBusiness",
            reviewer: "Sam Rivera",
            rowKey: `${locale}-review`,
            stars: 4,
            text: "Great bread, the queue was long on Sunday.",
            updatedAt: wbInboxAt,
            waiting: true,
          }),
          inboxConversationRow(h, {
            channelLabel: "northwind.bsky.social on Bluesky",
            current: false,
            href: `/${ws}/inbox/messages/c-1`,
            lastMessageAt: wbInboxAt,
            locale,
            people: "Ada Lovelace",
            platform: "bluesky",
            rowKey: `${locale}-conversation`,
            unread: true,
          }),
        ].map((row, index) =>
          h.div
            .key(`${locale}-item-${String(index)}`)
            .attr("role", "listitem")
            .children(row),
        ),
      });
    };

    const tr = createTranslator("en");

    const comments = () => {
      const comment = (options: {
        readonly key: string;
        readonly author: string;
        readonly text: string;
        readonly state: "answered" | "new";
        readonly targeted?: boolean;
        readonly unconfirmed?: boolean;
      }) =>
        uiCommentRow(h, {
          actions: [
            uiButton(h, {
              onPress: InboxWbMsg.Pressed(),
              pressed: options.targeted === true,
              size: "2xs",
              variant: "ghost",
            }).children(icon(h, MessageSquare, "size-3"), tr.t("Inbox.action.reply")),
            uiButton(h, {
              onPress: InboxWbMsg.Pressed(),
              size: "2xs",
              variant: "ghost",
            }).children(
              options.state === "new"
                ? tr.t("Inbox.action.markAnswered")
                : tr.t("Inbox.action.markWaiting"),
            ),
          ],
          actionsLabel: tr.t("Inbox.comment.actions", { author: options.author }),
          author: options.author,
          avatar: authorAvatar(h, options.key, options.author),
          ...(options.unconfirmed === true
            ? {
                body: sentRow(h, {
                  after: uiAlert(h, {
                    description: tr.t("Inbox.reply.unconfirmed", {
                      reason: tr.t("Inbox.reply.reason", { reason: "noResponse" }),
                    }),
                  }),
                  from: tr.t("Inbox.reply.from", { at: formatTimestamp(wbInboxAt, "en") }),
                  key: `${options.key}-reply`,
                  status: tr.t("Inbox.reply.status", { status: "unconfirmed" }),
                  text: "We open at 9 on Sundays.",
                  tone: "secondary",
                }),
              }
            : {}),
          meta: uiBadge(
            h,
            tr.t("Inbox.comment.state", { state: options.state }),
            options.state === "new" ? "default" : "secondary",
          ),
          rowKey: options.key,
          ...(options.targeted === true ? { targeted: true } : {}),
          text: options.text,
          time: {
            dateTime: DateTime.formatIso(wbInboxAt),
            label: formatTimestamp(wbInboxAt, "en"),
          },
        });

      return h.div.class("flex flex-col gap-1").children(
        comment({
          author: "@reader@fake.invalid",
          key: "c-waiting",
          state: "new",
          text: "Do you deliver on Sundays?",
        }),
        comment({
          author: "Grace Hopper",
          key: "c-answered",
          state: "answered",
          text: "Thanks, it arrived this morning.",
          unconfirmed: true,
        }),
        comment({
          author: "Ada Lovelace",
          key: "c-replying",
          state: "new",
          targeted: true,
          text: "A very long question to check how the row wraps its text when the comment is far wider than the column on a normal laptop screen and beyond.",
        }),
      );
    };

    const composer = () => {
      const mastodon = shown === "composerMastodon" || shown === "composerOverLimit";
      const fit = replyFit(
        mastodon ? "mastodon" : "bluesky",
        mastodon ? "reader@fake.invalid" : null,
        model.reply,
      );

      return replyComposer(h, {
        blocked: fit.empty || fit.remaining < 0,
        busy: false,
        fit,
        id: `wb-inbox-reply-${shown}`,
        label: tr.t("Inbox.box.label", { author: "@reader@fake.invalid" }),
        notes: [
          fit.mention === null ? null : tr.t("Inbox.box.mention", { mention: fit.mention }),
          tr.t("Inbox.box.public"),
        ],
        onSubmit: InboxWbMsg.Pressed(),
        onUpdate: (value) => InboxWbMsg.ChangedReply({ value }),
        sendLabel: tr.t("Inbox.box.send"),
        tr,
        value: model.reply,
      });
    };

    const panel = (state: InboxWbState) =>
      state === "rows"
        ? rows("en")
        : state === "rowsFrench"
          ? rows("fr")
          : state === "rowsKeyboard"
            ? rows("en", true)
            : state === "comments"
              ? comments()
              : composer();

    return h.div
      .attr("data-slot", "workbench-inbox")
      .class("flex min-h-dvh flex-col gap-4 bg-canvas p-6 text-foreground")
      .children(
        h.section
          .key(shown)
          .class(
            shown === "rows" || shown === "rowsFrench" || shown === "rowsKeyboard"
              ? "hairline flex w-100 max-w-full flex-col rounded-card bg-card"
              : "hairline flex w-155 max-w-full flex-col gap-2 rounded-card bg-card p-6",
          )
          .children(panel(shown)),
      );
  },
});

export const InboxWorkbenchCases = Case.make(InboxWorkbench, {
  comments: { props: { state: "comments" as const } },
  composerEmpty: { props: { state: "composerEmpty" as const } },
  composerMastodon: { props: { state: "composerMastodon" as const } },
  composerOverLimit: { props: { state: "composerOverLimit" as const } },
  default: { props: {} },
  rowsFrench: { props: { state: "rowsFrench" as const } },
  rowsKeyboard: { props: { state: "rowsKeyboard" as const } },
});

// ---------------------------------------------------------------------------
// 9. Analytics widgets (DESIGN.md, Analytics widgets)
// ---------------------------------------------------------------------------

const AnalyticsWbMsg = UiSchema.TaggedEnum({
  ChangedMode: { mode: Schema.Literals(["chart", "table"]) },
  ChangedPeriod: { value: Schema.String },
  ClosedMenu: { id: Schema.String },
  ClosedSelect: { key: Schema.String },
  ClosedTooltip: { id: Schema.String },
  OpenedMenu: { id: Schema.String },
  OpenedSelect: { key: Schema.String },
  OpenedTooltip: { id: Schema.String },
});

const AnalyticsWbStateSchema = Schema.Literals([
  "metric",
  "chart",
  "table",
  "empty",
  "narrow",
  "french",
  "frenchTwoColumns",
]);

const wbTotals = {
  clicks: 18,
  engagement: 140,
  impressions: 2400,
  likes: 75,
  posts: 3,
  quotes: 4,
  reach: 1900,
  replies: 9,
  reposts: 12,
  saves: 11,
};

/** Synthetic figures: five days of a workspace's organic engagement. */
const wbFigures: Figures = {
  days: [
    ["2026-12-07", 12, 3, 2, 1],
    ["2026-12-08", 20, 4, 1, 0],
    ["2026-12-09", 8, 1, 3, 1],
    ["2026-12-10", 25, 2, 2, 1],
    ["2026-12-11", 10, 2, 1, 1],
  ].map(([date, likes, reposts, replies, quotes]) => {
    const [l, rp, rl, q] = [Number(likes), Number(reposts), Number(replies), Number(quotes)];

    return {
      date: String(date),
      engagement: l + rp + rl + q,
      followers: 1200,
      likes: l,
      quotes: q,
      reach: null,
      replies: rl,
      reposts: rp,
      views: null,
    };
  }),
  followers: { current: 1200, gained: 35 },
  platforms: [],
  previousFollowers: { current: 1165, gained: 20 },
  previousKept: true,
  previousTotals: { ...wbTotals, engagement: 112, likes: 60 },
  totals: wbTotals,
};

/**
 * Analytics widgets drawn by the page's own `analyticsWidgetCard`, with
 * synthetic figures: a metric with its breakdown, Engagement over time as a
 * chart and as its table, an empty widget (text only), a metric and posts by
 * platform in `264px` cards (one board column at a `1440px` window: the `⋯`
 * beside the title, the selects on their own line; a long platform name
 * truncates, its count never), the metric and chart in French, and the
 * French metric in a `388px` card (a two-column board at a `1100px` window,
 * under `480px`, so its title keeps the line to itself).
 */
export const AnalyticsWidgetWorkbench = Html.component({
  message: AnalyticsWbMsg,
  model: Schema.Struct({
    openMenu: Schema.NullOr(Schema.String),
    mode: Schema.Literals(["chart", "table"]),
    openSelect: Schema.NullOr(Schema.String),
    period: Schema.String,
    tooltip: Schema.NullOr(Schema.String),
  }),
  name: "AnalyticsWidgetWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(AnalyticsWbStateSchema) }),
}).make({
  init: ($) => ({
    openMenu: null,
    mode: $.props.state === "table" ? ("table" as const) : ("chart" as const),
    openSelect: null,
    period: "30",
    tooltip: null,
  }),
  update: {
    ChangedMode: ($, { mode }) => $.evolve({ mode }),
    ChangedPeriod: ($, { value }) => $.evolve({ openSelect: null, period: value }),
    ClosedMenu: ($, { id }) => ($.model.openMenu === id ? $.evolve({ openMenu: null }) : $.model),
    ClosedSelect: ($, { key }) =>
      $.model.openSelect === key ? $.evolve({ openSelect: null }) : $.model,
    ClosedTooltip: ($, { id }) => ($.model.tooltip === id ? $.evolve({ tooltip: null }) : $.model),
    OpenedMenu: ($, { id }) => $.evolve({ openMenu: id, openSelect: null, tooltip: null }),
    OpenedSelect: ($, { key }) => $.evolve({ openMenu: null, openSelect: key }),
    OpenedTooltip: ($, { id }) => $.evolve({ tooltip: id }),
  },
  view: (h, model) => {
    const state = h.props.state ?? "metric";
    const locale =
      state === "french" || state === "frenchTwoColumns" ? ("fr" as const) : ("en" as const);
    const tr = createTranslator(locale);
    const periods = ["7", "30", "90"];
    const from =
      model.period === "7" ? "2026-12-05" : model.period === "90" ? "2026-09-13" : "2026-11-12";
    const card = (
      id: string,
      kind: "activity" | "engagement" | "posts" | "topPosts",
      body: View.Input<typeof AnalyticsWbMsg.Type>,
      className?: string,
    ) =>
      analyticsWidgetCard(
        h,
        {
          channel:
            kind === "topPosts"
              ? null
              : {
                  items: [
                    { label: tr.t("Analytics.totals.all"), value: "" },
                    { label: "Northwind Studio", value: "sa_1" },
                  ],
                  onChange: () => AnalyticsWbMsg.ClosedSelect({ key: `${id}:channel` }),
                  onClose: () => AnalyticsWbMsg.ClosedSelect({ key: `${id}:channel` }),
                  onOpen: () => AnalyticsWbMsg.OpenedSelect({ key: `${id}:channel` }),
                  open: model.openSelect === `${id}:channel`,
                  value: "",
                },
          ...(className !== undefined ? { className } : {}),
          from,
          id,
          menu: {
            items: [
              { label: tr.t("Analytics.widgets.duplicate"), value: "duplicate" },
              { label: tr.t("Analytics.widgets.rename"), value: "rename" },
              {
                destructive: true,
                label: tr.t("Analytics.widgets.remove"),
                separatorBefore: true,
                value: "remove",
              },
            ],
            onClose: () => AnalyticsWbMsg.ClosedMenu({ id }),
            onOpen: () => AnalyticsWbMsg.OpenedMenu({ id }),
            onSelect: () => AnalyticsWbMsg.ClosedMenu({ id }),
            onTooltipClose: () => AnalyticsWbMsg.ClosedTooltip({ id }),
            onTooltipOpen: () => AnalyticsWbMsg.OpenedTooltip({ id }),
            open: model.openMenu === id,
            tooltipOpen: model.tooltip === id,
          },
          period: {
            items: periods.map((period) => ({
              label: tr.t("Analytics.widgets.period", { period }),
              value: period,
            })),
            onChange: (value) => AnalyticsWbMsg.ChangedPeriod({ value }),
            onClose: () => AnalyticsWbMsg.ClosedSelect({ key: `${id}:period` }),
            onOpen: () => AnalyticsWbMsg.OpenedSelect({ key: `${id}:period` }),
            open: model.openSelect === `${id}:period`,
            value: model.period,
          },
          title: tr.t("Analytics.widgets.name", { kind }),
          to: "2026-12-11",
          tr,
        },
        body,
      );
    const engagement = h.div.class("flex min-w-0 flex-col gap-3").children(
      widgetMetric(h, tr, {
        caption: tr.t("Analytics.widgets.overDays", { days: 30 }),
        current: wbFigures.totals.engagement,
        label: tr.t("Analytics.metric", { metric: "engagement" }),
        previous: wbFigures.previousTotals.engagement,
        previousKept: true,
      }),
      widgetBreakdown(
        h,
        (["likes", "reposts", "replies", "quotes"] as const).map((key) => ({
          key,
          label: tr.t("Analytics.metric", { metric: key }),
          value: tr.number(wbTotals[key]),
        })),
      ),
    );
    // Posts by platform: a long platform name truncates, its count never.
    const posts = h.div.class("flex min-w-0 flex-col gap-3").children(
      widgetMetric(h, tr, {
        caption: tr.t("Analytics.widgets.overDays", { days: 30 }),
        current: 1234,
        label: tr.t("Analytics.metric", { metric: "posts" }),
      }),
      widgetBreakdown(
        h,
        (["googleBusiness", "bluesky"] as const).map((platform) => ({
          key: platform,
          label: tr.t("ChannelsPage.platform", { platform }),
          value: tr.number(platform === "bluesky" ? 12 : 1222),
        })),
      ),
    );
    const activity = activityView(h, {
      figures: wbFigures,
      from,
      mode: model.mode,
      onMode: (mode) => AnalyticsWbMsg.ChangedMode({ mode }),
      to: "2026-12-11",
      tr,
    });

    return h.div
      .attr("data-slot", "workbench-analytics")
      .class("flex min-h-dvh justify-center bg-card p-6 text-foreground")
      .children(
        h.div
          .class("flex w-full max-w-276 flex-col items-start gap-4")
          .children(
            state === "metric" && card("engagement", "engagement", engagement, "w-136"),
            (state === "chart" || state === "table") &&
              card("activity", "activity", activity, "w-full"),
            state === "empty" &&
              card("top-posts", "topPosts", widgetEmpty(h, tr.t("Analytics.top.empty")), "w-136"),
            state === "narrow" && card("engagement", "engagement", engagement, "w-66"),
            state === "narrow" && card("posts", "posts", posts, "w-66"),
            state === "french" && card("engagement", "engagement", engagement, "w-136"),
            state === "french" && card("activity", "activity", activity, "w-full"),
            state === "frenchTwoColumns" && card("engagement", "engagement", engagement, "w-97"),
          ),
      );
  },
});

export const AnalyticsWidgetWorkbenchCases = Case.make(AnalyticsWidgetWorkbench, {
  chart: { props: { state: "chart" as const } },
  default: { props: {} },
  empty: { props: { state: "empty" as const } },
  french: { props: { state: "french" as const } },
  frenchTwoColumns: { props: { state: "frenchTwoColumns" as const } },
  metric: { props: { state: "metric" as const } },
  narrow: { props: { state: "narrow" as const } },
  table: { props: { state: "table" as const } },
});

// ---------------------------------------------------------------------------
// 10. Connect a channel (DESIGN.md, Catalogue pages)
// ---------------------------------------------------------------------------

const ConnectWbMsg = UiSchema.TaggedEnum({
  ChangedQuery: { value: Schema.String },
  ClearedQuery: {},
  ChangedServer: { value: Schema.String },
  Connected: {},
});

const ConnectStateSchema = Schema.Literals([
  "catalog",
  "search",
  "noMatch",
  "french",
  "oauth",
  "form",
  "secret",
  "notConfigured",
  "unknown",
]);

type ConnectState = typeof ConnectStateSchema.Type;

const connectInitialQuery: Partial<Record<ConnectState, string>> = {
  noMatch: "zzz-nothing",
  search: "o",
};

/**
 * Connect a channel in a `1186px` panel (the panel at a `1440px` window)
 * under its location header, drawn by the page's own `catalogView` and
 * `platformPageView` with synthetic data: the catalogue (all platforms, a
 * search, a search that matches nothing, in French), then a platform's page
 * whose Connect button sits in the meta row (Bluesky), one with a server's
 * field in a form (Mastodon), one that takes a secret (DEV), one this server
 * doesn't connect (Pinterest), and an unknown platform.
 */
export const ConnectWorkbench = Html.component({
  message: ConnectWbMsg,
  model: Schema.Struct({ query: Schema.String, server: Schema.String }),
  name: "ConnectWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(ConnectStateSchema) }),
}).make({
  init: ($) => ({ query: connectInitialQuery[$.props.state ?? "catalog"] ?? "", server: "" }),
  update: {
    ChangedQuery: ($, { value }) => $.evolve({ query: value }),
    ChangedServer: ($, { value }) => $.evolve({ server: value }),
    ClearedQuery: ($) =>
      $.evolve({ query: "" }).run(
        HtmlCommand.focus(CatalogSearchInput, (found) => found).pipe(Command.asNoop),
      ),
    Connected: ($) => $.model,
  },
  view: (h, model) => {
    const state = h.props.state ?? "catalog";
    const locale = state === "french" ? ("fr" as const) : ("en" as const);
    const tr = createTranslator(locale);
    const workspaceId = "ws_00000000000000000000000000000001";
    const isCatalog =
      state === "catalog" || state === "search" || state === "noMatch" || state === "french";

    const platformOf = {
      form: "mastodon",
      notConfigured: "pinterest",
      oauth: "bluesky",
      secret: "devto",
    } as const;

    const page = isCatalog
      ? catalogView(h, {
          locale,
          onClear: ConnectWbMsg.ClearedQuery(),
          onQuery: (value) => ConnectWbMsg.ChangedQuery({ value }),
          query: model.query,
          workspaceId,
        })
      : platformPageView(h, {
          connectable:
            state === "unknown" || state === "notConfigured"
              ? null
              : {
                  logins: [],
                  platform: platformOf[state],
                  server: state === "form",
                  signIn: state === "secret" ? "secret" : "page",
                },
          connectablesLoaded: true,
          connectingLogin: null,
          error: null,
          locale,
          onConnect: () => ConnectWbMsg.Connected(),
          onServer: (value) => ConnectWbMsg.ChangedServer({ value }),
          platform: state === "unknown" ? null : platformOf[state],
          secretForm:
            state === "secret"
              ? NewChannelSecretForm(h, {
                  key: "wb-connect-secret",
                  props: {
                    locale,
                    needsServer: false,
                    platform: "devto",
                    platformDisplayName: "DEV",
                    rawPlatform: "devto",
                    reconnectAccountId: null,
                    workspaceId,
                  },
                })
              : null,
          server: model.server,
        });

    return h.div
      .attr("data-slot", "workbench-connect")
      .class("flex min-h-dvh justify-center bg-canvas p-2 text-foreground")
      .children(
        h.div
          .class(
            "hairline flex w-296.5 max-w-full flex-col overflow-hidden rounded-xl bg-card shadow-panel",
          )
          .children(
            h.header
              .attr("data-slot", "workspace-header")
              .class("hairline-b flex h-(--workspace-header-height) items-center px-3.5")
              .children(
                h.h1
                  .class("text-ui font-medium text-foreground")
                  .children(
                    isCatalog
                      ? tr.t("ChannelsPage.catalogue.title")
                      : state === "unknown"
                        ? tr.t("WorkspaceShell.pages.channelPlatform")
                        : tr.t("ChannelsPage.platform", { platform: platformOf[state] }),
                  ),
              ),
            page,
          ),
      );
  },
});

// The secret form goes to the Channels list once it connects: a memory
// router stands in for the app's.
const ConnectWorkbenchLayer = Router.memory({
  routes: AppRoute,
  url: "/ws_00000000000000000000000000000001/channels/new",
});

export const ConnectWorkbenchCases = Case.make(ConnectWorkbench, {
  catalog: { layer: ConnectWorkbenchLayer, props: { state: "catalog" as const } },
  default: { layer: ConnectWorkbenchLayer, props: {} },
  form: { layer: ConnectWorkbenchLayer, props: { state: "form" as const } },
  french: { layer: ConnectWorkbenchLayer, props: { state: "french" as const } },
  noMatch: { layer: ConnectWorkbenchLayer, props: { state: "noMatch" as const } },
  notConfigured: { layer: ConnectWorkbenchLayer, props: { state: "notConfigured" as const } },
  oauth: { layer: ConnectWorkbenchLayer, props: { state: "oauth" as const } },
  search: { layer: ConnectWorkbenchLayer, props: { state: "search" as const } },
  secret: { layer: ConnectWorkbenchLayer, props: { state: "secret" as const } },
  unknown: { layer: ConnectWorkbenchLayer, props: { state: "unknown" as const } },
});

// ---------------------------------------------------------------------------
// 11. Studio editor (DESIGN.md, Studio editor)
// ---------------------------------------------------------------------------

const StudioWbMsg = UiSchema.TaggedEnum({
  Acted: {},
  ChangedAspect: { aspect: Schema.Literals(["16:9", "9:16", "1:1"]) },
  ChangedKind: { kind: Schema.Literals(["aiImage", "aiVoice", "aiFilm"]) },
  ChangedPrompt: { value: Schema.String },
  ChangedText: { value: Schema.String },
  SetFormatOpen: { open: Schema.Boolean },
  SetGenerateOpen: { open: Schema.Boolean },
  SetLibraryOpen: { open: Schema.Boolean },
  SetPictureOpen: { clipId: Schema.NullOr(Schema.String) },
  SetTextOpen: { open: Schema.Boolean },
  ToggledFile: { mediaId: Schema.String },
});

const StudioStateSchema = Schema.Literals([
  "empty",
  "tracks",
  "generating",
  "exportFailed",
  "french",
  "libraryEmpty",
  "libraryFiles",
  "libraryLoading",
]);

type StudioState = typeof StudioStateSchema.Type;

// Synthetic files and clips, by their kind and a made-up id.
const wbStudioFiles: readonly StudioLibraryFile[] = [
  { durationMs: null, id: "med_wb_harbour", kind: "image", label: "Image · med_wb_harbour" },
  { durationMs: 6000, id: "med_wb_boats", kind: "video", label: "Video · med_wb_boats (6s)" },
  {
    durationMs: 12_000,
    id: "med_wb_gulls",
    kind: "audio",
    label: "Audio file · med_wb_gulls (12s)",
  },
  { durationMs: null, id: "med_wb_menu", kind: "document", label: "PDF document · med_wb_menu" },
  { durationMs: null, id: "med_wb_beach", kind: "image", label: "Image · med_wb_beach" },
];

const wbStudioClip = (
  overrides: Partial<StudioEditorClip> & { readonly id: string },
): StudioEditorClip => ({
  captionSource: null,
  kind: "media",
  label: "",
  lengthSeconds: 4,
  mediaId: null,
  mediaKind: null,
  prompt: null,
  ...overrides,
});

const wbStudioClips: readonly StudioEditorClip[] = [
  wbStudioClip({
    id: "clip_1",
    label: "Image · med_wb_harbour",
    mediaId: "med_wb_harbour",
    mediaKind: "image",
  }),
  wbStudioClip({ id: "clip_2", kind: "title", label: "Spring menu at the harbour" }),
  wbStudioClip({ id: "clip_3", kind: "rectangle", label: "Rectangle" }),
  wbStudioClip({
    id: "clip_4",
    label: "Video · med_wb_boats (6s)",
    lengthSeconds: 6,
    mediaId: "med_wb_boats",
    mediaKind: "video",
  }),
  wbStudioClip({
    captionSource: "alias://clip_4",
    id: "clip_5",
    kind: "caption",
    label: "Captions",
    lengthSeconds: 6,
  }),
];

/**
 * The Studio editor in a `1186px` panel (the panel at a `1440px` window)
 * under its location header, drawn by the page's own `studioEditorView`
 * with synthetic files and clips: an empty editor, one with clips, one
 * generating (the Generate popover open, an AI clip waiting for its picture,
 * an export starting), a failed export, French, and the library empty, with
 * files picked, and loading. A file's picture is a brand-tinted block.
 */
export const StudioEditorWorkbench = Html.component({
  message: StudioWbMsg,
  model: Schema.Struct({
    aiKind: Schema.Literals(["aiImage", "aiVoice", "aiFilm"]),
    aiPrompt: Schema.String,
    aspect: Schema.Literals(["16:9", "9:16", "1:1"]),
    formatOpen: Schema.Boolean,
    generateOpen: Schema.Boolean,
    libraryOpen: Schema.Boolean,
    pictureOpenClipId: Schema.NullOr(Schema.String),
    selected: Schema.Array(Schema.String),
    textOpen: Schema.Boolean,
    titleText: Schema.String,
  }),
  name: "StudioEditorWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(StudioStateSchema) }),
}).make({
  init: ($) => {
    const state = $.props.state ?? "empty";

    return {
      aiKind: "aiImage" as const,
      aiPrompt: state === "generating" ? "A calm sea at sunrise, soft light" : "",
      aspect: "16:9" as const,
      formatOpen: false,
      generateOpen: state === "generating",
      libraryOpen: false,
      pictureOpenClipId: null,
      selected: state === "libraryFiles" ? ["med_wb_harbour", "med_wb_boats"] : [],
      textOpen: false,
      titleText: "",
    };
  },
  update: {
    Acted: ($) => $.model,
    ChangedAspect: ($, { aspect }) => $.evolve({ aspect, formatOpen: false }),
    ChangedKind: ($, { kind }) => $.evolve({ aiKind: kind }),
    ChangedPrompt: ($, { value }) => $.evolve({ aiPrompt: value }),
    ChangedText: ($, { value }) => $.evolve({ titleText: value }),
    SetFormatOpen: ($, { open }) => $.evolve({ formatOpen: open }),
    SetGenerateOpen: ($, { open }) => $.evolve({ generateOpen: open, textOpen: false }),
    SetLibraryOpen: ($, { open }) => $.evolve({ libraryOpen: open }),
    SetPictureOpen: ($, { clipId }) => $.evolve({ pictureOpenClipId: clipId }),
    SetTextOpen: ($, { open }) => $.evolve({ generateOpen: false, textOpen: open }),
    ToggledFile: ($, { mediaId }) =>
      $.evolve({
        selected: $.model.selected.includes(mediaId)
          ? $.model.selected.filter((id) => id !== mediaId)
          : [...$.model.selected, mediaId],
      }),
  },
  view: (h, model) => {
    const state: StudioState = h.props.state ?? "empty";
    const locale = state === "french" ? ("fr" as const) : ("en" as const);
    const tr = createTranslator(locale);
    const withClips = state === "tracks" || state === "generating" || state === "exportFailed";
    const clips: readonly StudioEditorClip[] =
      state === "generating"
        ? [
            ...wbStudioClips,
            wbStudioClip({
              id: "clip_6",
              kind: "aiImage",
              label: "A lighthouse at dusk",
              mediaKind: "image",
              prompt: "A lighthouse at dusk",
            }),
          ]
        : withClips
          ? wbStudioClips
          : [];
    const acted = StudioWbMsg.Acted();

    return h.div
      .attr("data-slot", "workbench-studio-editor")
      .class("flex min-h-dvh justify-center bg-canvas p-2 text-foreground")
      .children(
        h.div
          .class(
            "hairline flex h-200 w-296.5 max-w-full flex-col overflow-hidden rounded-xl bg-card shadow-panel",
          )
          .children(
            h.header
              .attr("data-slot", "workspace-header")
              .class("hairline-b flex h-(--workspace-header-height) shrink-0 items-center px-3.5")
              .children(
                h.h1
                  .class("text-ui font-medium text-foreground")
                  .children(tr.t("WorkspaceShell.pages.editor")),
              ),
            studioEditorView(h, {
              aiKind: model.aiKind,
              aiPrompt: model.aiPrompt,
              alerts: [
                state === "exportFailed" &&
                  commandFailureAlert(
                    h,
                    { _tag: "Unknown", commandId: "cmd_wb_export" },
                    { locale, onRetry: () => acted, tr },
                  ),
                state === "generating" &&
                  uiAlert(h, { description: tr.t("Studio.generateFirst"), variant: "warning" }),
              ].filter((alert) => alert !== false),
              aspect: model.aspect,
              canRender: withClips && state !== "generating",
              clips,
              formatOpen: model.formatOpen,
              generateOpen: model.generateOpen,
              library:
                state === "libraryLoading"
                  ? { _tag: "Loading" }
                  : {
                      _tag: "Ready",
                      files: state === "libraryEmpty" ? [] : wbStudioFiles,
                      loadingMore: false,
                      more: state === "libraryFiles",
                    },
              libraryAlert: null,
              libraryOpen: model.libraryOpen,
              locale,
              media: (_slot, _mediaId, kind) =>
                kind === "audio"
                  ? icon(h, Music, "size-4")
                  : h.div.attr("aria-hidden", "true").class("size-full bg-brand-tint"),
              on: {
                addAiClip: () => acted,
                addCaptions: acted,
                addFigure: () => acted,
                addMedia: () => acted,
                addSelected: () => acted,
                addTitle: () => StudioWbMsg.SetTextOpen({ open: false }),
                assignedPicture: () => StudioWbMsg.SetPictureOpen({ clipId: null }),
                changedAiKind: (kind) => StudioWbMsg.ChangedKind({ kind }),
                changedAiPrompt: (value) => StudioWbMsg.ChangedPrompt({ value }),
                changedAspect: (aspect) => StudioWbMsg.ChangedAspect({ aspect }),
                changedTitleText: (value) => StudioWbMsg.ChangedText({ value }),
                clearDraft: acted,
                closedFormat: () => StudioWbMsg.SetFormatOpen({ open: false }),
                closedGenerate: () => StudioWbMsg.SetGenerateOpen({ open: false }),
                closedLibrary: () => StudioWbMsg.SetLibraryOpen({ open: false }),
                closedPicture: () => StudioWbMsg.SetPictureOpen({ clipId: null }),
                closedText: () => StudioWbMsg.SetTextOpen({ open: false }),
                focusLibrary: acted,
                loadMore: acted,
                openedFormat: () => StudioWbMsg.SetFormatOpen({ open: true }),
                openedGenerate: () => StudioWbMsg.SetGenerateOpen({ open: true }),
                openedLibrary: StudioWbMsg.SetLibraryOpen({ open: true }),
                openedPicture: (clipId) => StudioWbMsg.SetPictureOpen({ clipId }),
                openedText: () => StudioWbMsg.SetTextOpen({ open: true }),
                removeClip: () => acted,
                render: acted,
                toggledMedia: (mediaId) => StudioWbMsg.ToggledFile({ mediaId }),
              },
              pictureOpenClipId: model.pictureOpenClipId,
              rendering: state === "generating",
              selectedMediaIds: model.selected,
              textOpen: model.textOpen,
              titleText: model.titleText,
              workspaceId: "ws_00000000000000000000000000000001",
            }),
          ),
      );
  },
});

export const StudioEditorWorkbenchCases = Case.make(StudioEditorWorkbench, {
  default: { props: {} },
  empty: { props: { state: "empty" as const } },
  exportFailed: { props: { state: "exportFailed" as const } },
  french: { props: { state: "french" as const } },
  generating: { props: { state: "generating" as const } },
  libraryEmpty: { props: { state: "libraryEmpty" as const } },
  libraryFiles: { props: { state: "libraryFiles" as const } },
  libraryLoading: { props: { state: "libraryLoading" as const } },
  tracks: { props: { state: "tracks" as const } },
});

// ---------------------------------------------------------------------------
// 12. Agent (DESIGN.md, Agent)
// ---------------------------------------------------------------------------

const AgentWbMsg = UiSchema.TaggedEnum({
  ChangedPrompt: { value: Schema.String },
  Sent: {},
});

const AgentStateSchema = Schema.Literals([
  "newChat",
  "french",
  "longSuggestion",
  "panel",
  "thread",
]);

/** A suggestion longer than any the app ships, in French: it wraps, never overflows. */
const longFrenchSuggestion: AgentSuggestion = {
  description:
    "Retrouver les commentaires de la semaine qui attendent encore une réponse sur Instagram, LinkedIn, Mastodon et Bluesky, du plus ancien au plus récent",
  icon: MessageSquare,
  key: "comments",
  prompt: "Quels commentaires attendent encore une réponse ?",
  title: "Rattraper tous les commentaires en retard de la semaine",
};

/**
 * The agent's page in a `1186px` panel (the panel at a `1440px` window): the
 * chat list (the sidebar's rows) beside a new chat, in English and in
 * French, a new chat with a long French suggestion, and a chat with the
 * person's message, the agent's answer and a change waiting for approval;
 * and the ⌘J panel's suggestions at its `448px` width, the long French one
 * first. Synthetic data; the workbench sends nothing.
 */
export const AgentWorkbench = Html.component({
  message: AgentWbMsg,
  model: Schema.Struct({ prompt: Schema.String, sent: Schema.Finite }),
  name: "AgentWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(AgentStateSchema) }),
}).make({
  init: () => ({ prompt: "", sent: 0 }),
  update: {
    ChangedPrompt: ($, { value }) => $.evolve({ prompt: value }),
    Sent: ($) => $.evolve({ prompt: "", sent: $.model.sent + 1 }),
  },
  view: (h, model) => {
    const state = h.props.state ?? "newChat";
    const locale = state === "newChat" || state === "thread" ? ("en" as const) : ("fr" as const);
    const tr = createTranslator(locale);
    const suggestions =
      state === "longSuggestion" || state === "panel"
        ? [longFrenchSuggestion, ...agentSuggestionsOf(tr).slice(0, 2)]
        : agentSuggestionsOf(tr);
    const composer = uiAgentComposer(h, {
      canSend: model.prompt.trim() !== "",
      id: "wb-agent-composer",
      label: tr.t("Agent.composerLabel"),
      onSubmit: AgentWbMsg.Sent(),
      onUpdate: (value) => AgentWbMsg.ChangedPrompt({ value }),
      placeholder: tr.t("Agent.placeholder"),
      sendLabel: tr.t("Agent.send"),
      value: model.prompt,
    });
    const chats = [
      { id: "conv_wb_1", title: "Launch week plan" },
      { id: "conv_wb_2", title: "Replies to the holiday hours post" },
      { id: "conv_wb_3", title: "A very long chat title that truncates in the list" },
    ];
    const current = state === "thread" ? "conv_wb_1" : null;

    const suggestionList = uiAgentSuggestions(
      h,
      { label: tr.t("Agent.examples.title") },
      ...suggestions.map((suggestion, index) =>
        uiAgentSuggestion(h, {
          description: suggestion.description,
          icon: suggestion.icon,
          onPress: AgentWbMsg.ChangedPrompt({ value: suggestion.prompt }),
          title: suggestion.title,
        }).key(`${suggestion.key}-${String(index)}`),
      ),
    );

    // The ⌘J panel: its new chat, as the shell draws it (`max-w-md`, `12px`
    // of padding), with the page's suggestion rows.
    if (state === "panel") {
      return h.div
        .attr("data-slot", "workbench-agent-panel")
        .class("flex min-h-dvh items-end justify-end bg-canvas p-4 text-foreground")
        .children(
          h.section
            .attrs({ "aria-label": tr.t("Agent.panel.label"), role: "region" })
            .class(
              "hairline-strong rounded-dialog flex h-128 w-full max-w-md flex-col overflow-hidden bg-popover shadow-dialog",
            )
            .children(
              h.div
                .class("flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3")
                .children(
                  h.h2
                    .class("text-regular font-medium text-foreground")
                    .children(tr.t("Agent.welcome")),
                  h.p.class("text-ui-xs text-ink-tertiary").children(tr.t("Agent.welcomeLine")),
                  suggestionList,
                ),
            ),
        );
    }

    const detail =
      state === "thread"
        ? uiAgentThread(
            h,
            { composer },
            h.h2.class("text-ui font-medium text-foreground").children("Launch week plan"),
            uiAgentPersonMessage(
              h,
              { meta: `${tr.t("Agent.you")} · 09:41` },
              h.p
                .class("text-regular leading-[25.5px] whitespace-pre-wrap text-foreground")
                .children("What's scheduled this week, and which days have nothing going out?"),
            ),
            uiAgentReply(
              h,
              {
                meta: [
                  h.span.class("font-medium").children(tr.t("WorkspaceShell.pages.agent")),
                  h.span.children("09:41"),
                ],
              },
              h.p
                .class("text-regular leading-[25.5px] text-foreground")
                .children(
                  "Four posts go out this week: Monday, Tuesday and Thursday. Wednesday and Friday are empty. I drafted a post for Wednesday; it waits for your approval.",
                ),
            ),
            uiAgentWidgetCard(
              h,
              h.div
                .class("flex flex-wrap items-center justify-between gap-2")
                .children(
                  h.span
                    .class("text-ui font-medium text-foreground")
                    .children(tr.t("Agent.approval.title", { kind: "schedule" })),
                  uiBadge(h, tr.t("Agent.approval.state", { state: "waiting" }), "default"),
                ),
              h.p
                .class("text-ui-xs leading-copy whitespace-pre-wrap text-ink-muted")
                .children("A draft for Wednesday on LinkedIn and Bluesky."),
              h.div
                .class("flex flex-wrap items-center gap-2 pt-1")
                .children(
                  uiButton(h, { size: "xs", variant: "brand" }).children(
                    tr.t("Agent.approval.approve"),
                  ),
                  uiButton(h, { size: "xs", variant: "outline" }).children(
                    tr.t("Agent.approval.decline"),
                  ),
                ),
            ),
          )
        : uiAgentNewChat(h, {
            composer,
            description: tr.t("Agent.welcomeLine"),
            suggestions: suggestionList,
            title: tr.t("Agent.welcome"),
          });

    return h.div
      .attr("data-slot", "workbench-agent")
      .class("flex min-h-dvh justify-center bg-canvas p-2 text-foreground")
      .children(
        h.div
          .class(
            "hairline flex h-221 w-296.5 max-w-full flex-col overflow-hidden rounded-xl bg-card shadow-panel",
          )
          .children(
            h.header
              .attr("data-slot", "workspace-header")
              .class("hairline-b flex h-(--workspace-header-height) items-center px-3.5")
              .children(
                h.h1
                  .class("text-ui font-medium text-foreground")
                  .children(tr.t("WorkspaceShell.pages.agent")),
              ),
            uiSplitPane(h, {
              className: "h-full",
              detail,
              list: h.div.class("flex flex-col gap-2 p-2").children(
                uiSidebarItem(h, {
                  active: current === null,
                  icon: Plus,
                  label: tr.t("Agent.newChat"),
                  onPress: AgentWbMsg.ChangedPrompt({ value: "" }),
                }),
                h.div.class("flex flex-col gap-px").children(
                  h.div
                    .class("flex h-7 items-center px-1 text-ui-xs font-medium text-ink-muted")
                    .children(tr.t("Agent.dateLine", { date: "", day: "today", time: "" }).trim()),
                  ...chats.map((chat) =>
                    h.div.key(chat.id).children(
                      uiSidebarItem(h, {
                        active: current === chat.id,
                        badge: "2h",
                        label: chat.title,
                        onPress: AgentWbMsg.ChangedPrompt({ value: "" }),
                      }),
                    ),
                  ),
                ),
              ),
              listClassName: "md:w-(--workspace-rail-width)",
            }),
          ),
      );
  },
});

export const AgentWorkbenchCases = Case.make(AgentWorkbench, {
  default: { layer: WorkbenchServicesLayer, props: {} },
  french: { layer: WorkbenchServicesLayer, props: { state: "french" as const } },
  longSuggestion: { layer: WorkbenchServicesLayer, props: { state: "longSuggestion" as const } },
  newChat: { layer: WorkbenchServicesLayer, props: { state: "newChat" as const } },
  panel: { layer: WorkbenchServicesLayer, props: { state: "panel" as const } },
  thread: { layer: WorkbenchServicesLayer, props: { state: "thread" as const } },
});

// ---------------------------------------------------------------------------
// Signed-out pages (DESIGN.md, Signed-out pages)
// ---------------------------------------------------------------------------

// The pages themselves, on a server that offers sign-up to anyone and no
// sign-in provider. Nothing they send is answered, so a case stays as drawn.
const SignedOutLayer = Layer.mergeAll(
  WorkbenchServicesLayer,
  Query.layer(),
  SignInSettingsQuery.toLayer(
    Effect.succeed(() =>
      Effect.succeed({ signInProviders: [], signUp: "open" as const, turnstileSiteKey: null }),
    ),
  ),
  TakeSignedOutNoticeCommand.toLayer(Effect.succeed(() => Effect.succeed(null))),
  AuthSignInCommand.toLayer(Effect.succeed(() => Effect.never)),
  AuthSignInProviderCommand.toLayer(Effect.succeed(() => Effect.never)),
  AuthVerifyTotpCommand.toLayer(Effect.succeed(() => Effect.never)),
  AuthSignUpCommand.toLayer(Effect.succeed(() => Effect.never)),
  AuthRequestPasswordResetCommand.toLayer(Effect.succeed(() => Effect.never)),
  AuthAcceptInvitationCommand.toLayer(Effect.succeed(() => Effect.never)),
  AuthApproveDeviceCommand.toLayer(Effect.succeed(() => Effect.never)),
);

const loginModel = {
  captchaToken: "",
  code: Redacted.make(""),
  email: "robin@example.invalid",
  error: null,
  password: Redacted.make("synthetic-password"),
  step: "credentials" as const,
  submitting: false,
  submittingProvider: null,
  trustDevice: false,
};

const loginProps = { initialError: null, locale: "en" as const, next: null };

export const LoginWorkbenchCases = Case.make(LoginPage, {
  empty: { layer: SignedOutLayer, props: loginProps },
  // "Wrong email or password" is the form's: the alert above Sign in.
  error: {
    layer: SignedOutLayer,
    model: { ...loginModel, error: "INVALID_EMAIL_OR_PASSWORD" },
    props: loginProps,
  },
  // An address the server refuses is the email field's: under it.
  fieldError: {
    layer: SignedOutLayer,
    model: { ...loginModel, email: "robin@example", error: "INVALID_EMAIL" },
    props: loginProps,
  },
  french: { layer: SignedOutLayer, props: { ...loginProps, locale: "fr" as const } },
  loading: { layer: SignedOutLayer, model: { ...loginModel, submitting: true }, props: loginProps },
  twoStep: {
    layer: SignedOutLayer,
    model: { ...loginModel, step: "twoFactor" as const },
    props: loginProps,
  },
});

const signupProps = { initialEmail: null, locale: "en" as const, next: null };

export const SignupWorkbenchCases = Case.make(SignupPage, {
  empty: { layer: SignedOutLayer, props: signupProps },
  french: { layer: SignedOutLayer, props: { ...signupProps, locale: "fr" as const } },
});

export const ForgotPasswordWorkbenchCases = Case.make(ForgotPasswordPage, {
  empty: { layer: SignedOutLayer, props: { locale: "en" as const } },
  // The status page the form gives way to: the title, one line, the way back.
  sent: {
    layer: SignedOutLayer,
    model: {
      captchaToken: "",
      email: "robin@example.invalid",
      sent: true,
      submitting: false,
    },
    props: { locale: "en" as const },
  },
});

export const InvitationWorkbenchCases = Case.make(InvitationPage, {
  signedIn: {
    layer: SignedOutLayer,
    props: { id: "inv_synthetic", locale: "en" as const, signedIn: true },
  },
  signedOut: {
    layer: SignedOutLayer,
    props: { id: "inv_synthetic", locale: "en" as const, signedIn: false },
  },
});

export const DeviceWorkbenchCases = Case.make(DevicePage, {
  empty: { layer: SignedOutLayer, props: { initialCode: null, locale: "en" as const } },
});

// ---------------------------------------------------------------------------
// Public pages on the signed-out column (DESIGN.md, Signed-out pages)
// ---------------------------------------------------------------------------

// The status pages drawn by a function rather than a component.
const PublicStatusWorkbench = Html.component({
  message: Schema.Never,
  model: Schema.Null,
  name: "PublicStatusWorkbench",
  props: Schema.Struct({
    locale: Schema.Literals(["en", "fr"]),
    page: Schema.Literals(["notFound", "dataDeletion"]),
  }),
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    h.props.page === "notFound"
      ? notFoundPage(h, { locale: h.props.locale, path: "/", tr: createTranslator(h.props.locale) })
      : renderDataDeletionPage(h, { code: "del_synthetic_7f3a2c", locale: h.props.locale }),
});

export const PublicStatusWorkbenchCases = Case.make(PublicStatusWorkbench, {
  dataDeletion: {
    layer: WorkbenchServicesLayer,
    props: { locale: "en" as const, page: "dataDeletion" as const },
  },
  notFound: {
    layer: WorkbenchServicesLayer,
    props: { locale: "en" as const, page: "notFound" as const },
  },
  notFoundFrench: {
    layer: WorkbenchServicesLayer,
    props: { locale: "fr" as const, page: "notFound" as const },
  },
});

// The contract functions start from a model: their own check of the server
// is not run, so each case stays as drawn.
const contractModel = {
  confirmedOutcome: null,
  contract: "",
  desiredOn: "",
  email: "",
  enabled: true,
  errorKey: null,
  name: "",
  preview: null,
  receivedAt: null,
  step: "form" as const,
  submitting: false,
  submittingWorkspaceId: null,
};

const contractFilled = {
  ...contractModel,
  contract: "Synthetic Bakery",
  email: "robin@example.invalid",
  name: "Robin Example",
};

export const ContractWorkbenchCases = Case.make(ContractPage, {
  cancel: {
    layer: WorkbenchServicesLayer,
    model: contractModel,
    props: { kind: "cancel" as const, locale: "en" as const, token: null },
  },
  cancelSummary: {
    layer: WorkbenchServicesLayer,
    model: { ...contractFilled, step: "summary" as const },
    props: { kind: "cancel" as const, locale: "en" as const, token: null },
  },
  cancelDone: {
    layer: WorkbenchServicesLayer,
    model: { ...contractFilled, receivedAt: "2026-12-06T09:30:00Z", step: "done" as const },
    props: { kind: "cancel" as const, locale: "en" as const, token: null },
  },
  // A server that bills nobody: the page says so, in the law's words.
  notEnabled: {
    layer: WorkbenchServicesLayer,
    model: { ...contractModel, enabled: false },
    props: { kind: "cancel" as const, locale: "en" as const, token: null },
  },
  request: {
    layer: WorkbenchServicesLayer,
    model: {
      ...contractModel,
      preview: {
        contracts: [
          { plan: "pro", workspaceId: "ws_synthetic_1", workspaceName: "Synthetic Bakery" },
        ],
        kind: "cancellation" as const,
        receivedAt: "2026-12-06T09:30:00Z",
      },
    },
    props: { kind: "request" as const, locale: "en" as const, token: Redacted.make("synthetic") },
  },
  withdraw: {
    layer: WorkbenchServicesLayer,
    model: contractModel,
    props: { kind: "withdraw" as const, locale: "fr" as const, token: null },
  },
});

const syntheticWorkspaceId = WorkspaceId.make("ws_1f7abae8d4fc420e99c99744895f3b10");

const OAuthLayer = Layer.mergeAll(
  WorkbenchServicesLayer,
  Query.layer(),
  AccessUI.Workspaces.toLayer(
    Effect.succeed(() =>
      Effect.succeed({
        workspaces: [
          {
            name: "Synthetic Bakery",
            role: "owner" as const,
            slug: Slug.make("synthetic-bakery"),
            twoStepRequired: false,
            workspaceId: syntheticWorkspaceId,
          },
        ],
      }),
    ),
  ),
  AuthOAuthContinueCommand.toLayer(Effect.succeed(() => Effect.never)),
  AuthOAuthConsentCommand.toLayer(Effect.succeed(() => Effect.never)),
);

export const OAuthWorkspaceWorkbenchCases = Case.make(OAuthWorkspacePage, {
  signedIn: { layer: OAuthLayer, props: { locale: "en" as const, signedIn: true } },
  signedOut: { layer: OAuthLayer, props: { locale: "en" as const, signedIn: false } },
});

const consentProps = {
  activeWorkspaceId: syntheticWorkspaceId,
  clientId: "synthetic-client",
  locale: "en" as const,
  rawScope: "openid profile email offline_access workspace:read workspace:write workspace:publish",
  signedIn: true,
};

export const OAuthConsentWorkbenchCases = Case.make(OAuthConsentPage, {
  scopes: { layer: OAuthLayer, props: consentProps },
  french: { layer: OAuthLayer, props: { ...consentProps, locale: "fr" as const } },
  signedOut: { layer: OAuthLayer, props: { ...consentProps, signedIn: false } },
});

const ConnectLinkLayer = Layer.mergeAll(
  WorkbenchServicesLayer,
  ReadRouterHashCommand.toLayer(Effect.succeed(() => Effect.never)),
  RememberConnectLinkCommand.toLayer(Effect.succeed(() => Effect.void)),
);

const connectLinkModel = {
  brand: { accentColor: "#1D4ED8", logoUrl: null, name: "Acme Embed" },
  connect: [{ platform: "bluesky", server: false, signIn: "secret" }],
  connectedHandles: null,
  errorKey: null,
  handle: "",
  hashToken: null,
  input: "secret" as const,
  loading: false,
  platform: "bluesky",
  platforms: ["bluesky"],
  returnUrl: "https://app.example.com/channels/done",
  secret: Redacted.make(""),
  server: "",
  status: "open" as const,
  submitting: false,
  waiting: ["bluesky"],
  workspaceName: "Synthetic Bakery",
};

const connectLinkProps = { locale: "en" as const, token: Redacted.make("synthetic-link") };

export const ConnectLinkWorkbenchCases = Case.make(ConnectLinkPage, {
  // A partner's link: its name and accent where Peal's mark stands.
  hosted: { layer: ConnectLinkLayer, model: connectLinkModel, props: connectLinkProps },
  connected: {
    layer: ConnectLinkLayer,
    model: {
      ...connectLinkModel,
      connectedHandles: ["bakery.bsky.social"],
      status: "completed" as const,
      waiting: [],
    },
    props: connectLinkProps,
  },
  revoked: {
    layer: ConnectLinkLayer,
    model: { ...connectLinkModel, errorKey: "revoked", status: "revoked" as const },
    props: connectLinkProps,
  },
});

const CallbackLayer = Layer.mergeAll(
  WorkbenchServicesLayer,
  CompletePlatformCallbackCommand.toLayer(Effect.succeed(() => Effect.never)),
  SubmitPlatformChoiceCommand.toLayer(Effect.succeed(() => Effect.never)),
  CompleteAdsCallbackCommand.toLayer(Effect.succeed(() => Effect.never)),
  SubmitAdsChoiceCommand.toLayer(Effect.succeed(() => Effect.never)),
  // Where a connection that went through leads: the workspace's channels.
  Router.static({ routes: AppRoute, url: "/connect/linkedin/callback" }),
);

const callbackProps = {
  code: null,
  error: null,
  iss: null,
  locale: "en" as const,
  platform: "linkedin",
  state: null,
};

const callbackModel = {
  brand: null,
  error: null,
  handoff: false,
  hosted: false,
  linkToken: null,
  options: [],
  phase: "completing" as const,
  picked: [],
  selection: null,
  workspaceId: syntheticWorkspaceId,
};

export const PlatformCallbackWorkbenchCases = Case.make(PlatformConnectCallbackPage, {
  completing: { layer: CallbackLayer, props: callbackProps },
  choosing: {
    layer: CallbackLayer,
    model: {
      ...callbackModel,
      options: [
        { displayName: "Synthetic Bakery", handle: "synthetic-bakery", platformAccountId: "acc_1" },
        { displayName: null, handle: "synthetic-cafe", platformAccountId: "acc_2" },
      ],
      phase: "choosing" as const,
      picked: ["acc_1"],
      selection: "sel_synthetic",
    },
    props: callbackProps,
  },
  failed: {
    layer: CallbackLayer,
    model: {
      ...callbackModel,
      error: "The platform refused the connection.",
      phase: "failed" as const,
    },
    props: callbackProps,
  },
});

export const AdsCallbackWorkbenchCases = Case.make(AdsConnectCallbackPage, {
  failed: {
    layer: CallbackLayer,
    model: {
      accounts: [],
      error: "The ad network refused the connection.",
      phase: "failed" as const,
      picked: [],
      selection: null,
      workspaceId: syntheticWorkspaceId,
    },
    props: { code: null, error: null, locale: "en" as const, network: "meta", state: null },
  },
});

const ReviewLayer = Layer.mergeAll(
  WorkbenchServicesLayer,
  Query.layer(),
  ReadRouterHashCommand.toLayer(Effect.succeed(() => Effect.never)),
  ReviewVisitorUI.Visit.toLayer(Effect.succeed(() => Effect.never)),
  ReviewVisitorUI.AddVisitorComment.toLayer(Effect.succeed(() => Effect.never)),
  ReviewVisitorUI.DecideThroughLink.toLayer(Effect.succeed(() => Effect.never)),
  Layer.succeed(NewEntitySuffix, Effect.succeed("synthetic_0001")),
);

export const ReviewWorkbenchCases = Case.make(ReviewPage, {
  // Opened without the end of its link: the page says what is missing.
  noToken: {
    layer: ReviewLayer,
    model: { linkId: null, ready: true },
    props: { initialLinkId: null, locale: "en" as const },
  },
});

// ---------------------------------------------------------------------------
// 13. Calendar (DESIGN.md, Calendar)
// ---------------------------------------------------------------------------

const CalendarWbMsg = UiSchema.TaggedEnum({
  ChangedView: { value: Schema.Array(Schema.String) },
  OpenedDay: { key: Schema.String },
});

const CalendarStateSchema = Schema.Literals(["month", "events", "french"]);

interface WbEvent {
  readonly id: string;
  readonly tone: StatusTone;
  /** The post's first line, as the posts' list keeps it; null for a post with only files. */
  readonly title: string | null;
  readonly time: string;
  readonly channels: string;
}

const wbEventsOf = (french: boolean): Readonly<Record<string, readonly WbEvent[]>> => {
  const scheduled = (id: string, title: string, time: string): WbEvent => ({
    channels: "Northwind Bluesky · Northwind Mastodon",
    id,
    time,
    title,
    tone: "brand",
  });

  return {
    "2026-12-02": [
      {
        channels: "Northwind Bluesky",
        id: "wb-failed",
        time: "08:30",
        title: french ? "Les horaires de fin d’année" : "Our end-of-year opening hours",
        tone: "destructive",
      },
    ],
    "2026-12-09": [
      {
        channels: "Northwind Mastodon",
        id: "wb-published",
        time: "10:00",
        title: french ? "Merci pour cette belle année" : "Thank you for a great year",
        tone: "success",
      },
      // A post with only files: its channels stand for its first line.
      {
        channels: "Northwind Instagram",
        id: "wb-files",
        time: "15:00",
        title: null,
        tone: "success",
      },
    ],
    "2026-12-11": Array.from({ length: 12 }, (_, index) =>
      scheduled(
        `wb-today-${String(index)}`,
        french
          ? `Atelier de Noël, séance ${String(index + 1)}`
          : `Holiday workshop, session ${String(index + 1)}`,
        `${String(9 + Math.floor(index / 2)).padStart(2, "0")}:${index % 2 === 0 ? "00" : "30"}`,
      ),
    ),
    "2026-12-15": [
      scheduled("wb-a", french ? "Nouvelle collection d’hiver" : "New winter collection", "09:00"),
      {
        ...scheduled(
          "wb-long",
          french
            ? "Ce samedi, nous ouvrons l’atelier au public pour une journée de démonstrations, de dégustations et de rencontres avec toute l’équipe"
            : "This Saturday we open the workshop to everyone for a day of demonstrations, tastings and meeting the whole team",
          "12:15",
        ),
        channels:
          "Northwind Bluesky · Northwind Mastodon · Northwind Threads · Northwind LinkedIn · Northwind Instagram",
      },
      scheduled(
        "wb-c",
        french ? "Les coulisses du studio" : "Behind the scenes at the studio",
        "17:45",
      ),
    ],
    "2027-01-02": [scheduled("wb-outside", french ? "Bonne année !" : "Happy new year!", "09:00")],
  };
};

/**
 * A `Details` that counts its reads and finds no post: given to the
 * calendar workbench in a test, it proves a month, its "+N" popover and
 * its tooltips read no post (`onRead` would hear each read).
 */
export const calendarWorkbenchDetails = (onRead: (postId: string) => void) =>
  PublishingUI.Details.toLayer(
    Effect.succeed(({ key }: { readonly key: string }) => {
      onRead(key);

      return Stream.succeed({ cursor: 1, state: Option.none() });
    }),
  );

// The page's own event (`CalendarEvent`), drawn from what the posts' list
// keeps: it reads nothing.
const wbPostEvent = <Msg>(
  h: Html.H<Msg>,
  event: WbEvent,
  outside: boolean,
  withTime: boolean,
  list = "month",
) =>
  CalendarEvent(h, {
    key: `${list}-${event.id}`,
    props: {
      channels: event.channels,
      firstLine: event.title,
      href: `#${event.id}`,
      outside,
      tone: event.tone,
      when: event.time,
      ...(withTime ? { time: event.time } : {}),
    },
  });

/**
 * The Posts calendar's parts in a `1186px` panel, with synthetic posts: a
 * December 2026 month (an empty day, a day with three events, today with
 * twelve and its "+9", a day outside the month with an event, a failed and
 * a published post), the event rows on their own (scheduled, published,
 * failed, a post to many channels, with and without the week view's time),
 * and the month in French. Each event is the page's `CalendarEvent`: it
 * shows the post's first line (`title` here) from the posts' list, or its
 * channels for a post with only files, and reads nothing.
 */
export const CalendarWorkbench = Html.component({
  message: CalendarWbMsg,
  model: Schema.Struct({ openedDay: Schema.NullOr(Schema.String), view: Schema.String }),
  name: "CalendarWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(CalendarStateSchema) }),
}).make({
  init: () => ({ openedDay: null, view: "month" }),
  update: {
    ChangedView: ($, { value }) => $.evolve({ view: value[0] ?? "month" }),
    OpenedDay: ($, { key }) => $.evolve({ openedDay: key }),
  },
  view: (h, model) => {
    const state = h.props.state ?? "month";
    const french = state === "french";
    const tag = french ? "fr-FR" : "en-US";
    const events = wbEventsOf(french);
    const noon = (key: string) => DateTime.toDateUtc(DateTime.makeUnsafe(`${key}T12:00:00Z`));
    const longDate = (key: string) =>
      new Intl.DateTimeFormat(tag, {
        day: "numeric",
        month: "long",
        timeZone: "UTC",
        weekday: "long",
        year: "numeric",
      }).format(noon(key));
    const firstDay = DateTime.makeUnsafe("2026-11-30T00:00:00Z");
    const keys = Array.from({ length: 42 }, (_, index) =>
      DateTime.formatIsoDateUtc(DateTime.add(firstDay, { days: index })),
    );
    const cells = keys.map((key) => {
      const outside = !key.startsWith("2026-12");
      const dayEvents = events[key] ?? [];
      const hidden = dayEvents.length - calendarPx.eventsShown.month;

      return uiCalendarDay(h, {
        dateTime: key,
        dayNumber: new Intl.DateTimeFormat(tag, { day: "numeric", timeZone: "UTC" }).format(
          noon(key),
        ),
        events: dayEvents
          .slice(0, calendarPx.eventsShown.month)
          .map((event) => wbPostEvent(h, event, outside, false)),
        newPost: {
          href: `#new-${key}`,
          icon: icon(h, Plus, "size-3"),
          label: french
            ? `Nouvelle publication le ${longDate(key)}`
            : `New post on ${longDate(key)}`,
        },
        onOpen: CalendarWbMsg.OpenedDay({ key }),
        openLabel: french
          ? `Ouvrir le ${longDate(key)} dans la vue par jour`
          : `Open ${longDate(key)} in the day view`,
        outside,
        size: "month",
        today: key === "2026-12-11",
        ...(hidden > 0
          ? {
              more: CalendarMore(h, {
                key: `wb-more-${key}`,
                props: {
                  ariaLabel: french
                    ? `Afficher les ${String(dayEvents.length)} publications du ${longDate(key)}`
                    : `Show the ${String(dayEvents.length)} posts of ${longDate(key)}`,
                  dateTime: key,
                  heading: longDate(key),
                  label: `+${String(hidden)}`,
                },
                slots: {
                  content: uiCalendarEventList(
                    h,
                    dayEvents.map((event) => wbPostEvent(h, event, false, true)),
                  ),
                },
              }),
            }
          : {}),
      }).key(key);
    });
    const weekdays = keys.slice(0, 7).map((key) => ({
      long: new Intl.DateTimeFormat(tag, { timeZone: "UTC", weekday: "long" }).format(noon(key)),
      short: new Intl.DateTimeFormat(tag, { timeZone: "UTC", weekday: "short" }).format(noon(key)),
    }));
    const title = new Intl.DateTimeFormat(tag, {
      month: "long",
      timeZone: "UTC",
      year: "numeric",
    }).format(noon("2026-12-11"));
    const rows = [
      ...(events["2026-12-15"] ?? []),
      ...(events["2026-12-09"] ?? []),
      ...(events["2026-12-02"] ?? []),
    ];

    const body =
      state === "events"
        ? h.div.class("flex flex-col gap-6 p-4").children(
            h.ul.class("flex w-44 flex-col gap-0.5").children(
              ...rows.map((event) =>
                h.li
                  .key(`month-${event.id}`)
                  .class("flex min-w-0")
                  .children(wbPostEvent(h, event, false, false)),
              ),
            ),
            h.ul.class("flex w-60 flex-col gap-0.5").children(
              ...rows.map((event) =>
                h.li
                  .key(`week-${event.id}`)
                  .class("flex min-w-0")
                  .children(wbPostEvent(h, event, false, true, "week")),
              ),
            ),
            h.ul.class("flex w-44 flex-col gap-0.5 bg-surface-2 p-1").children(
              ...rows.map((event) =>
                h.li
                  .key(`outside-${event.id}`)
                  .class("flex min-w-0")
                  .children(wbPostEvent(h, event, true, false, "outside")),
              ),
            ),
          )
        : [
            uiCalendarToolbar(h, {
              controls: [
                uiToggleGroup(h, {
                  ariaLabel: french ? "Vues du calendrier" : "Calendar views",
                  fullWidth: false,
                  items: [
                    { label: french ? "Mois" : "Month", value: "month" },
                    { label: french ? "Semaine" : "Week", value: "week" },
                    { label: french ? "Jour" : "Day", value: "day" },
                  ],
                  key: "wb-calendar-view",
                  onChange: (value) => CalendarWbMsg.ChangedView({ value }),
                  size: "toolbar",
                  value: [model.view],
                }),
                uiButton(h, { size: "xs", variant: "secondary" }).children(
                  french ? "Aujourd’hui" : "Today",
                ),
                h.div.class("flex items-center gap-0.5").children(
                  uiButton(h, {
                    ariaLabel: french ? "Mois précédent" : "Previous month",
                    size: "icon-xs",
                    variant: "ghost",
                  }).children(icon(h, ChevronLeft, "size-3.5")),
                  uiButton(h, {
                    ariaLabel: french ? "Mois suivant" : "Next month",
                    size: "icon-xs",
                    variant: "ghost",
                  }).children(icon(h, ChevronRight, "size-3.5")),
                ),
              ],
              dateTime: "2026-12",
              title,
            }),
            uiCalendarGrid(h, {
              caption: title,
              weekdays,
              weeks: Array.from({ length: 6 }, (_, index) => cells.slice(index * 7, index * 7 + 7)),
            }),
          ];

    return h.div
      .attr("data-slot", "workbench-calendar")
      .class("flex min-h-dvh justify-center bg-canvas p-2 text-foreground")
      .children(
        h.div
          .class(
            "hairline flex w-296.5 max-w-full flex-col overflow-hidden rounded-xl bg-card shadow-panel",
          )
          .children(body),
      );
  },
});

export const CalendarWorkbenchCases = Case.make(CalendarWorkbench, {
  default: { props: {} },
  events: { props: { state: "events" as const } },
  french: { props: { state: "french" as const } },
  month: { props: { state: "month" as const } },
});

// ---------------------------------------------------------------------------
// 14. Staff console (DESIGN.md, Staff console)
// ---------------------------------------------------------------------------

const StaffWbMsg = UiSchema.TaggedEnum({
  ChangedQuery: { value: Schema.String },
  ClickedRetry: {},
  PressedAction: { action: Schema.String, userId: Schema.String },
  Submitted: {},
});

const StaffWbStateSchema = Schema.Literals(["system", "systemNarrow", "search", "searchNarrow"]);

/**
 * The staff console's System cards (the server's status and the publishing
 * queue with overdue posts) and a search page (the toolbar row, then the
 * Accounts page's rows with all six actions, Ban last and set apart), at the console's `640px`
 * column and in a `358px` one (a `390px` phone), with synthetic data.
 */
export const StaffConsoleWorkbench = Html.component({
  message: StaffWbMsg,
  model: Schema.Struct({
    pressed: Schema.String,
    query: Schema.String,
    submitted: Schema.String,
  }),
  name: "StaffConsoleWorkbench",
  props: Schema.Struct({ state: Schema.optionalKey(StaffWbStateSchema) }),
}).make({
  init: () => ({ pressed: "", query: "", submitted: "" }),
  update: {
    ChangedQuery: ($, { value }) => $.evolve({ query: value }),
    ClickedRetry: ($) => $.model,
    PressedAction: ($, { action, userId }) => $.evolve({ pressed: `${action}:${userId}` }),
    Submitted: ($) => $.evolve({ submitted: $.model.query }),
  },
  view: (h, model) => {
    const state = h.props.state ?? "system";
    const narrow = state === "systemNarrow" || state === "searchNarrow";
    const tr = createTranslator("en");
    const scheduledAt = DateTime.makeUnsafe("2026-12-11T09:41:00Z");
    const system = [
      staffHealthCard(h, {
        crons: [{}, {}, {}],
        ready: true,
        reconnecting: { total: 2 },
        release: "2b5046b58d",
      }),
      staffQueueCard(h, {
        overdue: {
          posts: [
            { postId: "post_synthetic_0001", scheduledAt, workspaceId: "ws_northwind" },
            { postId: "post_synthetic_0002", scheduledAt, workspaceId: "ws_maple_studio" },
          ],
          total: 2,
        },
        soon: { total: 14 },
      }),
    ];
    const accounts = [
      {
        banned: false,
        email: "alex.martin@example.invalid",
        emailVerified: false,
        name: "Alex Martin",
        userId: "usr_0001",
      },
      {
        banned: true,
        email: "casey.long.address@example.invalid",
        emailVerified: true,
        name: null,
        userId: "usr_0002",
      },
    ];
    const search = [
      staffSearchForm(h, {
        id: "wb-staff-users-query",
        label: tr.t("Staff.users.searchLabel"),
        onSubmit: StaffWbMsg.Submitted(),
        onUpdate: (value) => StaffWbMsg.ChangedQuery({ value }),
        submitLabel: tr.t("Staff.search.submit"),
        value: model.query,
      }),
      staffRows(
        h,
        { ariaLabel: tr.t("Staff.nav.users") },
        ...accounts.map((account) =>
          staffAccountRow(h, {
            account,
            onAction: (action) => StaffWbMsg.PressedAction({ action, userId: account.userId }),
            onInspect: StaffWbMsg.PressedAction({ action: "inspect", userId: account.userId }),
            submitting: false,
            tr,
          }),
        ),
      ),
    ];

    return h.div
      .attr("data-slot", "workbench-staff")
      .class("flex min-h-dvh justify-center bg-card text-foreground")
      .children(
        h.div.class(narrow ? "w-97.5" : "w-full").children(
          state === "system" || state === "systemNarrow"
            ? staffPage(
                h,
                {
                  viewBarEnd: uiButton(h, {
                    onPress: StaffWbMsg.ClickedRetry(),
                    size: "sm",
                    variant: "ghost",
                  }).children(tr.t("ChannelsPage.retry")),
                },
                ...system,
              )
            : staffPage(h, {}, ...search),
        ),
      );
  },
});

export const StaffConsoleWorkbenchCases = Case.make(StaffConsoleWorkbench, {
  default: { props: {} },
  search: { props: { state: "search" as const } },
  searchNarrow: { props: { state: "searchNarrow" as const } },
  system: { props: { state: "system" as const } },
  systemNarrow: { props: { state: "systemNarrow" as const } },
});

export { FIXED_MONTH };
