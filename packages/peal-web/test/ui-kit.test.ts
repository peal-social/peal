import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { HtmlLocator, HtmlPlay } from "effect/ui/html/testing";
import { Locator, TestHost } from "effect/ui/testing";
import { cn } from "../src/lib/cn.ts";
import {
  Accordion,
  AccordionChevron,
  AccordionHeader,
  AccordionItem,
  AccordionItemRoot,
  AccordionPanel,
  AccordionRoot,
  AccordionTrigger,
  Alert,
  AlertBanner,
  AlertDescription,
  AlertDialog,
  AlertDialogAction,
  AlertDialogBackdrop,
  AlertDialogCancel,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogPopup,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
  AlertDialogViewport,
  AlertTitle,
  Autocomplete,
  AutocompleteActions,
  AutocompleteClear,
  AutocompleteEmpty,
  AutocompleteInput,
  AutocompleteInputGroup,
  AutocompleteItem,
  AutocompleteList,
  AutocompletePopup,
  AutocompletePositioner,
  AutocompleteTrigger,
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  ButtonGroup,
  ButtonGroupSeparator,
  Calendar,
  CalendarHeading,
  CalendarMonthGrid,
  CalendarNav,
  CalendarNext,
  CalendarPrevious,
  CalendarRoot,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Checkbox,
  CheckboxGroup,
  CheckboxGroupRoot,
  CheckboxRoot,
  Collapsible,
  CollapsiblePanel,
  CollapsibleRoot,
  CollapsibleTrigger,
  Combobox,
  ComboboxActions,
  ComboboxChip,
  ComboboxChips,
  ComboboxClear,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxInputGroup,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxPositioner,
  ComboboxTrigger,
  ContextMenu,
  ContextMenuItem,
  ContextMenuPopup,
  ContextMenuPositioner,
  ContextMenuTrigger,
  DateField,
  DateFieldInput,
  DatePicker,
  DatePickerCalendar,
  DatePickerControl,
  DatePickerInput,
  DatePickerPopup,
  DatePickerPositioner,
  DatePickerTrigger,
  DirectionProvider,
  Field,
  FieldControl,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldMember,
  FieldRoot,
  Fieldset,
  FieldsetLegend,
  FieldsetRoot,
  FileDrop,
  FileDropRoot,
  FileDropTrigger,
  Form,
  FormRoot,
  Input,
  Menu,
  Menubar,
  MenubarRoot,
  MenuItem,
  MenuPopup,
  MenuPositioner,
  MenuTrigger,
  Meter,
  MeterIndicator,
  MeterLabel,
  MeterRoot,
  MeterTrack,
  MeterValue,
  NavigationLinks,
  NavigationLinksItem,
  NavigationLinksLink,
  NavigationLinksList,
  NavigationLinksRoot,
  NavigationMenu,
  NavigationMenuArrow,
  NavigationMenuChevron,
  NavigationMenuItem,
  NavigationMenuLink,
  NavigationMenuList,
  NavigationMenuPopup,
  NavigationMenuPortal,
  NavigationMenuPositioner,
  NavigationMenuRoot,
  NavigationMenuTrigger,
  NavigationMenuViewport,
  NumberField,
  NumberFieldDecrement,
  NumberFieldGroup,
  NumberFieldIncrement,
  NumberFieldInput,
  NumberFieldRoot,
  OTPField,
  OTPFieldRoot,
  OTPFieldSeparator,
  OTPFieldSlot,
  Pagination,
  PaginationButton,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
  PreviewCard,
  PreviewCardPopup,
  PreviewCardPortal,
  PreviewCardPositioner,
  PreviewCardTrigger,
  Progress,
  ProgressIndicator,
  ProgressLabel,
  ProgressRoot,
  ProgressTrack,
  ProgressValue,
  RadioGroup,
  RadioGroupItem,
  RadioGroupRoot,
  RangeCalendar,
  RangeCalendarHeading,
  RangeCalendarMonthGrid,
  RangeCalendarNav,
  RangeCalendarRoot,
  Rating,
  ScrollArea,
  ScrollAreaContent,
  ScrollAreaRoot,
  ScrollAreaScrollbar,
  ScrollAreaViewport,
  Select,
  SelectItem,
  SelectLabel,
  SelectPopup,
  SelectPositioner,
  SelectTrigger,
  Skeleton,
  Slider,
  SliderControl,
  SliderIndicator,
  SliderRoot,
  SliderThumb,
  SliderTrack,
  SliderValue,
  Spinner,
  Stepper,
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  TimeField,
  TimeFieldInput,
  Timeline,
  TimelineContent,
  TimelineDescription,
  TimelineHeader,
  TimelineItem,
  TimelineRail,
  TimelineTime,
  TimelineTitle,
  Toggle,
  ToggleGroup,
  ToggleGroupItem,
  ToggleGroupRoot,
  ToggleSwitchRow,
  Toolbar,
  ToolbarButton,
  ToolbarGroup,
  ToolbarInput,
  ToolbarLink,
  ToolbarRoot,
  ToolbarSeparator,
  VirtualGrid,
  VirtualGridBody,
  VirtualGridCell,
  VirtualGridRoot,
  VirtualGridRow,
  VirtualGridViewport,
  VirtualList,
  VirtualListContent,
  VirtualListItem,
  VirtualListViewport,
  pealCollisionPadding,
  withPealPositioning,
} from "../src/ui/index.ts";

describe("peal-web complete UI kit behavioral contracts", () => {
  it("merges custom Peal radius and shadow theme tokens cleanly in cn()", () => {
    expect(cn("rounded-control", "rounded-full")).toBe("rounded-full");
    expect(cn("shadow-canvas", "shadow-none")).toBe("shadow-none");
    expect(cn("shadow-xs", "shadow-pill-ring")).toBe("shadow-pill-ring");
  });

  it.effect(
    "toggles Accordion panels, Collapsible disclosure, and AlertDialog via AlertDialogPortal cleanly",
    () =>
      Effect.gen(function* () {
        const Msg = UiSchema.TaggedEnum({
          SetAccordion: { open: Schema.Array(Schema.String) },
          SetCollapsible: { open: Schema.Boolean },
          SetAlertOpen: { open: Schema.Boolean },
          ConfirmedDelete: {},
        });

        const Harness = Html.component({
          name: "DisclosureHarness",
          model: Schema.Struct({
            accordion: Schema.Array(Schema.String),
            collapsibleOpen: Schema.Boolean,
            alertOpen: Schema.Boolean,
            confirmed: Schema.Boolean,
          }),
          message: Msg,
        }).make({
          init: () => ({
            accordion: ["one"],
            collapsibleOpen: false,
            alertOpen: false,
            confirmed: false,
          }),
          update: {
            SetAccordion: ($, { open }) => $.evolve({ accordion: open }),
            SetCollapsible: ($, { open }) => $.evolve({ collapsibleOpen: open }),
            SetAlertOpen: ($, { open }) => $.evolve({ alertOpen: open }),
            ConfirmedDelete: ($) => $.evolve({ alertOpen: false, confirmed: true }),
          },
          view: (h, model) =>
            h.div.children(
              Accordion(h, {
                key: "acc",
                props: { value: model.accordion },
                onEmit: { Toggled: ({ value }) => Msg.SetAccordion({ open: value }) },
                view: (acc) =>
                  AccordionRoot(h, acc).children(
                    ...["one", "two"].map((id) =>
                      AccordionItem(h, {
                        key: id,
                        props: { value: id },
                        view: (item) =>
                          AccordionItemRoot(h, item).children(
                            AccordionHeader(h, item).children(
                              AccordionTrigger(h, item).children(
                                h.span.children(`Section ${id}`),
                                AccordionChevron(h),
                              ),
                            ),
                            AccordionPanel(h, item)?.children(`Body ${id}`),
                          ),
                      }),
                    ),
                  ),
              }),
              Collapsible(h, {
                key: "col",
                props: { open: model.collapsibleOpen },
                onEmit: {
                  Toggled: ({ open }) => Msg.SetCollapsible({ open }),
                  Settled: () => undefined,
                },
                view: (col) =>
                  CollapsibleRoot(h, col).children(
                    CollapsibleTrigger(h, col).children("Advanced options"),
                    CollapsiblePanel(h, col)?.children("Hidden setting body"),
                  ),
              }),
              AlertDialog(h, {
                key: "confirm-delete",
                props: { open: model.alertOpen },
                onEmit: {
                  RequestedOpen: () => Msg.SetAlertOpen({ open: true }),
                  RequestedClose: () => Msg.SetAlertOpen({ open: false }),
                  Settled: () => undefined,
                },
                view: (dialog) =>
                  h.div.children(
                    AlertDialogTrigger(h, dialog, { id: "delete-trigger" }).children("Delete item"),
                    AlertDialogPortal(h, dialog)?.children(
                      AlertDialogBackdrop(h, dialog),
                      AlertDialogViewport(h, dialog).children(
                        AlertDialogPopup(h, dialog).children(
                          AlertDialogTitle(h, dialog).children("Delete draft?"),
                          AlertDialogDescription(h, dialog).children(
                            "This action cannot be undone.",
                          ),
                          AlertDialogFooter(h).children(
                            AlertDialogCancel(h, dialog).children("Cancel"),
                            AlertDialogAction(h, {
                              onPress: Msg.ConfirmedDelete(),
                            }).children("Confirm delete"),
                          ),
                        ),
                      ),
                    ),
                  ),
              }),
              model.confirmed ? h.p.children("Draft deleted") : undefined,
            ),
        });

        const play = yield* HtmlPlay.make(Harness, {});

        // Accordion: item "one" starts open, clicking "Section two" opens two and marks one closed
        yield* play.expect(Locator.text("Body one")).toHaveCount(1);
        yield* play.expect(Locator.text("Body two")).toHaveCount(0);
        yield* play.click(HtmlLocator.role("button", { name: "Section two" }));
        yield* play.expect(Locator.text("Body two")).toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("button", { name: "Section one", expanded: false }))
          .toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("button", { name: "Section two", expanded: true }))
          .toHaveCount(1);

        // Collapsible: starts closed, clicking expands panel
        yield* play.expect(Locator.text("Hidden setting body")).toHaveCount(0);
        yield* play.click(HtmlLocator.role("button", { name: "Advanced options" }));
        yield* play.expect(Locator.text("Hidden setting body")).toHaveCount(1);

        // AlertDialog via AlertDialogPortal: open, cancel emits RequestedClose cleanly, reopen and confirm
        yield* play.click(HtmlLocator.role("button", { name: "Delete item" }));
        yield* play.expect(HtmlLocator.role("alertdialog")).toHaveCount(1);
        yield* play.click(HtmlLocator.role("button", { name: "Cancel" }));
        yield* play.expect(HtmlLocator.role("alertdialog")).toHaveCount(0);

        yield* play.click(HtmlLocator.role("button", { name: "Delete item" }));
        yield* play.click(HtmlLocator.role("button", { name: "Confirm delete" }));
        yield* play.expect(HtmlLocator.role("alertdialog")).toHaveCount(0);
        yield* play.expect(Locator.text("Draft deleted")).toHaveCount(1);
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "drives Field composition, uncontrolled Textarea, Form submit, Toggle/Group, Toolbar, RadioGroup, CheckboxGroup, Combobox, and Autocomplete",
    () =>
      Effect.gen(function* () {
        const Msg = UiSchema.TaggedEnum({
          SetName: { value: Schema.String },
          SetPressed: { pressed: Schema.Boolean },
          SetModes: { values: Schema.Array(Schema.String) },
          SetPlan: { value: Schema.String },
          SetChannels: { values: Schema.Array(Schema.String) },
          SetComboOpen: { open: Schema.Boolean },
          SetComboValue: { value: Schema.Array(Schema.String) },
          SetComboQuery: { query: Schema.String },
          SetAutoOpen: { open: Schema.Boolean },
          SetAutoValue: { value: Schema.String },
          Submitted: { title: Schema.String },
        });

        const tagItems = [
          { value: "launch", label: "Launch" },
          { value: "tips", label: "Tips" },
        ];

        const Harness = Html.component({
          name: "FormSelectionHarness",
          model: Schema.Struct({
            name: Schema.String,
            pressed: Schema.Boolean,
            modes: Schema.Array(Schema.String),
            plan: Schema.String,
            channels: Schema.Array(Schema.String),
            comboOpen: Schema.Boolean,
            comboValue: Schema.Array(Schema.String),
            comboQuery: Schema.String,
            autoOpen: Schema.Boolean,
            autoValue: Schema.String,
            submittedTitle: Schema.String,
          }),
          message: Msg,
        }).make({
          init: () => ({
            name: "",
            pressed: false,
            modes: ["bold"],
            plan: "starter",
            channels: ["ig"],
            comboOpen: true,
            comboValue: ["launch"],
            comboQuery: "",
            autoOpen: true,
            autoValue: "",
            submittedTitle: "",
          }),
          update: {
            SetName: ($, { value }) => $.evolve({ name: value }),
            SetPressed: ($, { pressed }) => $.evolve({ pressed }),
            SetModes: ($, { values }) => $.evolve({ modes: values }),
            SetPlan: ($, { value }) => $.evolve({ plan: value }),
            SetChannels: ($, { values }) => $.evolve({ channels: values }),
            SetComboOpen: ($, { open }) => $.evolve({ comboOpen: open }),
            SetComboValue: ($, { value }) => $.evolve({ comboValue: value }),
            SetComboQuery: ($, { query }) => $.evolve({ comboQuery: query }),
            SetAutoOpen: ($, { open }) => $.evolve({ autoOpen: open }),
            SetAutoValue: ($, { value }) => $.evolve({ autoValue: value }),
            Submitted: ($, { title }) => $.evolve({ submittedTitle: title }),
          },
          view: (h, model) =>
            Form(h, {
              key: "form",
              props: {},
              onEmit: {
                Submitted: ({ fields }) => Msg.Submitted({ title: fields["title"] ?? "" }),
              },
              view: (form) =>
                FormRoot(h, form).children(
                  Fieldset(h, {
                    key: "fs",
                    props: {},
                    view: (fs) =>
                      FieldsetRoot(h, fs).children(
                        FieldsetLegend(h, fs).children("Campaign details"),
                        Field(h, {
                          key: "name-field",
                          props: {
                            invalid: model.name.trim().length === 0,
                            filled: model.name.length > 0,
                            described: true,
                          },
                          view: (field) =>
                            FieldRoot(h, field).children(
                              FieldLabel(h, field).children("Title"),
                              Input(h, {
                                element: FieldControl(field, h.input).attr("name", "title"),
                                props: { value: model.name },
                                onUpdate: ({ value }) => Msg.SetName({ value }),
                              }),
                              FieldDescription(h, field).children("Short internal title"),
                              FieldError(h, field)?.children("Title is required"),
                            ),
                        }),
                        Textarea(h, {
                          label: "Campaign notes",
                          name: "notes",
                          rows: 3,
                        }),
                      ),
                  }),
                  Toggle(h, {
                    props: { pressed: model.pressed },
                    onToggle: ({ pressed }) => Msg.SetPressed({ pressed }),
                  }).children("Pin post"),
                  ToggleGroup(h, {
                    key: "tg",
                    props: {
                      value: model.modes,
                      multiple: true,
                      items: [{ value: "bold" }, { value: "italic" }],
                    },
                    onEmit: { Toggled: ({ value }) => Msg.SetModes({ values: value }) },
                    view: (tg) =>
                      ToggleGroupRoot(h, tg, { label: "Formatting" }).children(
                        ToggleGroupItem(h, tg, { value: "bold" }).children("Bold"),
                        ToggleGroupItem(h, tg, { value: "italic" }).children("Italic"),
                      ),
                  }),
                  Toolbar(h, {
                    key: "tb",
                    props: {
                      items: [{ value: "copy" }, { value: "docs" }, { value: "filter" }],
                      groups: [{ value: "actions" }],
                    },
                    view: (tb) =>
                      ToolbarRoot(h, tb, { label: "Editor actions" }).children(
                        ToolbarGroup(h, tb, { value: "actions" }).children(
                          ToolbarButton(h, tb, { value: "copy" }).children("Copy"),
                          ToolbarLink(h, tb, { value: "docs", href: "/docs" }).children("Docs"),
                        ),
                        ToolbarSeparator(h, tb),
                        ToolbarInput(h, tb, { value: "filter" }),
                      ),
                  }),
                  RadioGroup(h, {
                    key: "rg",
                    props: {
                      value: model.plan,
                      items: [{ value: "starter" }, { value: "pro" }],
                    },
                    onEmit: { Picked: ({ value }) => Msg.SetPlan({ value }) },
                    view: (rg) =>
                      RadioGroupRoot(h, rg, { label: "Plan tier" }).children(
                        RadioGroupItem(h, rg, { value: "starter", label: "Starter" }),
                        RadioGroupItem(h, rg, { value: "pro", label: "Pro" }),
                      ),
                  }),
                  CheckboxGroup(h, {
                    key: "cg",
                    props: { value: model.channels, allValues: ["ig", "li"] },
                    onEmit: { Updated: ({ value }) => Msg.SetChannels({ values: value }) },
                    view: (cg) =>
                      CheckboxGroupRoot(h, cg, { label: "Destinations" }).children(
                        Checkbox(h, {
                          key: "cb-ig",
                          props: { value: "ig" },
                          view: (cb) => CheckboxRoot(h, cb, { label: "Instagram" }),
                        }),
                        Checkbox(h, {
                          key: "cb-li",
                          props: { value: "li" },
                          view: (cb) => CheckboxRoot(h, cb, { label: "LinkedIn" }),
                        }),
                      ),
                  }),
                  Combobox(h, {
                    key: "combo",
                    props: {
                      open: model.comboOpen,
                      multiple: true,
                      value: model.comboValue,
                      inputValue: model.comboQuery,
                      items: tagItems,
                    },
                    onEmit: (event) => {
                      if (event._tag === "RequestedOpen") return Msg.SetComboOpen({ open: true });
                      if (event._tag === "RequestedClose") return Msg.SetComboOpen({ open: false });
                      if (event._tag === "RequestedInputValue")
                        return Msg.SetComboQuery({ query: event.inputValue });
                      if (event._tag === "Picked") {
                        const next = Array.isArray(event.value) ? event.value : [];
                        return Msg.SetComboValue({ value: next });
                      }
                      return undefined;
                    },
                    view: (combo) =>
                      h.div.attr("data-testid", "combo-box").children(
                        ComboboxChips(h, combo).children(
                          ...combo.selectedItems.map((item) =>
                            ComboboxChip(h, combo, {
                              value: item.value,
                              label: item.label,
                              removeLabel: `Remove ${item.label}`,
                            }),
                          ),
                        ),
                        ComboboxInputGroup(h, combo).children(
                          ComboboxInput(h, combo, { label: "Filter tags" }),
                          ComboboxActions(h).children(
                            ComboboxClear(h, combo),
                            ComboboxTrigger(h, combo),
                          ),
                        ),
                        combo.mounted
                          ? ComboboxPositioner(h, combo).children(
                              ComboboxPopup(h, combo).children(
                                ComboboxEmpty(h, combo).children("No tags"),
                                ComboboxList(h, combo).children(
                                  ...combo.items.map((item) =>
                                    ComboboxItem(h, combo, {
                                      value: item.value,
                                      label: item.label,
                                    }),
                                  ),
                                ),
                              ),
                            )
                          : undefined,
                      ),
                  }),
                  Autocomplete(h, {
                    key: "auto",
                    props: {
                      open: model.autoOpen,
                      value: model.autoValue,
                      items: tagItems,
                    },
                    onEmit: (event) => {
                      if (event._tag === "RequestedOpen") return Msg.SetAutoOpen({ open: true });
                      if (event._tag === "RequestedClose") return Msg.SetAutoOpen({ open: false });
                      if (event._tag === "Updated") return Msg.SetAutoValue({ value: event.value });
                      return undefined;
                    },
                    view: (auto) =>
                      h.div.children(
                        AutocompleteInputGroup(h, auto).children(
                          AutocompleteInput(h, auto, { label: "Quick suggest" }),
                          AutocompleteActions(h).children(
                            AutocompleteClear(h, auto),
                            AutocompleteTrigger(h, auto),
                          ),
                        ),
                        auto.mounted
                          ? AutocompletePositioner(h, auto).children(
                              AutocompletePopup(h, auto).children(
                                AutocompleteEmpty(h, auto).children("No matches"),
                                AutocompleteList(h, auto).children(
                                  ...auto.items.map((item) =>
                                    AutocompleteItem(h, auto, { value: item.value }).children(
                                      item.label,
                                    ),
                                  ),
                                ),
                              ),
                            )
                          : undefined,
                      ),
                  }),
                  Button(h, { props: { type: "submit" } }).children("Save form"),
                  h.span.attr("data-testid", "state-summary").children(
                    JSON.stringify({
                      pressed: model.pressed,
                      modes: model.modes,
                      plan: model.plan,
                      channels: model.channels,
                      comboValue: model.comboValue,
                      autoValue: model.autoValue,
                      submittedTitle: model.submittedTitle,
                    }),
                  ),
                ),
            }),
        });

        const play = yield* HtmlPlay.make(Harness, {});

        // Field shows error while empty and hides once filled
        yield* play.expect(Locator.text("Title is required")).toHaveCount(1);
        yield* play.type(HtmlLocator.role("textbox", { name: "Title" }), "Spring campaign");
        yield* play.expect(Locator.text("Title is required")).toHaveCount(0);

        // Uncontrolled Textarea does NOT set a controlled value prop that snaps back user input
        const notesNode = play.root.get(HtmlLocator.role("textbox", { name: "Campaign notes" }));
        expect(notesNode._tag).toBe("Element");
        if (notesNode._tag === "Element") {
          expect(notesNode.props["value"]).toBeUndefined();
        }

        // Toggle & ToggleGroup update pressed state
        yield* play.click(HtmlLocator.role("button", { name: "Pin post" }));
        yield* play.click(HtmlLocator.role("button", { name: "Italic" }));

        // RadioGroup switches active radio
        yield* play.click(HtmlLocator.role("radio", { name: "Pro" }));
        yield* play
          .expect(HtmlLocator.role("radio", { name: "Pro", checked: true }))
          .toHaveCount(1);

        // CheckboxGroup appends LinkedIn
        yield* play.click(HtmlLocator.role("checkbox", { name: "LinkedIn" }));

        // Combobox chip removal updates selected values, and clicking an option picks it
        yield* play.click(HtmlLocator.role("button", { name: "Remove Launch" }));
        yield* play.click(
          Locator.inside(Locator.testId("combo-box"), HtmlLocator.role("option", { name: "Tips" })),
        );

        // Autocomplete typing filters & updates value
        yield* play.type(HtmlLocator.role("combobox", { name: "Quick suggest" }), "Launch");

        // Toolbar landmark renders cleanly
        yield* play.expect(HtmlLocator.role("toolbar", { name: "Editor actions" })).toHaveCount(1);

        // Submit Form via DOM form submit event
        yield* play.submit(Locator.tag("form"));

        const summaryNode = play.root.get(Locator.attr("data-testid", "state-summary"));
        expect(summaryNode._tag).toBe("Element");
        if (summaryNode._tag === "Element") {
          const text = summaryNode.children
            .map((child) => (child._tag === "Text" ? child.text : ""))
            .join("");
          expect(JSON.parse(text)).toEqual({
            pressed: true,
            modes: ["bold", "italic"],
            plan: "pro",
            channels: ["ig", "li"],
            comboValue: ["tips"],
            autoValue: "Launch",
            submittedTitle: "Spring campaign",
          });
        }
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "drives Date/Time, Calendar, RangeCalendar, DatePicker, NumberField, OTPField, Progress, Meter, Slider, FileDrop, Rating, Stepper, Navigation, Virtual, and Display primitives",
    () =>
      Effect.gen(function* () {
        const anchorDate = DateTime.makeUnsafe("2026-06-15T00:00:00Z");
        const rangeEnd = DateTime.makeUnsafe("2026-06-18T00:00:00Z");

        const Msg = UiSchema.TaggedEnum({
          SetCount: { value: Schema.NullOr(Schema.Finite) },
          SetRating: { value: Schema.Finite },
          SetStep: { index: Schema.Finite },
          SetPage: { page: Schema.Finite },
          SetNavValue: { value: Schema.NullOr(Schema.String) },
          SetDate: { value: Schema.NullOr(Schema.String) },
          SetPickerOpen: { open: Schema.Boolean },
          SetPickerMonth: { monthIso: Schema.String },
          SetOtp: { value: Schema.String },
          SetSlider: { value: Schema.Finite },
        });

        const Harness = Html.component({
          name: "RichKitHarness",
          model: Schema.Struct({
            count: Schema.NullOr(Schema.Finite),
            rating: Schema.Finite,
            step: Schema.Finite,
            page: Schema.Finite,
            navValue: Schema.NullOr(Schema.String),
            pickedIso: Schema.NullOr(Schema.String),
            pickerOpen: Schema.Boolean,
            pickerMonthIso: Schema.String,
            otp: Schema.String,
            slider: Schema.Finite,
          }),
          message: Msg,
        }).make({
          init: () => ({
            count: 2,
            rating: 3,
            step: 1,
            page: 1,
            navValue: null,
            pickedIso: null,
            pickerOpen: false,
            pickerMonthIso: "2026-06-01T00:00:00Z",
            otp: "",
            slider: 40,
          }),
          update: {
            SetCount: ($, { value }) => $.evolve({ count: value }),
            SetRating: ($, { value }) => $.evolve({ rating: value }),
            SetStep: ($, { index }) => $.evolve({ step: index }),
            SetPage: ($, { page }) => $.evolve({ page }),
            SetNavValue: ($, { value }) => $.evolve({ navValue: value }),
            SetDate: ($, { value }) => $.evolve({ pickedIso: value }),
            SetPickerOpen: ($, { open }) => $.evolve({ pickerOpen: open }),
            SetPickerMonth: ($, { monthIso }) => $.evolve({ pickerMonthIso: monthIso }),
            SetOtp: ($, { value }) => $.evolve({ otp: value }),
            SetSlider: ($, { value }) => $.evolve({ slider: value }),
          },
          view: (h, model) =>
            DirectionProvider(h, {
              key: "dir",
              props: { direction: "ltr" },
              view: () =>
                h.div.children(
                  Alert(h, { variant: "danger" }).children(
                    h.div.children(
                      AlertTitle(h).children("Publish failed"),
                      AlertDescription(h).children("Reconnect your channel to retry."),
                    ),
                  ),
                  Breadcrumb(h).children(
                    BreadcrumbList(h).children(
                      BreadcrumbItem(h).children(
                        BreadcrumbLink(h, { href: "/studio/posts" }).children("Posts"),
                      ),
                      BreadcrumbSeparator(h),
                      BreadcrumbItem(h).children(BreadcrumbEllipsis(h)),
                      BreadcrumbSeparator(h),
                      BreadcrumbItem(h).children(BreadcrumbPage(h).children("Draft #42")),
                    ),
                  ),
                  ButtonGroup(h, { label: "View actions" }).children(
                    Button(h, { variant: "outline", size: "sm" }).children("Day"),
                    ButtonGroupSeparator(h),
                    Button(h, { variant: "outline", size: "sm" }).children("Week"),
                  ),
                  Card(h).children(
                    CardHeader(h).children(
                      h.div.children(
                        CardTitle(h).children("Monthly reach"),
                        CardDescription(h).children("Organic impressions"),
                      ),
                    ),
                    CardContent(h).children("12,480"),
                    CardFooter(h).children("Updated now"),
                  ),
                  ContextMenu(h, {
                    key: "ctx",
                    props: { open: false, items: [{ value: "dup", label: "Duplicate" }] },
                    view: (ctx) =>
                      h.div.children(
                        ContextMenuTrigger(h, ctx, { id: "row-ctx-1" }).children("Context target"),
                        ctx.mounted
                          ? ContextMenuPositioner(h, ctx).children(
                              ContextMenuPopup(h, ctx).children(
                                ContextMenuItem(h, ctx, { value: "dup" }).children("Duplicate"),
                              ),
                            )
                          : undefined,
                      ),
                  }),
                  Menubar(h, {
                    key: "mb",
                    props: {},
                    view: (mb) =>
                      MenubarRoot(h, mb, { label: "Workspace menu bar" }).children(
                        Menu(h, {
                          key: "mb-file",
                          props: { open: false, items: [{ value: "new", label: "New" }] },
                          view: (menu) =>
                            h.div.children(
                              MenuTrigger(h, menu).children("File"),
                              menu.mounted
                                ? MenuPositioner(h, menu).children(
                                    MenuPopup(h, menu).children(
                                      MenuItem(h, menu, { value: "new" }).children("New"),
                                    ),
                                  )
                                : undefined,
                            ),
                        }),
                      ),
                  }),
                  NavigationLinks(h, {
                    key: "nl",
                    props: {},
                    view: (nl) =>
                      NavigationLinksRoot(h, nl, { label: "Subnav" }).children(
                        NavigationLinksList(h, nl).children(
                          NavigationLinksItem(h, nl).children(
                            NavigationLinksLink(h, nl, {
                              href: "/studio/posts",
                              active: true,
                            }).children("All posts"),
                          ),
                        ),
                      ),
                  }),
                  NavigationMenu(h, {
                    key: "nm",
                    props: { value: model.navValue },
                    onEmit: (event) => {
                      if (event._tag === "RequestedOpen")
                        return Msg.SetNavValue({ value: event.value });
                      if (event._tag === "RequestedClose") return Msg.SetNavValue({ value: null });
                      return undefined;
                    },
                    view: (nm) =>
                      NavigationMenuRoot(h, nm, { label: "Product menu" }).children(
                        NavigationMenuList(h, nm).children(
                          NavigationMenuItem(h, nm).children(
                            NavigationMenuTrigger(h, nm, { value: "guides" }).children(
                              "Guides",
                              NavigationMenuChevron(h),
                            ),
                          ),
                        ),
                        NavigationMenuPortal(h, nm)?.children(
                          NavigationMenuPositioner(h, nm).children(
                            NavigationMenuPopup(h, nm).children(
                              NavigationMenuArrow(h, nm),
                              NavigationMenuViewport(h, nm).children(
                                NavigationMenuLink(h, nm, { href: "/docs" }).children("API docs"),
                              ),
                            ),
                          ),
                        ),
                      ),
                  }),
                  PreviewCard(h, {
                    key: "pc",
                    props: { open: false },
                    view: (pc) =>
                      h.div.children(
                        PreviewCardTrigger(h, pc, {
                          id: "handle-preview-1",
                          href: "/studio/channels",
                        }).children("@peal"),
                        PreviewCardPortal(h, pc)?.children(
                          PreviewCardPositioner(h, pc).children(
                            PreviewCardPopup(h, pc).children("Channel summary"),
                          ),
                        ),
                      ),
                  }),
                  ScrollArea(h, {
                    key: "sa",
                    props: {},
                    view: (sa) =>
                      ScrollAreaRoot(h, sa).children(
                        ScrollAreaViewport(h, sa).children(
                          ScrollAreaContent(h, sa).children("Scrollable content"),
                        ),
                        ScrollAreaScrollbar(h, sa, { orientation: "vertical", keepMounted: true }),
                        ScrollAreaScrollbar(h, sa, {
                          orientation: "horizontal",
                          keepMounted: true,
                        }),
                      ),
                  }),
                  Calendar(h, {
                    key: "cal",
                    props: {
                      value: anchorDate,
                      month: anchorDate,
                      today: anchorDate,
                    },
                    onEmit: {
                      Picked: ({ date }) => Msg.SetDate({ value: DateTime.formatIsoDateUtc(date) }),
                      RequestedMonth: () => undefined,
                    },
                    view: (cal) => {
                      const [month] = cal.months;
                      return CalendarRoot(h, cal)
                        .attr("data-testid", "single-cal")
                        .children(
                          CalendarNav(h).children(
                            CalendarPrevious(h, cal),
                            CalendarHeading(h, month),
                            CalendarNext(h, cal),
                          ),
                          CalendarMonthGrid(h, cal, month),
                        );
                    },
                  }),
                  RangeCalendar(h, {
                    key: "rcal",
                    props: {
                      value: { start: anchorDate, end: rangeEnd },
                      month: anchorDate,
                      today: anchorDate,
                    },
                    view: (rcal) => {
                      const [month] = rcal.months;
                      return RangeCalendarRoot(h, rcal).children(
                        RangeCalendarNav(h).children(RangeCalendarHeading(h, month)),
                        RangeCalendarMonthGrid(h, rcal, month),
                      );
                    },
                  }),
                  Field(h, {
                    key: "publish-date-field",
                    props: { filled: true },
                    view: (field) =>
                      FieldRoot(h, field).children(
                        FieldLabel(h, field).children("Publish date"),
                        DateField(h, {
                          key: "df",
                          props: { value: anchorDate },
                          view: (df) =>
                            DateFieldInput(h, df, {
                              element: FieldControl(field, h.input),
                            }),
                        }),
                      ),
                  }),
                  TimeField(h, {
                    key: "tf",
                    props: { value: null },
                    view: (tf) => TimeFieldInput(h, tf, { label: "Publish time" }),
                  }),
                  DatePicker(h, {
                    key: "dp",
                    props: {
                      open: model.pickerOpen,
                      value: anchorDate,
                      month: DateTime.makeUnsafe(model.pickerMonthIso),
                      today: anchorDate,
                    },
                    onEmit: (event) => {
                      if (event._tag === "RequestedOpen") return Msg.SetPickerOpen({ open: true });
                      if (event._tag === "RequestedClose")
                        return Msg.SetPickerOpen({ open: false });
                      if (event._tag === "RequestedMonth")
                        return Msg.SetPickerMonth({
                          monthIso: DateTime.formatIso(event.month),
                        });
                      return undefined;
                    },
                    view: (dp) =>
                      h.div.children(
                        DatePickerControl(h).children(
                          DatePickerInput(h, dp, { label: "Schedule date" }),
                          DatePickerTrigger(h, dp),
                        ),
                        dp.open
                          ? DatePickerPositioner(h, dp).children(
                              DatePickerPopup(h, dp, { label: "Schedule calendar" }).children(
                                DatePickerCalendar(h, dp),
                              ),
                            )
                          : undefined,
                      ),
                  }),
                  NumberField(h, {
                    key: "nf",
                    props: { value: model.count, min: 0, max: 10, step: 1 },
                    onEmit: (event) =>
                      event._tag === "Committed" || event._tag === "Updated"
                        ? Msg.SetCount({ value: event.value })
                        : undefined,
                    view: (nf) =>
                      NumberFieldRoot(h, nf).children(
                        NumberFieldGroup(h, nf).children(
                          NumberFieldDecrement(h, nf),
                          NumberFieldInput(h, nf, { label: "Retry count" }),
                          NumberFieldIncrement(h, nf),
                        ),
                      ),
                  }),
                  Field(h, {
                    key: "otp-field",
                    props: { invalid: false },
                    view: (field) =>
                      FieldRoot(h, field).children(
                        OTPField(h, {
                          key: "otp",
                          props: { length: 4, value: Redacted.make(model.otp) },
                          onEmit: (event) =>
                            event._tag === "Updated"
                              ? Msg.SetOtp({ value: Redacted.value(event.value) })
                              : undefined,
                          view: (otp) =>
                            OTPFieldRoot(h, otp, { label: "Verification code" }).children(
                              OTPFieldSlot(h, otp, {
                                index: 0,
                                element: FieldMember(field, h.input).attr(
                                  "data-testid",
                                  "otp-slot-0",
                                ),
                              }),
                              OTPFieldSlot(h, otp, { index: 1 }),
                              OTPFieldSeparator(h),
                              OTPFieldSlot(h, otp, { index: 2 }),
                              OTPFieldSlot(h, otp, { index: 3 }),
                            ),
                        }),
                      ),
                  }),
                  FileDrop(h, {
                    key: "fd",
                    props: { accept: ["image/*"] },
                    view: (fd) =>
                      FileDropRoot(h, fd).children(FileDropTrigger(h, fd).children("Upload media")),
                  }),
                  Meter(h, {
                    key: "meter",
                    props: { value: 75, min: 0, max: 100 },
                    view: (meter) =>
                      MeterRoot(h, meter).children(
                        MeterLabel(h, meter).children("Storage used"),
                        MeterValue(h, meter).children(meter.valueText),
                        MeterTrack(h, meter).children(MeterIndicator(h, meter)),
                      ),
                  }),
                  Progress(h, {
                    key: "progress",
                    props: { value: 100, min: 0, max: 100 },
                    view: (progress) =>
                      ProgressRoot(h, progress).children(
                        ProgressLabel(h, progress).children("Upload complete"),
                        ProgressValue(h, progress).children(progress.valueText ?? ""),
                        ProgressTrack(h, progress).children(ProgressIndicator(h, progress)),
                      ),
                  }),
                  Progress(h, {
                    key: "progress-indeterminate",
                    props: { value: null },
                    view: (progress) =>
                      ProgressRoot(h, progress).children(
                        ProgressLabel(h, progress).children("Preparing export"),
                        ProgressTrack(h, progress).children(ProgressIndicator(h, progress)),
                      ),
                  }),
                  Slider(h, {
                    key: "slider",
                    props: { value: model.slider, min: 0, max: 100, step: 5 },
                    onEmit: (event) =>
                      event._tag === "Moved" || event._tag === "Committed"
                        ? Msg.SetSlider({
                            value: Array.isArray(event.value)
                              ? (event.value[0] ?? 40)
                              : event.value,
                          })
                        : undefined,
                    view: (slider) =>
                      SliderRoot(h, slider, { label: "Image quality" }).children(
                        SliderValue(h, slider).children(`${String(model.slider)}%`),
                        SliderControl(h, slider).children(
                          SliderTrack(h, slider).children(
                            SliderIndicator(h, slider),
                            SliderThumb(h, slider, { label: "Quality thumb", name: "quality" }),
                          ),
                        ),
                      ),
                  }),
                  Rating(h, {
                    key: "draft-rating",
                    value: model.rating,
                    max: 5,
                    label: "Draft score",
                    onChange: (value) => Msg.SetRating({ value }),
                  }),
                  Rating(h, {
                    value: 4,
                    max: 5,
                    readOnly: true,
                    label: "4 out of 5 stars",
                  }),
                  Stepper(h, {
                    activeIndex: model.step,
                    onSelect: (index) => Msg.SetStep({ index }),
                    label: "Publish flow",
                    steps: [
                      { id: "draft", label: "Draft" },
                      { id: "review", label: "Review" },
                      { id: "publish", label: "Publish" },
                    ],
                  }),
                  Stepper(h, {
                    activeIndex: 0,
                    label: "Static status",
                    steps: [
                      { id: "queued", label: "Queued" },
                      { id: "sent", label: "Sent" },
                    ],
                  }),
                  Pagination(h).children(
                    PaginationContent(h).children(
                      PaginationItem(h).children(
                        PaginationPrevious(h, {
                          disabled: model.page <= 1,
                          onPress: Msg.SetPage({ page: model.page - 1 }),
                        }),
                      ),
                      PaginationItem(h).children(
                        PaginationButton(h, {
                          active: model.page === 1,
                          onPress: Msg.SetPage({ page: 1 }),
                        }).children("1"),
                      ),
                      PaginationItem(h).children(PaginationEllipsis(h)),
                      PaginationItem(h).children(
                        PaginationNext(h, {
                          onPress: Msg.SetPage({ page: model.page + 1 }),
                        }),
                      ),
                    ),
                  ),
                  TableContainer(h, { label: "Channels table" }).children(
                    Table(h).children(
                      TableCaption(h).children("Channel summary"),
                      TableHeader(h).children(
                        TableRow(h).children(TableHead(h).children("Channel")),
                      ),
                      TableBody(h).children(
                        TableRow(h).children(TableCell(h).children("Instagram")),
                      ),
                    ),
                  ),
                  Timeline(h).children(
                    TimelineItem(h).children(
                      TimelineRail(h, { tone: "success" }),
                      TimelineContent(h).children(
                        TimelineHeader(h).children(
                          TimelineTitle(h).children("Published"),
                          TimelineTime(h).children("09:00"),
                        ),
                        TimelineDescription(h).children("Live on Instagram"),
                      ),
                    ),
                  ),
                  Skeleton(h, { shape: "pill", class: "h-4 w-24" }),
                  Spinner(h, { label: "Syncing workspace" }),
                  VirtualList(h, {
                    key: "vl",
                    props: { count: 3, itemSize: 32, initialCount: 3, measure: false },
                    view: (vl) =>
                      VirtualListViewport(h, vl).children(
                        VirtualListContent(h, vl).children(
                          ...vl.items.map((index) =>
                            VirtualListItem(h, vl, { index }).children(`Row ${String(index)}`),
                          ),
                        ),
                      ),
                  }),
                  VirtualGrid(h, {
                    key: "vg",
                    props: {
                      rows: { count: 2, size: 32, initialCount: 2 },
                      columns: { count: 2, size: 80, initialCount: 2 },
                    },
                    view: (vg) =>
                      VirtualGridViewport(h, vg).children(
                        VirtualGridRoot(h, vg).children(
                          VirtualGridBody(h, vg).children(
                            ...vg.rows.map((rowIndex) =>
                              VirtualGridRow(h, vg, { index: rowIndex }).children(
                                ...vg.columns.map((colIndex) =>
                                  VirtualGridCell(h, vg, { index: colIndex }).children(
                                    `${String(rowIndex)}:${String(colIndex)}`,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                  }),
                  h.span.attr("data-testid", "rich-state").children(
                    JSON.stringify({
                      count: model.count,
                      rating: model.rating,
                      step: model.step,
                      page: model.page,
                      pickedIso: model.pickedIso,
                      pickerOpen: model.pickerOpen,
                      pickerMonth: model.pickerMonthIso.slice(0, 7),
                      otp: model.otp,
                      slider: model.slider,
                    }),
                  ),
                ),
            }),
        });

        const play = yield* HtmlPlay.make(Harness, {});

        // Verify semantic landmarks, roles & sr-only status text
        yield* play.expect(HtmlLocator.role("alert")).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("navigation", { name: "Breadcrumb" })).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("navigation", { name: "Pagination" })).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("navigation", { name: "Publish flow" })).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("region", { name: "Static status" })).toHaveCount(1);
        yield* play
          .expect(HtmlLocator.role("menubar", { name: "Workspace menu bar" }))
          .toHaveCount(1);
        yield* play.expect(HtmlLocator.role("meter")).toHaveCount(1);
        yield* play.expect(HtmlLocator.role("progressbar")).toHaveCount(2);
        yield* play.expect(Locator.attr("data-indeterminate", "")).toHaveCount(4);
        yield* play
          .expect(Locator.inside(HtmlLocator.role("status"), Locator.text("Syncing workspace")))
          .toHaveCount(1);
        yield* play.expect(HtmlLocator.role("img", { name: "4 out of 5 stars" })).toHaveCount(1);
        yield* play.expect(Locator.text("Row 2")).toHaveCount(1);
        yield* play.expect(Locator.text("1:1")).toHaveCount(1);

        // Calendar date picking emits Picked with ISO date
        yield* play.click(
          Locator.inside(
            Locator.testId("single-cal"),
            HtmlLocator.role("button", { name: /June 17, 2026/u }),
          ),
        );

        // DatePicker opens its calendar dialog with picker.root inside popup & navigates months without dismissing
        yield* play.click(HtmlLocator.role("button", { name: "Choose date" }));
        const pickerDialog = HtmlLocator.role("dialog", { name: "Schedule calendar" });
        yield* play.expect(pickerDialog).toHaveCount(1);
        yield* play.click(
          Locator.inside(pickerDialog, HtmlLocator.role("button", { name: /Next/u })),
        );
        yield* play.expect(pickerDialog).toHaveCount(1);

        // OTPField accepts digit input cleanly
        yield* play.type(Locator.testId("otp-slot-0"), "7");

        // NavigationMenu trigger opens its portal content
        yield* play.click(HtmlLocator.role("button", { name: "Guides" }));
        yield* play.expect(HtmlLocator.role("link", { name: "API docs" })).toHaveCount(1);

        // NumberField increment updates count (2 -> 3) via ArrowUp on spinbutton input
        yield* play.keydown(HtmlLocator.role("textbox", { name: "Retry count" }), "ArrowUp");

        // Slider adjusts on ArrowRight (40 -> 45)
        yield* play.keydown(HtmlLocator.role("slider", { name: "Quality thumb" }), "ArrowRight");

        // Interactive Rating uses roving tabindex (only active radio has tabindex="0") and advances via ArrowRight
        const star3 = play.root.get(HtmlLocator.role("radio", { name: "3 of 5" }));
        const star1 = play.root.get(HtmlLocator.role("radio", { name: "1 of 5" }));
        expect(star3._tag === "Element" && star3.attrs["tabindex"]).toBe("0");
        expect(star1._tag === "Element" && star1.attrs["tabindex"]).toBe("-1");
        yield* play.click(HtmlLocator.role("radio", { name: "4 of 5" }));
        yield* play.keydown(HtmlLocator.role("radio", { name: "4 of 5" }), "ArrowRight");

        // Stepper interactive selection (1 -> 2) marks active button aria-current="step"
        yield* play.click(HtmlLocator.role("button", { name: "Publish" }));
        const publishBtn = play.root.get(HtmlLocator.role("button", { name: "Publish" }));
        expect(publishBtn._tag === "Element" && publishBtn.attrs["aria-current"]).toBe("step");

        // Pagination Next button advances page (1 -> 2)
        yield* play.click(HtmlLocator.role("button", { name: "Next page" }));

        const richStateNode = play.root.get(Locator.attr("data-testid", "rich-state"));
        expect(richStateNode._tag).toBe("Element");
        if (richStateNode._tag === "Element") {
          const text = richStateNode.children
            .map((child) => (child._tag === "Text" ? child.text : ""))
            .join("");
          expect(JSON.parse(text)).toEqual({
            count: 3,
            rating: 5,
            step: 2,
            page: 2,
            pickedIso: "2026-06-17",
            pickerOpen: true,
            pickerMonth: "2026-07",
            otp: "7",
            slider: 45,
          });
        }

        // Positioning helper preserves explicit overrides and injects default padding
        expect(withPealPositioning()).toEqual({ collisionPadding: pealCollisionPadding });
        expect(withPealPositioning({ side: "top", collisionPadding: 16 })).toEqual({
          side: "top",
          collisionPadding: 16,
        });
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "preserves FieldControl and FieldMember attributes across Textarea, SliderThumb, CheckboxRoot, and SelectTrigger",
    () =>
      Effect.gen(function* () {
        const Harness = Html.component({
          name: "FieldPreservationHarness",
          model: Schema.Struct({}),
          message: Schema.Never,
        }).make({
          init: () => ({}),
          update: () => ({}),
          view: (h) =>
            h.div.children(
              Field(h, {
                key: "bio-field",
                props: { invalid: true, described: true },
                view: (field) =>
                  FieldRoot(h, field).children(
                    FieldLabel(h, field).children("Bio"),
                    Textarea(h, {
                      element: FieldControl(field, h.textarea).attr("name", "profile_bio"),
                    }),
                    FieldDescription(h, field).children("Short bio"),
                    FieldError(h, field)?.children("Bio is required"),
                  ),
              }),
              Field(h, {
                key: "slider-field",
                props: { invalid: true, described: true },
                view: (field) =>
                  FieldRoot(h, field).children(
                    FieldLabel(h, field).children("Threshold"),
                    Slider(h, {
                      key: "threshold-slider",
                      props: { value: 50, min: 0, max: 100 },
                      view: (slider) =>
                        SliderRoot(h, slider).children(
                          SliderControl(h, slider).children(
                            SliderTrack(h, slider).children(
                              SliderIndicator(h, slider),
                              SliderThumb(h, slider, {
                                input: FieldControl(field, h.input).attr("name", "custom_slider"),
                              }),
                            ),
                          ),
                        ),
                    }),
                  ),
              }),
              Field(h, {
                key: "terms-field",
                props: { invalid: true, described: true },
                view: (field) =>
                  FieldRoot(h, field).children(
                    FieldLabel(h, field).children("Accept terms"),
                    Checkbox(h, {
                      key: "terms-cb",
                      props: { checked: false },
                      view: (cb) =>
                        CheckboxRoot(h, cb, {
                          element: FieldControl(field, h.button),
                        }),
                    }),
                    FieldDescription(h, field).children("Required to publish"),
                  ),
              }),
              Field(h, {
                key: "locale-field",
                props: { invalid: true, described: true },
                view: (field) =>
                  FieldRoot(h, field).children(
                    FieldLabel(h, field).children("Locale"),
                    Select(h, {
                      key: "locale-select",
                      props: {
                        open: false,
                        value: "en",
                        items: [{ value: "en", label: "English" }],
                      },
                      view: (select) =>
                        SelectTrigger(h, select, {
                          element: FieldMember(field, h.button),
                        }),
                    }),
                    FieldDescription(h, field).children("Default posting language"),
                  ),
              }),
            ),
        });

        const play = yield* HtmlPlay.make(Harness, {});

        const bio = play.root.get(HtmlLocator.role("textbox", { name: "Bio" }));
        expect(bio._tag).toBe("Element");
        if (bio._tag === "Element") {
          expect(bio.attrs["aria-invalid"]).toBe("true");
          expect(bio.attrs["name"]).toBe("profile_bio");
          expect(bio.attrs["aria-describedby"]).toBeTruthy();
        }

        const slider = play.root.get(HtmlLocator.role("slider", { name: "Threshold" }));
        expect(slider._tag).toBe("Element");
        if (slider._tag === "Element") {
          expect(slider.attrs["aria-invalid"]).toBe("true");
          expect(slider.attrs["name"]).toBe("custom_slider");
        }

        const checkbox = play.root.get(HtmlLocator.role("checkbox", { name: "Accept terms" }));
        expect(checkbox._tag).toBe("Element");
        if (checkbox._tag === "Element") {
          expect(checkbox.attrs["aria-invalid"]).toBe("true");
          expect(checkbox.attrs["aria-describedby"]).toBeTruthy();
        }

        const selectTrigger = play.root.get(HtmlLocator.role("combobox"));
        expect(selectTrigger._tag).toBe("Element");
        if (selectTrigger._tag === "Element") {
          expect(selectTrigger.attrs["aria-invalid"]).toBe("true");
          expect(selectTrigger.attrs["aria-describedby"]).toBeTruthy();
        }
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "drives field-variant SelectTrigger, ToggleSwitchRow, disabled Textarea gating, and non-live Alert role='none'",
    () =>
      Effect.gen(function* () {
        const Msg = UiSchema.TaggedEnum({
          SetOpen: { open: Schema.Boolean },
          SetRole: { value: Schema.String },
          ToggledActive: {},
          ToggledDisabled: {},
          UpdatedLockedNotes: { value: Schema.String },
        });

        const Harness = Html.component({
          name: "SelectAndSwitchRowHarness",
          model: Schema.Struct({
            open: Schema.Boolean,
            role: Schema.String,
            active: Schema.Boolean,
            disabledToggleCount: Schema.Finite,
            lockedNotes: Schema.String,
          }),
          message: Msg,
        }).make({
          init: () => ({
            open: false,
            role: "editor",
            active: false,
            disabledToggleCount: 0,
            lockedNotes: "Initial note",
          }),
          update: {
            SetOpen: ($, { open }) => $.evolve({ open }),
            SetRole: ($, { value }) => $.evolve({ role: value, open: false }),
            ToggledActive: ($) => $.evolve({ active: !$.model.active }),
            ToggledDisabled: ($) =>
              $.evolve({ disabledToggleCount: $.model.disabledToggleCount + 1 }),
            UpdatedLockedNotes: ($, { value }) => $.evolve({ lockedNotes: value }),
          },
          view: (h, model) =>
            h.div.children(
              Select(h, {
                key: "role-select",
                props: {
                  id: "role-field-select",
                  open: model.open,
                  value: model.role,
                  items: [
                    { value: "editor", label: "Editor" },
                    { value: "admin", label: "Admin" },
                  ],
                },
                onEmit: (event) => {
                  if (event._tag === "RequestedOpen") return Msg.SetOpen({ open: true });
                  if (event._tag === "RequestedClose") return Msg.SetOpen({ open: false });
                  if (event._tag === "Picked" && typeof event.value === "string") {
                    return Msg.SetRole({ value: event.value });
                  }
                  return undefined;
                },
                view: (select) =>
                  h.div.children(
                    SelectLabel(h, select).children("Member role"),
                    SelectTrigger(h, select, {
                      variant: "field",
                      size: "default",
                    }),
                    select.mounted
                      ? SelectPositioner(h, select).children(
                          SelectPopup(h, select).children(
                            SelectItem(h, select, { value: "editor", label: "Editor" }),
                            SelectItem(h, select, { value: "admin", label: "Admin" }),
                          ),
                        )
                      : undefined,
                  ),
              }),
              ToggleSwitchRow(h, {
                id: "two-step-switch",
                label: "Require two-step",
                hint: "Members must verify sign-in.",
                checked: model.active,
                variant: "row",
                onToggle: Msg.ToggledActive(),
              }),
              ToggleSwitchRow(h, {
                id: "locked-switch",
                label: "Locked option",
                checked: false,
                disabled: true,
                onToggle: Msg.ToggledDisabled(),
              }),
              Textarea(h, {
                label: "Locked notes",
                value: model.lockedNotes,
                disabled: true,
                onUpdate: ({ value }) => Msg.UpdatedLockedNotes({ value }),
              }),
              Alert(h, { variant: "info", role: "none" })
                .attr("data-testid", "secret-box")
                .children(
                  h.span.attrs({ role: "status" }).children("Copy your secret now."),
                  h.code.children("secret_synthetic_token"),
                ),
              h.span
                .attr("data-testid", "disabled-count")
                .children(String(model.disabledToggleCount)),
              h.span.attr("data-testid", "locked-notes").children(model.lockedNotes),
            ),
        });

        const play = yield* HtmlPlay.make(Harness, {});

        // Field-variant Select exposes explicit id via props, links SelectLabel via aria-labelledby, focuses trigger on label click, and updates on pick
        const combo = HtmlLocator.role("combobox", { name: "Member role" });
        yield* play.expect(combo).toHaveAttribute("id", "role-field-select");
        yield* play.click(Locator.text("Member role"));
        yield* play.expect(combo).toBeFocused();
        yield* play.click(combo);
        yield* play.click(HtmlLocator.role("option", { name: "Admin" }));
        yield* play.expect(combo).toHaveText(/Admin/u);

        // ToggleSwitchRow renders real Switch with aria-labelledby + aria-describedby hint (no duplicate aria-label) and toggles state
        const activeSwitch = HtmlLocator.role("switch", { name: "Require two-step" });
        yield* play.expect(activeSwitch).toHaveAttributes({
          id: "two-step-switch",
          "aria-checked": "false",
          "aria-labelledby": "two-step-switch-label",
          "aria-describedby": "two-step-switch-hint",
          "aria-label": false,
        });
        yield* play.click(activeSwitch);
        yield* play.expect(activeSwitch).toHaveAttribute("aria-checked", "true");

        // Disabled ToggleSwitchRow sets native disabled + data-disabled and rejects clicks
        const lockedSwitch = HtmlLocator.role("switch", { name: "Locked option" });
        yield* play.expect(lockedSwitch).toHaveAttributes({
          disabled: "",
          "data-disabled": "",
        });
        const disabledClick = yield* Effect.exit(play.click(lockedSwitch));
        expect(Exit.isFailure(disabledClick)).toBe(true);
        yield* play.expect(Locator.testId("disabled-count")).toHaveText("0");

        // Disabled Textarea sets native disabled + data-disabled and omits input handler (matching Input)
        const lockedTextarea = HtmlLocator.role("textbox", { name: "Locked notes" });
        yield* play.expect(lockedTextarea).toHaveAttributes({
          disabled: "",
          "data-disabled": "",
        });
        const disabledType = yield* Effect.exit(play.type(lockedTextarea, "Mutated"));
        expect(Exit.isFailure(disabledType)).toBe(true);
        yield* play.expect(Locator.testId("locked-notes")).toHaveText("Initial note");

        // Alert with role="none" omits live-region role on the outer box so secret tokens stay outside role="status"
        yield* play.expect(Locator.testId("secret-box")).toHaveAttribute("role", false);
        yield* play.expect(HtmlLocator.role("status")).toHaveText("Copy your secret now.");
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it.effect(
    "keys AlertBanner so mounting and dismissing errors never remounts trailing unkeyed sibling subtrees",
    () =>
      Effect.gen(function* () {
        let childInits = 0;

        const ChildMsg = UiSchema.TaggedEnum({
          UpdatedDraft: { value: Schema.String },
        });
        const StatefulChild = Html.component({
          name: "StatefulDraftChild",
          model: Schema.Struct({ draft: Schema.String }),
          message: ChildMsg,
        }).make({
          init: () => {
            childInits += 1;
            return { draft: "" };
          },
          update: {
            UpdatedDraft: ($, { value }) => $.evolve({ draft: value }),
          },
          view: (h, model) =>
            Input(h, {
              element: h.input.attr("aria-label", "Unsaved draft"),
              props: { value: model.draft },
              onUpdate: ({ value }) => ChildMsg.UpdatedDraft({ value }),
            }),
        });

        const ParentMsg = UiSchema.TaggedEnum({
          ShowError: {},
          DismissError: {},
        });
        const Parent = Html.component({
          name: "AlertBannerSiblingHarness",
          model: Schema.Struct({ error: Schema.NullOr(Schema.String) }),
          message: ParentMsg,
        }).make({
          init: () => ({ error: null }),
          update: {
            ShowError: ($) => $.evolve({ error: "Save failed." }),
            DismissError: ($) => $.evolve({ error: null }),
          },
          view: (h, model) =>
            h.div.children(
              Button(h, { onPress: ParentMsg.ShowError() }).children("Trigger error"),
              AlertBanner(h, {
                message: model.error,
                onDismiss: ParentMsg.DismissError(),
              }),
              // Deliberately unkeyed sibling <div> matching screen body layouts
              h.div.children(StatefulChild(h, { key: "draft-child" })),
            ),
        });

        const play = yield* HtmlPlay.make(Parent, {});
        const draftInput = HtmlLocator.role("textbox", { name: "Unsaved draft" });
        yield* play.type(draftInput, "Keep this draft");
        expect(childInits).toBe(1);

        // Showing AlertBanner must not remount the trailing unkeyed <div> or wipe unsaved child state
        yield* play.click(HtmlLocator.role("button", { name: "Trigger error" }));
        yield* play.expect(HtmlLocator.role("alert")).toHaveText("Save failed.");
        yield* play.expect(draftInput).toHaveValue("Keep this draft");
        expect(childInits).toBe(1);

        // Dismissing AlertBanner must likewise preserve the trailing subtree
        yield* play.click(HtmlLocator.role("button", { name: "Dismiss error" }));
        yield* play.expect(HtmlLocator.role("alert")).toHaveCount(0);
        yield* play.expect(draftInput).toHaveValue("Keep this draft");
        expect(childInits).toBe(1);
      }).pipe(Effect.provide(TestHost.layer())),
  );

  it("enforces #ui/* ownership boundary across packages/peal-web/src (zero direct effect/ui/kit or raw select/textarea/table/switch)", () => {
    const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src");
    const uiDir = path.join(srcRoot, "ui");
    const violations: Array<string> = [];

    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fullPath = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (fullPath === uiDir) continue;
          walk(fullPath);
        } else if (entry.isFile() && entry.name.endsWith(".ts")) {
          const rel = path.relative(srcRoot, fullPath);
          const content = fs.readFileSync(fullPath, "utf8");
          if (/["']effect\/ui\/kit(?:\/[^"']*)?["']/u.test(content)) {
            violations.push(`${rel}: direct reference to "effect/ui/kit" (use #ui/* instead)`);
          }
          if (
            /\bh\.(select|option|optgroup|textarea|table|thead|tbody|tfoot|tr|th|td|caption)\b/u.test(
              content,
            ) ||
            /\bh\.el\(\s*["'](select|option|optgroup|textarea|table|thead|tbody|tfoot|tr|th|td|caption)["']/u.test(
              content,
            )
          ) {
            violations.push(`${rel}: raw select/textarea/table element (use #ui/* instead)`);
          }
          if (
            /["']?role["']?\s*:\s*["']switch["']/u.test(content) ||
            /\.attr\(\s*["']role["']\s*,\s*["']switch["']/u.test(content)
          ) {
            violations.push(
              `${rel}: hand-rolled role="switch" (use #ui/switch or ToggleSwitchRow)`,
            );
          }
        }
      }
    };

    walk(srcRoot);
    expect(violations).toEqual([]);
  });
});
