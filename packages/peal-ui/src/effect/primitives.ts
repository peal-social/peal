import { Schema } from "effect";
import type { ByteSize } from "effect";
import type { Renderer, View } from "effect/ui";
import type { Html } from "effect/ui/html";
import {
  Avatar,
  Button,
  Checkbox,
  Field,
  Fieldset,
  FileDrop,
  Form,
  Input,
  Progress,
  RadioGroup,
  ScrollArea,
  Separator,
  Slider,
  Switch,
} from "effect/ui/kit";
import { Monitor, Moon, Search, Sun, Upload } from "lucide";
import type { IconNode } from "lucide";
import type { ThemePreference } from "../lib/theme";
import { cx } from "./cx";
import { icon } from "./icon";
import {
  segmentedCompactItemClass,
  segmentedItemClass,
  segmentedListClass,
} from "./primitives/toggle";

// ---------------------------------------------------------------------------
// Button & LinkButton
// ---------------------------------------------------------------------------

type ButtonVariant =
  | "brand"
  | "default"
  | "destructive"
  | "destructive-solid"
  | "ghost"
  | "link"
  | "outline"
  | "secondary";

type ButtonSize =
  | "2xs"
  | "default"
  | "icon"
  | "icon-lg"
  | "icon-sm"
  | "icon-xs"
  | "inline"
  | "lg"
  | "sm"
  | "xl"
  | "xs";

type ButtonCorners = "default" | "round";

// DESIGN.md, Form controls: the radius and weight live with the size, since
// cx() concatenates and the inline size needs its own (8px, weight 450).
const buttonBaseClass =
  "group/button focus-visible:ring-brand-focus aria-invalid:border-destructive aria-invalid:ring-destructive/20 inline-flex shrink-0 cursor-pointer items-center justify-center bg-clip-padding whitespace-nowrap transition-[background-color,border-color,color,opacity,box-shadow] duration-(--speed-control-fade) ease-control outline-none select-none focus-visible:ring-1 active:not-aria-[haspopup]:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 data-[disabled]:pointer-events-none data-[disabled]:opacity-50 aria-invalid:ring-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5";

// The pressed look of a toggle button (aria-pressed="true", or data-pressed):
// the --control-pressed tint, the pressed ring and --foreground text. It comes
// after hover in the compiled CSS, so it holds under the pointer.
const buttonPressedClass =
  "aria-pressed:bg-control-pressed aria-pressed:text-foreground aria-pressed:shadow-control-ring-pressed data-[pressed]:bg-control-pressed data-[pressed]:text-foreground data-[pressed]:shadow-control-ring-pressed";

// Secondary and outline share one look: transparent, so the button takes the
// surface it sits on (a card, a popover, a dialog), with its edge a 1px ring
// drawn as a shadow over the panel shadow; hover lays the --control-hover tint
// on that surface and pressing or opening strengthens the ring.
const buttonRingClass = cx(
  "bg-transparent text-ink-muted shadow-control-ring hover:bg-control-hover hover:text-foreground active:shadow-control-ring-pressed aria-expanded:bg-control-hover aria-expanded:text-foreground aria-expanded:shadow-control-ring-pressed",
  buttonPressedClass,
);

const buttonVariantClasses: Readonly<Record<ButtonVariant, string>> = {
  brand:
    "bg-brand text-white shadow-panel hover:bg-brand-hover active:bg-brand-pressed focus-visible:ring-offset-1 focus-visible:ring-offset-canvas",
  default:
    "bg-primary text-primary-foreground shadow-button hover:bg-primary/88 focus-visible:ring-offset-1 focus-visible:ring-offset-canvas",
  destructive:
    "hairline border-destructive/35 bg-destructive-tint text-destructive-text hover:bg-destructive/15 focus-visible:border-destructive/50 focus-visible:ring-destructive",
  // The answer of a destructive confirmation: a --destructive fill, white text.
  "destructive-solid":
    "bg-destructive text-white shadow-panel hover:bg-destructive-hover focus-visible:ring-offset-1 focus-visible:ring-offset-canvas",
  ghost: cx(
    "text-ink-tertiary hover:bg-control-hover hover:text-foreground aria-expanded:bg-control-hover aria-expanded:text-foreground",
    buttonPressedClass,
  ),
  link: "text-brand-text underline-offset-4 hover:underline",
  outline: buttonRingClass,
  secondary: buttonRingClass,
};

// Sizes sm and xs are the 28px toolbar size: 10px of padding, 8px before a
// leading icon.
const buttonToolbarSizeClass =
  "h-7 gap-1 rounded-full px-2.5 text-ui-xs font-medium has-[>svg:first-child]:pl-2 [&_svg:not([class*='size-'])]:size-3.5";

const buttonSizeClasses: Readonly<Record<ButtonSize, string>> = {
  // A row's action (formControlPx.rowButton): 24px, 8px of padding, 6px
  // before its 12px leading icon.
  "2xs":
    "h-6 gap-1 rounded-full px-2 text-ui-xs font-medium has-[>svg:first-child]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
  default: "h-8 gap-1 rounded-full px-3 text-ui font-medium",
  icon: "size-8 rounded-full font-medium",
  "icon-lg": "size-9.5 rounded-full font-medium",
  "icon-sm": "size-7 rounded-full font-medium",
  "icon-xs": "size-7 rounded-full font-medium",
  inline: "gap-1 rounded-lg px-1 py-0.25 text-ui-xs font-normal",
  lg: "h-9.5 gap-1.5 rounded-full px-4 text-ui font-medium",
  sm: buttonToolbarSizeClass,
  // The signed-out pages' 44px pill (DESIGN.md, Signed-out pages).
  xl: "h-11 gap-1.5 rounded-full px-4.5 text-ui font-medium",
  xs: buttonToolbarSizeClass,
};

const buttonClasses = (
  variant: ButtonVariant = "default",
  size: ButtonSize = "default",
  extra?: string,
  corners: ButtonCorners = "default",
): string =>
  cx(
    buttonBaseClass,
    buttonVariantClasses[variant],
    buttonSizeClasses[size],
    corners === "round" && "rounded-full",
    extra,
  );

const uiButton = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly variant?: ButtonVariant;
    readonly size?: ButtonSize;
    readonly corners?: ButtonCorners;
    readonly className?: string;
    readonly type?: "button" | "reset" | "submit";
    readonly disabled?: boolean;
    readonly focusableWhenDisabled?: boolean;
    readonly onPress?: Msg;
    readonly ariaLabel?: string;
    readonly title?: string;
    /**
     * A toggle button's state: sets `aria-pressed` and the pressed look
     * (secondary, outline and ghost). Keep one variant and one label for both
     * states; the pressed look, not a variant switch, shows the state.
     */
    readonly pressed?: boolean;
  } = {},
) => {
  const btn = Button(h, {
    onPress: options.onPress,
    props: {
      disabled: options.disabled,
      focusableWhenDisabled: options.focusableWhenDisabled,
      type: options.type ?? "button",
    },
  })
    .attrs({
      "data-size": options.size ?? "default",
      "data-slot": "button",
      "data-variant": options.variant ?? "default",
    })
    .class(buttonClasses(options.variant, options.size, options.className, options.corners));

  const withPressed =
    options.pressed === undefined
      ? btn
      : btn.attr("aria-pressed", options.pressed ? "true" : "false");

  const withLabel =
    options.ariaLabel === undefined
      ? withPressed
      : withPressed.attr("aria-label", options.ariaLabel);

  return options.title === undefined ? withLabel : withLabel.attr("title", options.title);
};

const uiLinkButton = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly href: string;
    readonly variant?: ButtonVariant;
    readonly size?: ButtonSize;
    readonly corners?: ButtonCorners;
    readonly className?: string;
    readonly ariaLabel?: string;
    readonly target?: string;
    readonly rel?: string;
  },
) => {
  let link = h.a
    .attrs({
      "data-size": options.size ?? "default",
      "data-slot": "button",
      "data-variant": options.variant ?? "default",
    })
    .attr("href", options.href)
    .class(buttonClasses(options.variant, options.size, options.className, options.corners));

  if (options.ariaLabel !== undefined) {
    link = link.attr("aria-label", options.ariaLabel);
  }

  if (options.target !== undefined) {
    link = link.attr("target", options.target);
  }

  if (options.rel !== undefined) {
    link = link.attr("rel", options.rel);
  }

  return link;
};

// ---------------------------------------------------------------------------
// Input, Textarea, Label, Field, Fieldset, Form
// ---------------------------------------------------------------------------

// DESIGN.md, Form controls: a 1px --input border on a transparent fill (the
// field takes the surface it sits on), the border one step stronger
// (--input-hover) under the pointer and while focused, and a 1px --brand-focus
// outline laid over the border on focus. An invalid field has a --destructive
// border, kept under the pointer and under the focus outline: the invalid rule
// sets the border only, so the focus outline always wins. A read-only field
// looks like one at rest and ignores the pointer. The border fades over 150ms
// on plain ease.
// The surface's states, apart from the border's colour at rest.
// A field's states without its fill: the text field and the search field sit
// on a transparent fill, the raised search field on --surface-1.
const fieldStateCoreClasses =
  "border text-foreground placeholder:text-muted-foreground transition-[border-color] duration-(--speed-control-fade) ease-control hover:not-[[readonly]]:border-input-hover focus-visible:border-input-hover focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-brand-focus aria-invalid:border-destructive data-[invalid]:border-destructive disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 data-[disabled]:opacity-50";

const fieldStateClasses = cx("bg-transparent", fieldStateCoreClasses);

const fieldSurfaceClasses = cx("border-input", fieldStateClasses);

// The box's radius and vertical padding come with its size, since cx()
// concatenates.
const inputShellClasses = cx(
  fieldSurfaceClasses,
  "w-full min-w-0 px-3 text-ui font-[400] file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-ui file:font-medium",
);

const inputBaseClasses = cx(inputShellClasses, "rounded-lg py-1.5");

// The signed-out pages' field (DESIGN.md, Signed-out pages): 44px tall, a
// 10px radius, padding 0 12px.
const inputLargeClasses = cx(inputShellClasses, "h-11 rounded-card py-0");

const inputPlainClasses =
  "w-full min-w-0 border-0 bg-transparent text-foreground placeholder:text-ink-tertiary outline-none disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50";

const inputClasses = cx(inputBaseClasses, "h-8");

const textareaClasses = cx(
  fieldSurfaceClasses,
  "flex field-sizing-content min-h-20 w-full rounded-lg px-3 py-1.5 text-ui font-[400]",
);

const textareaPlainClasses =
  "flex field-sizing-content w-full border-0 bg-transparent text-foreground placeholder:text-ink-tertiary outline-none disabled:cursor-not-allowed disabled:opacity-50";

// A native select is a form field: the text input's box.
const selectClasses = cx(fieldSurfaceClasses, "h-8 w-full rounded-lg px-3 text-ui font-[400]");

// The search field (DESIGN.md, Form controls): a 28px pill, padding 6 25 6 32,
// its 14px icon 12px from the start.
const searchFieldClasses = cx(
  fieldSurfaceClasses,
  "h-7 w-full min-w-0 rounded-full py-1.5 pr-6.25 pl-8 text-ui font-[400] [&::-webkit-search-cancel-button]:cursor-pointer",
);

// The raised search field, the settings sidebar's (DESIGN.md, Form controls):
// the 28px pill on --surface-1 with a 1px --hairline border and the panel
// shadow, so it stands off the rail's canvas; the text field's states.
const searchFieldRaisedClasses = cx(
  "border-hairline bg-surface-1 shadow-panel",
  fieldStateCoreClasses,
  "h-7 w-full min-w-0 rounded-full py-1.5 pr-6.25 pl-8 text-ui font-[400] [&::-webkit-search-cancel-button]:cursor-pointer",
);

// The large search field, the keyboard shortcuts sheet's (DESIGN.md, Dialogs:
// Keyboard shortcuts sheet): a 44px pill, padding 12 25 12 36, small text at
// weight 500, its border --input-hover at rest, its 16px icon 12px from the
// start.
const searchFieldLargeClasses = cx(
  "border-input-hover",
  fieldStateClasses,
  "h-11 w-full min-w-0 rounded-full py-3 pr-6.25 pl-9 text-ui font-medium [&::-webkit-search-cancel-button]:cursor-pointer",
);

// The catalogue search field (DESIGN.md, Form controls; catalogPagePx.search):
// a 44px pill across a catalogue's column, its border --hairline at rest,
// regular text at weight 400, its 16px icon 12px from the start.
const searchFieldCatalogClasses = cx(
  "border-hairline",
  fieldStateClasses,
  "h-11 w-full min-w-0 rounded-full py-3 pr-6.25 pl-9 text-ui-lg font-[400] [&::-webkit-search-cancel-button]:cursor-pointer",
);

const labelClasses =
  "flex items-center gap-2 text-ui leading-none font-medium text-foreground select-none peer-disabled:cursor-not-allowed peer-disabled:opacity-50";

// The signed-out pages' label (DESIGN.md, Signed-out pages): mini at weight
// 500 in --ink-muted, above a 44px field.
const labelLargeClasses =
  "flex items-center gap-2 text-ui-xs font-medium text-ink-muted select-none peer-disabled:cursor-not-allowed peer-disabled:opacity-50";

const inputSizeClasses: Readonly<Record<"default" | "sm" | "xs", string>> = {
  default: "h-8",
  sm: "h-7.5",
  xs: "h-7",
};

const uiInput = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly value: string;
    readonly onUpdate: (value: string) => Msg;
    readonly disabled?: boolean;
    readonly required?: boolean;
    readonly autoFocus?: boolean;
    readonly type?: string;
    readonly placeholder?: string;
    readonly name?: string;
    readonly id?: string;
    readonly ariaLabel?: string;
    readonly invalid?: boolean;
    readonly readOnly?: boolean;
    readonly autocomplete?: string;
    readonly inputMode?: string;
    readonly min?: string;
    readonly max?: string;
    readonly step?: string;
    readonly minLength?: number;
    readonly maxLength?: number;
    readonly className?: string;
    /** `large`: the signed-out pages' 44px field. */
    readonly size?: "default" | "large" | "sm" | "xs";
    readonly variant?: "default" | "plain";
  },
) => {
  const isPlain = options.variant === "plain";
  const isLarge = !isPlain && options.size === "large";
  const heightClass =
    isPlain || options.size === "large" ? undefined : inputSizeClasses[options.size ?? "default"];

  let el = Input(h, {
    onUpdate: ({ value }) => options.onUpdate(value),
    props: {
      disabled: options.disabled,
      value: options.value,
    },
  })
    .attr("data-slot", "input")
    .class(
      cx(
        isPlain ? inputPlainClasses : isLarge ? inputLargeClasses : inputBaseClasses,
        heightClass,
        options.className,
      ),
    );

  if (options.autoFocus === true) {
    el = el.attr("autofocus", "");
  }

  if (options.type !== undefined) {
    el = el.attr("type", options.type);
  }

  if (options.placeholder !== undefined) {
    el = el.attr("placeholder", options.placeholder);
  }

  if (options.name !== undefined) {
    el = el.attr("name", options.name);
  }

  if (options.id !== undefined) {
    el = el.attr("id", options.id);
  }

  if (options.ariaLabel !== undefined) {
    el = el.attr("aria-label", options.ariaLabel);
  }

  if (options.invalid === true) {
    el = el.attr("aria-invalid", "true");
  }

  if (options.required === true) {
    el = el.attr("required", "");
  }

  if (options.readOnly === true) {
    el = el.attr("readonly", "");
  }

  if (options.autocomplete !== undefined) {
    el = el.attr("autocomplete", options.autocomplete);
  }

  if (options.inputMode !== undefined) {
    el = el.attr("inputmode", options.inputMode);
  }

  if (options.min !== undefined) {
    el = el.attr("min", options.min);
  }

  if (options.max !== undefined) {
    el = el.attr("max", options.max);
  }

  if (options.step !== undefined) {
    el = el.attr("step", options.step);
  }

  if (options.minLength !== undefined) {
    el = el.attr("minlength", String(options.minLength));
  }

  if (options.maxLength !== undefined) {
    el = el.attr("maxlength", String(options.maxLength));
  }

  return el;
};

/**
 * The search field (DESIGN.md, Form controls): a 28px pill with a 14px search
 * icon inside, at the start. `size: "large"` is the keyboard shortcuts
 * sheet's 44px field, `size: "catalog"` a catalogue page's 44px field,
 * `size: "raised"` the settings sidebar's, on `--surface-1` with the panel
 * shadow. `className` sizes the field (its wrapper). With `clearOnEscape`,
 * Escape in a field with text empties it (not while an input method
 * composes, where Escape cancels the composition) and cancels the key, which
 * the workspace's key listeners honour (`defaultPrevented`); in an empty
 * field Escape does what it does elsewhere. It is named by `ariaLabel`, or,
 * with none, by a visible `<label for>` its `id` names.
 */
const uiSearchField = <Msg>(
  h: Html.H<Msg>,
  options: (
    | { readonly ariaLabel: string; readonly id?: string }
    | { readonly ariaLabel?: undefined; readonly id: string }
  ) & {
    readonly value: string;
    readonly onUpdate: (value: string) => Msg;
    readonly placeholder?: string;
    readonly name?: string;
    readonly maxLength?: number;
    readonly disabled?: boolean;
    readonly size?: "default" | "large" | "catalog" | "raised";
    readonly clearOnEscape?: boolean;
    readonly className?: string;
    /** The input, for moving focus to it (after clearing the search). */
    readonly ref?: Renderer.Ref<HTMLInputElement>;
  },
) => {
  const large = options.size === "large" || options.size === "catalog";

  let input = Input(h, {
    onUpdate: ({ value }) => options.onUpdate(value),
    props: {
      disabled: options.disabled,
      value: options.value,
    },
  })
    .attrs({
      ...(options.ariaLabel === undefined ? {} : { "aria-label": options.ariaLabel }),
      "data-slot": "input",
      type: "search",
    })
    .class(
      options.size === "catalog"
        ? searchFieldCatalogClasses
        : large
          ? searchFieldLargeClasses
          : options.size === "raised"
            ? searchFieldRaisedClasses
            : searchFieldClasses,
    );

  if (options.clearOnEscape === true) {
    input = input.on(
      "keydown",
      ({ composing, key }) =>
        key === "Escape" && !composing && options.value !== "" ? options.onUpdate("") : undefined,
      { preventDefault: true },
    );
  }

  if (options.placeholder !== undefined) {
    input = input.attr("placeholder", options.placeholder);
  }

  if (options.name !== undefined) {
    input = input.attr("name", options.name);
  }

  if (options.id !== undefined) {
    input = input.attr("id", options.id);
  }

  if (options.maxLength !== undefined) {
    input = input.attr("maxlength", String(options.maxLength));
  }

  if (options.ref !== undefined) {
    input = input.ref(options.ref);
  }

  return h.div
    .attr("data-slot", "search-field")
    .class(cx("relative flex min-w-0 items-center", options.className))
    .children(
      icon(
        h,
        Search,
        cx(
          "pointer-events-none absolute left-3 text-ink-tertiary",
          large ? "size-4" : "size-3.5",
          options.disabled === true && "opacity-50",
        ),
      ),
      input,
    );
};

const uiTextarea = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly value: string;
    readonly onUpdate: (value: string) => Msg;
    readonly disabled?: boolean;
    readonly required?: boolean;
    readonly autoFocus?: boolean;
    readonly placeholder?: string;
    readonly name?: string;
    readonly id?: string;
    readonly rows?: number;
    readonly ariaLabel?: string;
    readonly invalid?: boolean;
    readonly readOnly?: boolean;
    readonly variant?: "default" | "plain";
    readonly className?: string;
  },
) => {
  const isPlain = options.variant === "plain";

  let el = h.textarea
    .attr("data-slot", "textarea")
    .class(cx(isPlain ? textareaPlainClasses : textareaClasses, options.className))
    .prop("value", options.value)
    .on("input", ({ value }) => options.onUpdate(value));

  if (options.autoFocus === true) {
    el = el.attr("autofocus", "");
  }

  if (options.disabled === true) {
    el = el.attr("disabled", "").attr("data-disabled", "");
  }

  if (options.required === true) {
    el = el.attr("required", "");
  }

  if (options.placeholder !== undefined) {
    el = el.attr("placeholder", options.placeholder);
  }

  if (options.name !== undefined) {
    el = el.attr("name", options.name);
  }

  if (options.id !== undefined) {
    el = el.attr("id", options.id);
  }

  if (options.rows !== undefined) {
    el = el.attr("rows", String(options.rows));
  }

  if (options.ariaLabel !== undefined) {
    el = el.attr("aria-label", options.ariaLabel);
  }

  if (options.invalid === true) {
    el = el.attr("aria-invalid", "true");
  }

  if (options.readOnly === true) {
    el = el.attr("readonly", "");
  }

  return el;
};

/** Styled native `<select>` primitive for compact forms and dense toolbars. */
const uiNativeSelect = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly value: string;
    readonly onChange: (value: string) => Msg;
    readonly options: readonly {
      readonly value: string;
      readonly label: string;
      readonly disabled?: boolean;
    }[];
    readonly id?: string;
    readonly name?: string;
    readonly ariaLabel?: string;
    readonly disabled?: boolean;
    readonly className?: string;
  },
) => {
  let el = h.select
    .attr("data-slot", "native-select")
    .class(cx(selectClasses, options.className))
    .prop("value", options.value)
    .on("change", ({ value }) => options.onChange(value));

  if (options.id !== undefined) {
    el = el.attr("id", options.id);
  }

  if (options.name !== undefined) {
    el = el.attr("name", options.name);
  }

  if (options.ariaLabel !== undefined) {
    el = el.attr("aria-label", options.ariaLabel);
  }

  if (options.disabled === true) {
    el = el.attr("disabled", "").attr("data-disabled", "");
  }

  return el.children(
    ...options.options.map((item) => {
      let opt = h.option
        .key(item.value)
        .attr("value", item.value)
        .prop("selected", item.value === options.value);

      if (item.disabled === true) {
        opt = opt.attr("disabled", "");
      }

      return opt.children(item.label);
    }),
  );
};

/** Styled or visually hidden `<input type="file">` primitive. */
const uiFileInput = <Msg>(
  h: Html.H<Msg>,
  options?: {
    readonly accept?: string;
    readonly ariaLabel?: string;
    readonly multiple?: boolean;
    readonly name?: string;
    readonly id?: string;
    readonly visible?: boolean;
    readonly className?: string;
  },
) => {
  let el = h.input
    .attr("data-slot", "file-input")
    .attr("type", "file")
    .class(
      options?.visible === true
        ? cx(inputClasses, "py-1.5", options.className)
        : cx("sr-only", options?.className),
    );

  if (options?.multiple === true) {
    el = el.attr("multiple", "");
  }

  if (options?.accept !== undefined) {
    el = el.attr("accept", options.accept);
  }

  if (options?.ariaLabel !== undefined) {
    el = el.attr("aria-label", options.ariaLabel);
  }

  if (options?.name !== undefined) {
    el = el.attr("name", options.name);
  }

  if (options?.id !== undefined) {
    el = el.attr("id", options.id);
  }

  return el;
};

const uiField = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    /** The control's `id` and the label's `for`; generated when left out. */
    readonly id?: string;
    readonly label: string;
    readonly description?: string;
    readonly error?: string | null;
    readonly disabled?: boolean;
    readonly required?: boolean;
    readonly className?: string;
    /**
     * `large`: the signed-out pages' field, its label `mini` at weight 500 in
     * `--ink-muted` above a 44px input (pass the input `size: "large"`).
     */
    readonly size?: "default" | "large";
    /** Shown at the end of the label's line, such as "Forgot your password?". */
    readonly labelEnd?: View.Input<Msg, R>;
    /**
     * `false` drops the error's `role="alert"`, for a form that moves focus to
     * the field when it shows an error: the field's `aria-describedby` reads
     * it then, and an alert would read it a second time.
     */
    readonly announceError?: boolean;
    readonly control: (
      bind: (
        el: Html.VoidElement<Msg, R, Html.EventsOf<"input">, HTMLInputElement, "input">,
      ) => Html.VoidElement<Msg, R, Html.EventsOf<"input">, HTMLInputElement, "input">,
    ) => View.Input<Msg, R>;
  },
) => {
  const hasError = options.error !== undefined && options.error !== null && options.error !== "";
  const large = options.size === "large";

  return Field(h, {
    key: options.key,
    props: {
      described: options.description !== undefined,
      disabled: options.disabled,
      ...(options.id === undefined ? {} : { id: options.id }),
      invalid: hasError,
    },
    view: (field) => {
      const label = field
        .label(
          h.label.attr("data-slot", "field-label").class(large ? labelLargeClasses : labelClasses),
        )
        .children(
          options.label,
          options.required === true &&
            h.span.attr("aria-hidden", "true").class("text-destructive-text").children("*"),
        );

      return field
        .root(
          h.div.attr("data-slot", "field").class(cx("flex flex-col gap-1.5", options.className)),
        )
        .children(
          options.labelEnd === undefined
            ? label
            : h.div
                .attr("data-slot", "field-label-row")
                .class("flex items-center justify-between gap-2")
                .children(label, options.labelEnd),
          options.control((el) => field.control(el)),
          options.description !== undefined &&
            field
              .description(
                h.p
                  .attr("data-slot", "field-description")
                  .class("text-ui-xs leading-copy text-muted-foreground"),
              )
              .children(options.description),
          hasError &&
            (options.announceError === false
              ? field
                  .error(
                    h.p
                      .attr("data-slot", "field-error")
                      .class("text-ui-xs leading-copy font-medium text-destructive-text"),
                  )
                  ?.attr("role", undefined)
                  .children(options.error)
              : field
                  .error(
                    h.p
                      .attr("data-slot", "field-error")
                      .class("text-ui-xs leading-copy font-medium text-destructive-text"),
                  )
                  ?.children(options.error)),
        );
    },
  });
};

const uiFieldset = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly legend: string;
    readonly description?: string;
    readonly disabled?: boolean;
    readonly className?: string;
  },
  ...children: readonly View.Input<Msg, R>[]
) =>
  Fieldset(h, {
    key: options.key,
    props: { disabled: options.disabled },
    view: (fieldset) =>
      fieldset
        .root(
          h.fieldset
            .attr("data-slot", "fieldset")
            .class(
              cx("flex flex-col gap-4 border-0 p-0 m-0 disabled:opacity-50", options.className),
            ),
        )
        .children(
          h.div
            .class("flex flex-col gap-0.5")
            .children(
              fieldset
                .legend(
                  h.div
                    .attr("data-slot", "fieldset-legend")
                    .class("text-ui font-semibold text-foreground"),
                )
                .children(options.legend),
              options.description !== undefined &&
                h.p
                  .class("text-ui-xs leading-copy text-muted-foreground")
                  .children(options.description),
            ),
          ...children,
        ),
  });

const uiForm = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly onSubmit: () => Msg;
    readonly className?: string;
  },
  ...children: readonly View.Input<Msg, R>[]
) =>
  Form(h, {
    key: options.key,
    onEmit: () => options.onSubmit(),
    view: (form) =>
      form
        .root(h.form.attr("data-slot", "form").class(cx("flex flex-col gap-4", options.className)))
        .children(...children),
  });

// ---------------------------------------------------------------------------
// Badge, Card, Alert, Separator, Skeleton, Tag, Kbd
// ---------------------------------------------------------------------------

type BadgeVariant =
  | "brand"
  | "default"
  | "destructive"
  | "ghost"
  | "link"
  | "outline"
  | "secondary"
  | "success"
  | "unconfirmed"
  | "warning";

const badgeBaseClass =
  "group/badge focus-visible:border-brand-focus focus-visible:ring-brand-focus inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-full px-2 py-0.5 text-ui-xs font-medium whitespace-nowrap tabular-nums transition-colors focus-visible:ring-1 [&>svg]:pointer-events-none [&>svg]:size-3!";

const badgeVariantClasses: Readonly<Record<BadgeVariant, string>> = {
  brand: "bg-brand-tint text-brand-text",
  default: "bg-surface-3 text-foreground",
  destructive: "bg-destructive-tint text-destructive-text",
  ghost: "hover:bg-surface-2 text-ink-tertiary",
  link: "text-brand-text underline-offset-4 hover:underline",
  outline: "hairline bg-surface-2/50 text-ink-muted",
  secondary: "bg-surface-2/80 text-ink-muted",
  success: "bg-success-tint text-success-text",
  unconfirmed: "bg-unconfirmed-tint text-unconfirmed-text",
  warning: "bg-warning-tint text-warning-text",
};

const uiBadge = <Msg>(
  h: Html.H<Msg>,
  text: string,
  variant: BadgeVariant = "secondary",
  className?: string,
) =>
  h.span
    .attr("data-slot", "badge")
    .class(cx(badgeBaseClass, badgeVariantClasses[variant], className))
    .children(text);

const uiCard = <Msg>(h: Html.H<Msg>, className?: string, size: "default" | "sm" = "default") =>
  h.div
    .attrs({ "data-size": size, "data-slot": "card" })
    .class(
      cx(
        "hairline rounded-card bg-surface-2/45 text-card-foreground shadow-card flex flex-col text-ui leading-copy",
        size === "sm" ? "gap-2 p-3" : "gap-3 p-4",
        className,
      ),
    );

const uiCardHeader = <Msg>(h: Html.H<Msg>, className?: string) =>
  h.div.attr("data-slot", "card-header").class(cx("flex flex-col gap-1", className));

const uiCardTitle = <Msg>(h: Html.H<Msg>, className?: string) =>
  h.div.attr("data-slot", "card-title").class(cx("text-ui-lg font-semibold", className));

const uiCardDescription = <Msg>(h: Html.H<Msg>, className?: string) =>
  h.div
    .attr("data-slot", "card-description")
    .class(cx("text-muted-foreground text-ui leading-copy", className));

const uiCardContent = <Msg>(h: Html.H<Msg>, className?: string) =>
  h.div.attr("data-slot", "card-content").class(cx("flex flex-col gap-3", className));

const uiCardFooter = <Msg>(h: Html.H<Msg>, className?: string) =>
  h.div
    .attr("data-slot", "card-footer")
    .class(cx("hairline-t flex items-center justify-end gap-2 pt-3", className));

type AlertVariant = "default" | "destructive" | "success" | "warning";

const alertVariantClasses: Readonly<Record<AlertVariant, string>> = {
  default: "hairline bg-card text-card-foreground",
  destructive: "hairline border-destructive/35 bg-destructive-tint text-destructive-text",
  success: "hairline border-success/35 bg-success-tint text-success-text",
  warning: "hairline border-warning/35 bg-warning-tint text-warning-text",
};

const uiAlert = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly variant?: AlertVariant;
    readonly title?: string;
    readonly description?: string;
    readonly className?: string;
  },
) => {
  const variant = options.variant ?? "default";

  return h.div
    .attrs({ "data-slot": "alert", role: "alert" })
    .class(
      cx(
        "relative grid w-full gap-0.5 rounded-lg px-3 py-2.5 text-left text-ui",
        alertVariantClasses[variant],
        options.className,
      ),
    )
    .children(
      options.title !== undefined &&
        h.p.attr("data-slot", "alert-title").class("font-medium").children(options.title),
      options.description !== undefined &&
        h.p
          .attr("data-slot", "alert-description")
          .class(
            cx(
              "text-ui leading-copy tabular-nums",
              variant === "default" ? "text-muted-foreground" : "text-current/90",
              options.title !== undefined && "mt-0.5",
            ),
          )
          .children(options.description),
    );
};

const uiSeparator = <Msg>(
  h: Html.H<Msg>,
  orientation: "horizontal" | "vertical" = "horizontal",
  className?: string,
) =>
  Separator(h, { props: { orientation } })
    .attr("data-slot", "separator")
    .class(
      cx(
        "bg-border shrink-0",
        orientation === "horizontal" ? "h-px w-full" : "h-full w-px",
        className,
      ),
    );

const uiSkeleton = <Msg>(h: Html.H<Msg>, className?: string) =>
  h.div.attr("data-slot", "skeleton").class(cx("bg-shimmer rounded-md", className));

const tagColours = [
  "gray",
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "purple",
  "pink",
] as const;

type TagColour = (typeof tagColours)[number];

const tagDotColorClasses: Readonly<Record<TagColour, string>> = {
  amber: "bg-tag-amber",
  blue: "bg-tag-blue",
  gray: "bg-tag-gray",
  green: "bg-tag-green",
  orange: "bg-tag-orange",
  pink: "bg-tag-pink",
  purple: "bg-tag-purple",
  red: "bg-tag-red",
  teal: "bg-tag-teal",
};

// DESIGN.md, Tags and avatars: an 8px dot centred in a 14px box.
const uiTagDot = <Msg>(h: Html.H<Msg>, colour: TagColour = "gray", className?: string) =>
  h.span
    .attrs({ "aria-hidden": "true", "data-slot": "tag-dot" })
    .class(cx("inline-flex size-3.5 shrink-0 items-center justify-center", className))
    .children(h.span.class(cx("size-2 rounded-full", tagDotColorClasses[colour])));

/**
 * A label or tag pill: `24px` tall, padding `0 8px`, a `1px` `--input` border
 * on a transparent fill, a colour dot or a `14px` icon `6px` before `mini`
 * text at weight `450`, truncated at `160px`. The whole label stays in its
 * text for assistive technology; no `title` reads it a second time. A
 * `value` (a breakdown's count) follows the label `4px` after it and never
 * truncates: only the label does. A `full` pill (a guardrail such as
 * "Organic metrics only") has no maximum width and never truncates.
 */
const uiTag = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly value?: string;
    readonly full?: boolean;
    readonly colour?: TagColour;
    readonly icon?: IconNode;
    readonly className?: string;
  },
) =>
  h.span
    .attr("data-slot", "tag")
    .class(
      cx(
        options.full === true ? "max-w-none" : "max-w-40",
        "inline-flex h-6 w-fit shrink-0 items-center gap-1.5 rounded-full border border-input bg-transparent px-2 text-ui-xs font-normal whitespace-nowrap text-ink-muted tabular-nums transition-[border-color,color,background-color] duration-(--speed-control-fade) ease-control",
        options.className,
      ),
    )
    .children(
      options.colour === undefined ? undefined : uiTagDot(h, options.colour),
      options.icon === undefined
        ? undefined
        : icon(h, options.icon, "size-3.5 shrink-0 text-ink-tertiary"),
      h.span
        .class(options.full === true ? "whitespace-nowrap" : "min-w-0 truncate")
        .children(options.label),
      options.value === undefined
        ? undefined
        : h.span
            .attr("data-slot", "tag-value")
            .class("-ms-0.5 shrink-0 tabular-nums")
            .children(options.value),
    );

/**
 * A row of tag pills, `6px` apart, right-aligned (a list row's labels). In a
 * narrow row the pills shrink and truncate instead of overflowing it.
 */
const uiTagGroup = <Msg, R = never>(
  h: Html.H<Msg>,
  children: readonly View.Input<Msg, R>[],
  className?: string,
) =>
  h.span
    .attr("data-slot", "tag-group")
    .class(
      cx(
        "flex min-w-0 items-center justify-end gap-1.5 overflow-hidden *:min-w-0 *:shrink",
        className,
      ),
    )
    .children(...children);

/**
 * A keycap's size (DESIGN.md, Control Heights): `default` is the `23px`
 * keycap of menus, the palette and the sidebar; `compact` the `19.2px` one
 * a tooltip shows after its label.
 */
type KbdSize = "compact" | "default";

const kbdSizeClasses: Readonly<Record<KbdSize, string>> = {
  compact: "h-(--keycap-compact-height) min-w-4.5 rounded-sm p-0.5 font-[400]",
  default: "h-(--keycap-height) min-w-5 rounded-keycap p-1 font-normal",
};

const uiKbd = <Msg>(h: Html.H<Msg>, text: string, className?: string, size: KbdSize = "default") =>
  h.kbd
    .attr("data-slot", "kbd")
    .class(
      cx(
        "border-hairline text-ink-subtle pointer-events-none inline-flex w-fit shrink-0 items-center justify-center gap-1 border font-sans text-ui-xs leading-[13.2px] select-none",
        kbdSizeClasses[size],
        className,
      ),
    )
    .children(text);

const modifierKeySymbols = new Set(["⌘", "⇧", "⌥", "⌃", "Ctrl", "Alt", "Shift", "Cmd", "Meta"]);

/** The keys a keycap shows, by the name `aria-keyshortcuts` gives them. */
const ariaKeyNames: Readonly<Record<string, string>> = {
  "←": "ArrowLeft",
  "↑": "ArrowUp",
  "→": "ArrowRight",
  "↓": "ArrowDown",
  "↵": "Enter",
  "⇧": "Shift",
  "⌃": "Control",
  "⌘": "Meta",
  "⌥": "Alt",
  "⌫": "Backspace",
  Cmd: "Meta",
  Ctrl: "Control",
  Esc: "Escape",
};

/**
 * The `aria-keyshortcuts` value of the keys a keycap sequence shows: a chord
 * (modifiers, then one key) such as `["⌘", "K"]` reads `Meta+K`, one key
 * such as `["C"]` reads `C`. A sequence (`G` then `P`) has no
 * `aria-keyshortcuts` form, so it gives `undefined`.
 */
const ariaKeyShortcutsOf = (keys: readonly string[]): string | undefined => {
  const last = keys.at(-1);

  if (last === undefined || keys.slice(0, -1).some((key) => !modifierKeySymbols.has(key))) {
    return undefined;
  }

  return keys.map((key) => ariaKeyNames[key] ?? key).join("+");
};

/**
 * Keycaps for a shortcut: modifiers sit next to their key, and "then" goes
 * between the keys of a sequence (`G` then `P`); `thenLabel` is that word in
 * the page's language.
 */
const uiKbdSequence = <Msg>(
  h: Html.H<Msg>,
  keys: readonly string[],
  className?: string,
  size: KbdSize = "default",
  thenLabel = "then",
) =>
  h.span
    .attr("data-slot", "kbd-group")
    .class(cx("inline-flex shrink-0 items-center gap-1", className))
    .children(
      ...keys.flatMap((key, index) => [
        index > 0 && !modifierKeySymbols.has(keys[index - 1] ?? "")
          ? h.span.class("text-ui-xs text-ink-tertiary").children(thenLabel)
          : undefined,
        uiKbd(h, key, undefined, size),
      ]),
    );

// ---------------------------------------------------------------------------
// Switch, Checkbox, RadioGroup, Slider, Progress, Avatar, ScrollArea, FileDrop
// ---------------------------------------------------------------------------

/** The white `10×9` check of a checked checkbox (DESIGN.md, Switches and checkboxes). */
const checkboxCheck = <Msg>(h: Html.H<Msg>) =>
  h.svg
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      height: "9",
      stroke: "currentColor",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "stroke-width": "1.5",
      viewBox: "0 0 10 9",
      width: "10",
    })
    .children(h.path.attr("d", "M1.25 4.75 3.75 7.25 8.75 1.75"));

/** The white dash of an indeterminate checkbox. */
const checkboxDash = <Msg>(h: Html.H<Msg>) =>
  h.svg
    .attrs({
      "aria-hidden": "true",
      fill: "none",
      height: "9",
      stroke: "currentColor",
      "stroke-linecap": "round",
      "stroke-width": "1.5",
      viewBox: "0 0 10 9",
      width: "10",
    })
    .children(h.path.attr("d", "M2 4.5h6"));

/**
 * A switch (DESIGN.md, Switches and checkboxes): a `30×20` pill (`22×14` at
 * `sm`), `--input` off and `--brand` on, its white `14px` thumb `3px` in.
 * `className` adds classes to the track (the workbench draws focus with it).
 */
const uiSwitch = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly checked: boolean;
    readonly disabled?: boolean;
    readonly id?: string;
    readonly name?: string;
    readonly ariaLabel?: string;
    readonly className?: string;
    readonly size?: "default" | "sm";
    readonly onToggle: (checked: boolean) => Msg;
  },
) => {
  const size = options.size ?? "default";

  return Switch(h, {
    onToggle: ({ checked }) => options.onToggle(checked),
    props: {
      checked: options.checked,
      disabled: options.disabled,
      name: options.name,
    },
    view: (parts) => {
      const root = parts
        .root(
          h.button
            .attrs({ "data-size": size, "data-slot": "switch" })
            .class(
              cx(
                "group/switch switch-track data-[checked]:bg-brand data-[unchecked]:bg-input focus-visible:ring-brand-focus inline-flex shrink-0 cursor-pointer rounded-full border-0 p-0 outline-none focus-visible:ring-1 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
                size === "sm" ? "h-3.5 w-5.5" : "h-5 w-7.5",
                options.className,
              ),
            ),
        )
        .children(
          parts.thumb(
            h.span
              .attr("data-slot", "switch-thumb")
              .class("switch-thumb pointer-events-none block"),
          ),
        );

      const withId = options.id === undefined ? root : root.attr("id", options.id);

      return options.ariaLabel === undefined
        ? withId
        : withId.attr("aria-label", options.ariaLabel);
    },
  });
};

/**
 * A checkbox (DESIGN.md, Switches and checkboxes): `14×14`, radius 3, a 1px
 * `--ink-tertiary` border and no fill; checked or indeterminate, a `--brand`
 * fill and border with a white `10×9` check or a dash. It changes state at
 * once. `className` adds classes to the box (the workbench draws focus with it).
 */
const uiCheckbox = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly checked: boolean;
    readonly indeterminate?: boolean;
    readonly disabled?: boolean;
    readonly id?: string;
    readonly name?: string;
    readonly ariaLabel?: string;
    readonly className?: string;
    readonly onToggle: (checked: boolean) => Msg;
  },
) =>
  Checkbox(h, {
    key: options.id ?? options.name ?? "checkbox",
    onEmit: {
      Toggled: ({ checked }) => options.onToggle(checked),
    },
    props: {
      checked: options.checked,
      disabled: options.disabled,
      indeterminate: options.indeterminate,
      name: options.name,
    },
    view: (parts) => {
      const root = parts
        .root(
          h.button
            .attr("data-slot", "checkbox")
            .class(
              cx(
                "inline-flex size-3.5 shrink-0 cursor-pointer items-center justify-center rounded-keycap border border-ink-tertiary bg-transparent text-white outline-none focus-visible:ring-1 focus-visible:ring-brand-focus focus-visible:ring-offset-1 focus-visible:ring-offset-canvas data-[checked]:border-brand data-[checked]:bg-brand data-[indeterminate]:border-brand data-[indeterminate]:bg-brand data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
                options.className,
              ),
            ),
        )
        .children(
          parts.indicator(
            h.span
              .attr("data-slot", "checkbox-indicator")
              .class("grid place-content-center data-[unchecked]:hidden")
              .children(options.indeterminate === true ? checkboxDash(h) : checkboxCheck(h)),
          ),
        );

      const withId = options.id === undefined ? root : root.attr("id", options.id);

      return options.ariaLabel === undefined
        ? withId
        : withId.attr("aria-label", options.ariaLabel);
    },
  });

const uiRadioGroup = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly value: string | null;
    readonly name?: string;
    readonly ariaLabel: string;
    readonly disabled?: boolean;
    readonly orientation?: "horizontal" | "vertical";
    readonly items: readonly {
      readonly value: string;
      readonly label: string;
      readonly description?: string;
      readonly disabled?: boolean;
    }[];
    readonly onChange: (value: string) => Msg;
    readonly className?: string;
  },
) =>
  RadioGroup(h, {
    key: options.key,
    onEmit: {
      Picked: ({ value }) => options.onChange(value),
    },
    props: {
      disabled: options.disabled,
      items: options.items.map((item) => ({
        disabled: item.disabled,
        label: item.label,
        value: item.value,
      })),
      name: options.name,
      value: options.value,
    },
    view: (group) =>
      group
        .root(
          h.div
            .attrs({
              "aria-label": options.ariaLabel,
              "data-slot": "radio-group",
            })
            .class(
              cx(
                "flex gap-2",
                options.orientation === "horizontal"
                  ? "flex-row flex-wrap items-center"
                  : "flex-col",
                options.className,
              ),
            ),
        )
        .children(
          ...options.items.map((item) =>
            h.label
              .key(item.value)
              .class("flex cursor-pointer items-start gap-2.5 text-ui text-foreground select-none")
              .children(
                group
                  .radio({
                    element: h.button
                      .attrs({
                        "aria-label": item.label,
                        "data-slot": "radio-group-item",
                      })
                      .class(
                        "hairline-strong bg-card data-[checked]:border-brand focus-visible:border-brand-focus focus-visible:ring-brand-focus mt-0.5 inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors duration-150 outline-none focus-visible:ring-1 data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50",
                      ),
                    value: item.value,
                  })
                  .children(
                    group.indicator({
                      element: h.span
                        .attr("data-slot", "radio-group-indicator")
                        .class("bg-brand block size-2 rounded-full"),
                      value: item.value,
                    }),
                  ),
                h.span
                  .class("flex flex-col gap-0.5")
                  .children(
                    h.span.class("font-medium leading-snug").children(item.label),
                    item.description !== undefined &&
                      h.span
                        .class("text-ui-xs leading-copy text-muted-foreground")
                        .children(item.description),
                  ),
              ),
          ),
        ),
  });

const firstSliderValue = (value: number | readonly number[]): number =>
  Schema.is(Schema.Finite)(value) ? value : (value[0] ?? 0);

const uiSlider = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly value: number;
    readonly min?: number;
    readonly max?: number;
    readonly step?: number;
    readonly disabled?: boolean;
    readonly ariaLabel: string;
    readonly name?: string;
    readonly onMove: (value: number) => Msg;
    readonly onCommit?: (value: number) => Msg;
    readonly className?: string;
  },
) =>
  Slider(h, {
    key: options.key,
    onEmit: {
      Committed: ({ value }) =>
        options.onCommit === undefined ? undefined : options.onCommit(firstSliderValue(value)),
      Moved: ({ value }) => options.onMove(firstSliderValue(value)),
    },
    props: {
      disabled: options.disabled,
      max: options.max,
      min: options.min,
      step: options.step,
      value: options.value,
    },
    view: (slider) =>
      slider
        .root(
          h.div
            .attr("data-slot", "slider")
            .class(
              cx(
                "relative flex w-full touch-none items-center py-2 select-none data-[disabled]:opacity-50",
                options.className,
              ),
            ),
        )
        .children(
          slider
            .control(
              h.div
                .attr("data-slot", "slider-control")
                .class("relative flex h-5 w-full cursor-pointer items-center"),
            )
            .children(
              slider
                .track(
                  h.div
                    .attr("data-slot", "slider-track")
                    .class("bg-muted relative h-1.5 w-full overflow-hidden rounded-full"),
                )
                .children(
                  slider.indicator(
                    h.div
                      .attr("data-slot", "slider-indicator")
                      .class("bg-brand absolute inset-y-0 rounded-full"),
                  ),
                  slider.thumb({
                    element: h.div
                      .attr("data-slot", "slider-thumb")
                      .class(
                        "border-brand bg-white focus-within:ring-brand-focus absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 shadow-xs transition-transform hover:scale-110 focus-within:ring-1",
                      ),
                    input: h.input
                      .attr("aria-label", options.ariaLabel)
                      .attr("name", options.name ?? options.key),
                  }),
                ),
            ),
        ),
  });

const uiProgress = <Msg>(
  h: Html.H<Msg>,
  value: number,
  max = 100,
  className?: string,
  ariaLabel?: string,
) => {
  const clamped = Math.max(0, Math.min(max, value));

  return Progress(h, {
    key: `progress-${ariaLabel ?? "bar"}`,
    props: { max, value: clamped },
    view: (progress) => {
      const root = progress
        .root(h.div.attr("data-slot", "progress").class(cx("w-full", className)))
        .children(
          progress
            .track(
              h.div
                .attr("data-slot", "progress-track")
                .class("bg-muted relative h-1.5 w-full overflow-hidden rounded-full"),
            )
            .children(
              progress.indicator(
                h.div
                  .attr("data-slot", "progress-indicator")
                  .class("bg-brand h-full rounded-full transition-all"),
              ),
            ),
        );

      return ariaLabel === undefined ? root : root.attr("aria-label", ariaLabel);
    },
  });
};

// DESIGN.md, Tags and avatars: xs is the 18px list-row avatar; every size
// sets its initials in micro at weight 500 on --surface-3.
const avatarSizeClasses: Readonly<Record<"lg" | "md" | "sm" | "xs", string>> = {
  lg: "size-10",
  md: "size-8",
  sm: "size-6",
  xs: "size-4.5",
};

const uiAvatar = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly src?: string | null;
    readonly alt: string;
    readonly fallback: string;
    /**
     * Drawn instead of the initials while the picture isn't there (none, or
     * it failed to load), on no fill: an entity's icon (DESIGN.md, Data
     * lists, entity rows).
     */
    readonly fallbackIcon?: View.Input<Msg>;
    /** Sent with the picture's request; `"no-referrer"` for a third party's. */
    readonly referrerPolicy?: string;
    readonly size?: "lg" | "md" | "sm" | "xs";
    readonly className?: string;
  },
) => {
  const sizeClass = avatarSizeClasses[options.size ?? "md"];
  const hasIcon = options.fallbackIcon !== undefined;

  return Avatar(h, {
    key: options.key,
    props: {
      src: options.src ?? "",
      ...(options.referrerPolicy === undefined ? {} : { referrerPolicy: options.referrerPolicy }),
    },
    view: (avatar) =>
      avatar
        .root(
          h.span
            .attrs({ "data-slot": "avatar", "data-status": avatar.imageLoadingStatus })
            .class(
              cx(
                "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full text-micro font-medium text-muted-foreground transition-[filter] duration-(--speed-control-fade) ease-control select-none",
                !hasIcon && "bg-surface-3",
                sizeClass,
                options.className,
              ),
            ),
        )
        .children(
          avatar.image(
            h.img
              .attr("alt", options.alt)
              .attr("data-slot", "avatar-image")
              .class("size-full object-cover"),
          ),
          avatar
            .fallback(
              h.span
                .attr("data-slot", "avatar-fallback")
                .class("flex size-full items-center justify-center uppercase"),
            )
            ?.children(hasIcon ? options.fallbackIcon : options.fallback),
        ),
  });
};

/** No one assigned: an `18px` dashed `--ink-tertiary` circle, named by `label`. */
const uiAvatarEmpty = <Msg>(
  h: Html.H<Msg>,
  options: { readonly label: string; readonly className?: string },
) =>
  h.span
    .attrs({ "aria-label": options.label, "data-slot": "avatar-empty", role: "img" })
    .class(
      cx(
        "inline-block size-4.5 shrink-0 rounded-full border border-dashed border-ink-tertiary",
        options.className,
      ),
    );

const uiScrollArea = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly className?: string;
    readonly viewportClassName?: string;
  },
  ...children: readonly View.Input<Msg, R>[]
) =>
  ScrollArea(h, {
    key: options.key,
    props: {},
    view: (scroll) =>
      scroll
        .root(
          h.div
            .attr("data-slot", "scroll-area")
            .class(cx("relative overflow-hidden", options.className)),
        )
        .children(
          scroll
            .viewport(
              h.div
                .attr("data-slot", "scroll-area-viewport")
                .class(cx("size-full", options.viewportClassName)),
            )
            .children(scroll.content(h.div).children(...children)),
          scroll.scrollbar({
            element: h.div
              .attr("data-slot", "scroll-area-scrollbar")
              .class(
                "pointer-events-none absolute top-0.5 right-0.5 bottom-0.5 flex w-1.5 rounded-full p-px opacity-0 transition-opacity data-[hovering]:opacity-100 data-[scrolling]:opacity-100",
              ),
            orientation: "vertical",
            thumb: h.div
              .attr("data-slot", "scroll-area-thumb")
              .class("bg-hairline-strong relative flex-1 rounded-full"),
          }),
        ),
  });

const uiFileDrop = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly label: string;
    readonly description?: string;
    readonly accept?: readonly string[];
    readonly multiple?: boolean;
    readonly maxSize?: ByteSize.ByteSize;
    readonly disabled?: boolean;
    readonly onPick: (files: readonly File[]) => Msg;
    readonly onReject?: (reason: string) => Msg;
    readonly className?: string;
  },
) =>
  FileDrop(h, {
    key: options.key,
    onEmit: {
      Picked: ({ files }) => options.onPick(files),
      Rejected: ({ reason }) =>
        options.onReject === undefined ? undefined : options.onReject(reason),
    },
    props: {
      accept: options.accept,
      disabled: options.disabled,
      maxSize: options.maxSize,
      multiple: options.multiple,
    },
    view: (drop) =>
      drop
        .root(
          h.div
            .attr("data-slot", "file-drop")
            .class(
              cx(
                "border-border bg-card data-[drag-over]:border-brand data-[drag-over]:bg-brand-tint data-[drag-over]:[&_p]:text-foreground flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-4 py-6 text-center transition-colors data-[disabled]:opacity-50",
                options.className,
              ),
            ),
        )
        .children(
          icon(h, Upload, "size-5 text-muted-foreground"),
          drop
            .trigger(h.button.attr("type", "button").class(buttonClasses("outline", "sm")))
            .children(options.label),
          options.description !== undefined &&
            h.p
              .class("text-ui-xs leading-copy text-muted-foreground")
              .children(options.description),
        ),
  });

/**
 * DESIGN.md, Empty states: Page with a drop target. The whole area takes
 * dropped files, drawing a `1px` dashed `--hairline-strong` outline inset
 * `8px` while files are dragged over it; `content` gets the picker button (a
 * `28px` pill, the drop's keyboard and screen-reader alternative) to place,
 * as a page empty state's primary action.
 */
const uiFileDropArea = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly key: string;
    readonly label: string;
    readonly icon?: IconNode;
    readonly accept?: readonly string[];
    readonly multiple?: boolean;
    readonly maxSize?: ByteSize.ByteSize;
    readonly disabled?: boolean;
    readonly onPick: (files: readonly File[]) => Msg;
    readonly onReject?: (reason: string) => Msg;
    readonly className?: string;
    readonly content: (trigger: View.Content<Msg, R>) => View.Content<Msg, R>;
  },
) =>
  FileDrop(h, {
    key: options.key,
    onEmit: {
      Picked: ({ files }) => options.onPick(files),
      Rejected: ({ reason }) =>
        options.onReject === undefined ? undefined : options.onReject(reason),
    },
    props: {
      accept: options.accept,
      disabled: options.disabled,
      maxSize: options.maxSize,
      multiple: options.multiple,
    },
    view: (drop) =>
      drop
        .root(
          h.div.attr("data-slot", "file-drop-area").class(
            cx(
              // The dashed line is its own box inset 8px, so its 12px
              // corners stay 12px (an inset outline's corners shrink).
              "relative flex min-h-0 flex-1 flex-col after:pointer-events-none after:absolute after:inset-2 after:hidden after:rounded-xl after:border after:border-dashed after:border-hairline-strong data-[drag-over]:after:block",
              options.className,
            ),
          ),
        )
        .children(
          options.content(
            drop
              .trigger(
                h.button
                  .attrs({ "data-size": "sm", "data-slot": "button" })
                  .class(buttonClasses("brand", "sm")),
              )
              .children(
                options.icon !== undefined && icon(h, options.icon, "size-3.5"),
                options.label,
              ),
          ),
        ),
  });

// ---------------------------------------------------------------------------
// ThemeToggle (system | light | dark)
// ---------------------------------------------------------------------------

const uiThemeToggle = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly preference: ThemePreference;
    readonly onChange: (next: ThemePreference) => Msg;
    readonly labels?: {
      readonly group?: string;
      readonly system?: string;
      readonly light?: string;
      readonly dark?: string;
    };
    readonly compact?: boolean;
    readonly className?: string;
  },
) => {
  const items: readonly {
    readonly id: ThemePreference;
    readonly label: string;
    readonly iconNode: typeof Monitor;
  }[] = [
    {
      iconNode: Monitor,
      id: "system",
      label: options.labels?.system ?? "System",
    },
    {
      iconNode: Sun,
      id: "light",
      label: options.labels?.light ?? "Light",
    },
    {
      iconNode: Moon,
      id: "dark",
      label: options.labels?.dark ?? "Dark",
    },
  ];

  return h.div
    .attrs({
      "aria-label": options.labels?.group ?? "Theme",
      "data-slot": "theme-toggle",
      role: "group",
    })
    .class(cx(segmentedListClass(false), options.className))
    .children(
      ...items.map((item) => {
        const active = options.preference === item.id;

        return Button(h, {
          onPress: options.onChange(item.id),
          props: { type: "button" },
        })
          .attrs({
            "aria-label": item.label,
            "aria-pressed": active ? "true" : "false",
            "data-active": active ? "" : undefined,
            "data-slot": "theme-toggle-item",
            title: item.label,
          })
          .class(options.compact === true ? segmentedCompactItemClass : segmentedItemClass)
          .children(
            icon(h, item.iconNode, "size-3.5"),
            options.compact === true ? null : h.span.children(item.label),
          );
      }),
    );
};

// ---------------------------------------------------------------------------
// Table, ListToolbar, SelectionBar, Settings layouts, EmptyState
// ---------------------------------------------------------------------------

const uiTable = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly className?: string;
    readonly containerClassName?: string;
    readonly density?: "compact" | "default";
  },
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .attr("data-slot", "table-container")
    .class(
      cx(
        "hairline rounded-card bg-surface-2/35 w-full overflow-x-auto",
        options.containerClassName,
      ),
    )
    .children(
      h.table
        .attr("data-slot", "table")
        .class(
          cx(
            "w-full caption-bottom border-collapse text-left leading-copy tabular-nums",
            options.density === "compact" ? "text-ui-xs" : "text-ui",
            options.className,
          ),
        )
        .children(...children),
    );

const uiTableHeader = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.thead
    .attr("data-slot", "table-header")
    .class("hairline-b bg-surface-2/45 text-ui-xs text-ink-tertiary")
    .children(...children);

const uiTableBody = <Msg, R = never>(h: Html.H<Msg>, ...children: readonly View.Input<Msg, R>[]) =>
  h.tbody
    .attr("data-slot", "table-body")
    .class("hairline-divide")
    .children(...children);

const uiTableRow = <Msg, R = never>(
  h: Html.H<Msg>,
  className?: string,
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.tr
    .attr("data-slot", "table-row")
    .class(
      cx(
        "transition-colors duration-100 hover:bg-surface-2/60 data-[selected]:bg-brand-tint",
        className,
      ),
    )
    .children(...children);

const uiTableHead = <Msg, R = never>(
  h: Html.H<Msg>,
  className?: string,
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.th
    .attr("data-slot", "table-head")
    .class(
      cx(
        "h-9 px-3 text-left align-middle text-micro font-medium tracking-[0.04em] uppercase whitespace-nowrap text-muted-foreground",
        className,
      ),
    )
    .children(...children);

const uiTableCell = <Msg, R = never>(
  h: Html.H<Msg>,
  className?: string,
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.td
    .attr("data-slot", "table-cell")
    .class(cx("px-3 py-2 align-middle text-foreground", className))
    .children(...children);

const uiListToolbar = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly leading?: View.Content<Msg, R>;
    readonly trailing?: View.Content<Msg, R>;
    readonly className?: string;
  },
) =>
  h.div
    .attr("data-slot", "list-toolbar")
    .class(cx("flex flex-wrap items-center justify-between gap-2 pb-3", options.className))
    .children(
      options.leading !== undefined &&
        h.div.class("flex flex-wrap items-center gap-2").children(options.leading),
      options.trailing !== undefined &&
        h.div.class("flex flex-wrap items-center gap-2").children(options.trailing),
    );

const uiSelectionBar = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly count: number;
    readonly countLabel: string;
    readonly clearLabel?: string;
    readonly onClear?: Msg;
    readonly actions: View.Content<Msg, R>;
    readonly className?: string;
  },
) => {
  if (options.count <= 0) {
    return null;
  }

  return h.div
    .attrs({
      "aria-live": "polite",
      "data-slot": "selection-bar",
      role: "region",
    })
    .class(
      cx(
        "hairline-strong bg-popover text-popover-foreground shadow-overlay fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 overflow-x-auto rounded-full px-3 py-1.5 text-ui",
        options.className,
      ),
    )
    .children(
      h.span
        .class("px-1.5 text-ui-xs font-medium tabular-nums text-foreground")
        .children(options.countLabel),
      uiSeparator(h, "vertical", "h-4"),
      h.div.class("flex items-center gap-1.5").children(options.actions),
      options.onClear !== undefined &&
        uiButton(h, {
          corners: "round",
          onPress: options.onClear,
          size: "xs",
          variant: "ghost",
        }).children(options.clearLabel ?? "Clear"),
    );
};

// Settings layout primitives (DESIGN.md, Settings layout): a 608px column
// whose 640px cards reach 16px past it on each side, so headings sit 16px in
// from the card's edge, level with the row labels. Sections are 44px apart; an
// alert at the top sits 12px above what follows it (the title), and the page
// title 32px above the first section's heading: their negative bottom margins
// take 32px and 12px off the column's 44px gap.
const uiSettingsPage = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .attr("data-slot", "settings-page")
    .class("w-full px-4 py-6 sm:px-6 sm:py-10")
    .children(
      h.div
        .class(
          "mx-auto flex w-full max-w-160 flex-col gap-11 [&>[data-slot=alert]]:-mb-8 [&>[data-slot=settings-title]]:-mb-3",
        )
        .children(...children),
    );

// The page title: an h2 (the shell's location header holds the h1), title2 at
// weight 500 on a 32px row, with an optional small description.
const settingsTitleHeading = <Msg>(
  h: Html.H<Msg>,
  options: { readonly title: string; readonly description?: string },
) =>
  h.div
    .class("flex flex-col gap-1 px-4")
    .children(
      h.h2
        .class("flex min-h-8 items-center text-title2 font-medium text-foreground")
        .children(options.title),
      options.description !== undefined &&
        h.p
          .class("text-ui leading-copy font-normal text-muted-foreground")
          .children(options.description),
    );

/**
 * A settings page's title (the page's name), first in `uiSettingsPage` after
 * any alerts, for a page whose sections are not named after it. A page whose
 * first section is named after it uses `uiSettingsGroup` with
 * `heading: "page"` instead.
 */
const uiSettingsTitle = <Msg>(
  h: Html.H<Msg>,
  options: { readonly title: string; readonly description?: string },
) => h.header.attr("data-slot", "settings-title").children(settingsTitleHeading(h, options));

/**
 * A section of a settings page, under an h3 heading (small, weight 500), one
 * level below the page title. `heading: "page"` makes the section's title the
 * page's title instead (an h2, title2 at weight 500 on a 32px row), for the
 * first section of a page named after it.
 */
const uiSettingsGroup = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly description?: string;
    readonly danger?: boolean;
    readonly heading?: "page" | "section";
  },
  ...children: readonly View.Input<Msg, R>[]
) => {
  const isPage = options.heading === "page";

  return h.section
    .attrs({
      ...(options.danger === true ? { "data-danger": "true" } : {}),
      "data-heading": isPage ? "page" : "section",
      "data-slot": "settings-section",
    })
    .class("flex flex-col gap-3")
    .children(
      isPage
        ? settingsTitleHeading(h, options)
        : h.div
            .class("flex flex-col gap-1 px-4")
            .children(
              h.h3
                .class(
                  cx(
                    "text-ui font-medium",
                    options.danger === true ? "text-destructive-text" : "text-foreground",
                  ),
                )
                .children(options.title),
              options.description !== undefined &&
                h.p
                  .class("text-ui-xs leading-copy font-normal text-muted-foreground")
                  .children(options.description),
            ),
      ...children,
    );
};

// The card is a size container: its rows set label and control side by side
// once it is 512px wide (@lg), whatever the viewport and the sidebar leave it.
const uiSettingsCard = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .attr("data-slot", "settings-card")
    .class("@container divide-row-inset rounded-card bg-card shadow-settings-card overflow-hidden")
    .children(...children);

/**
 * A settings row. Below a 512px card the control goes under the label; a text
 * input in the row passes `w-full @lg:w-64` (256px once the card is 512px).
 */
const uiSettingsRow = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly description?: string;
    readonly htmlFor?: string;
  },
  control: View.Input<Msg, R>,
) =>
  h.div
    .attr("data-slot", "settings-row")
    .class(
      cx(
        "flex flex-col gap-3 p-4 @lg:flex-row @lg:items-center @lg:justify-between",
        options.description === undefined ? "min-h-15" : "min-h-16",
      ),
    )
    .children(
      h.div.class("flex min-w-0 flex-1 flex-col gap-0.5").children(
        options.htmlFor === undefined
          ? h.p.class("text-ui font-medium text-foreground").children(options.label)
          : h.label
              .attr("for", options.htmlFor)
              .class("block text-ui font-medium text-foreground")
              .children(options.label),
        // The mini line box (not leading-copy), so a two-line row is 64px.
        options.description !== undefined &&
          h.p.class("text-ui-xs font-normal text-muted-foreground").children(options.description),
      ),
      h.div.class("flex shrink-0 flex-wrap items-center gap-2 @lg:justify-end").children(control),
    );

const uiSettingsCardBody = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) => h.div.class("flex flex-col gap-4 p-4").children(...children);

const uiListFrame = <Msg, R = never>(h: Html.H<Msg>, ...children: readonly View.Input<Msg, R>[]) =>
  h.div
    .attr("data-slot", "list-frame")
    .class(
      "hairline hairline-divide-inset rounded-card bg-surface-2/45 shadow-card overflow-hidden",
    )
    .children(...children);

/**
 * DESIGN.md, Empty states. `panel` (the default: nothing selected in a split
 * view, an empty section) shows the illustration, then one `small` line at
 * weight `450` in `--muted-foreground` `16px` below it, the description as a
 * `mini` line `4px` under that, and the button `12px` below. `list` (an empty
 * or filtered list, a narrow pane) is text only: the line, the description
 * under it, and a ghost button `8px` below. `page` (a whole page that has
 * nothing yet) is one left-aligned `340px` block centred in the panel: the
 * illustration at most `80px` tall, the title `24px` below it (`regular` at
 * `600` on a `23px` line in `--ink-muted`), the description `8px` under it, an
 * optional second paragraph (`note`) `17px` under that, and the actions
 * (`28px` pills `8px` apart) `24px` below. The line is a heading at
 * `headingLevel` (`2` by default) so heading navigation finds it.
 */
const uiEmptyState = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly description?: string | View.Content<Msg, R>;
    /**
     * A second paragraph, drawn by the `page` variant only (`panel` and
     * `list` have one description line): copy, inline keycaps allowed.
     */
    readonly note?: string | View.Content<Msg, R> | View.Children<Msg, R>;
    readonly illustration?: View.Content<Msg, R>;
    /** One button, or two (a page's primary and secondary). */
    readonly action?: View.Content<Msg, R> | View.Children<Msg, R>;
    readonly variant?: "list" | "page" | "panel";
    readonly headingLevel?: 2 | 3 | 4;
    readonly className?: string;
  },
) => {
  const heading = options.headingLevel === 4 ? h.h4 : options.headingLevel === 3 ? h.h3 : h.h2;

  if (options.variant === "page") {
    const hasIllustration = options.illustration !== undefined;
    const paragraphClass =
      "text-ui leading-(--text-regular--line-height) font-normal text-pretty text-muted-foreground";

    // The wrapper fills the panel under the view bar and is the size
    // container the narrow width reads; the block centres itself in it with
    // auto margins, so a block taller than the panel starts at its top and
    // the panel scrolls.
    return h.div
      .attr("data-slot", "empty-state-page")
      .class(cx("@container flex min-h-0 w-full flex-1 flex-col py-6", options.className))
      .children(
        h.div
          .attrs({ "data-slot": "empty-state", "data-variant": "page" })
          .class(
            "m-auto flex w-85 flex-col items-start text-start @max-[400px]:w-[calc(100cqw-2rem)]",
          )
          .children(
            hasIllustration &&
              h.div
                .attr("data-slot", "empty-state-illustration")
                .class("flex max-h-20 items-end [&>svg]:h-20 [&>svg]:w-auto")
                .children(options.illustration),
            heading
              .attr("data-slot", "empty-state-title")
              .class(
                cx(
                  "text-regular leading-5.75 font-semibold text-pretty text-ink-muted",
                  hasIllustration && "mt-6",
                ),
              )
              .children(options.title),
            options.description !== undefined &&
              h.p
                .attr("data-slot", "empty-state-description")
                .class(cx("mt-2", paragraphClass))
                .children(options.description),
            options.note !== undefined &&
              h.p
                .attr("data-slot", "empty-state-note")
                .class(cx("mt-4.25", paragraphClass))
                .children(options.note),
            options.action !== undefined &&
              h.div
                .attr("data-slot", "empty-state-actions")
                // A label too long for the block wraps inside its pill,
                // which grows, rather than overflow it.
                .class(
                  "mt-6 flex flex-wrap items-center gap-2 *:h-auto *:min-h-7 *:max-w-full *:py-1.5 *:text-start *:whitespace-normal",
                )
                .children(options.action),
          ),
      );
  }

  const isList = options.variant === "list";
  const hasIllustration = !isList && options.illustration !== undefined;

  return h.div
    .attrs({ "data-slot": "empty-state", "data-variant": isList ? "list" : "panel" })
    .class(
      cx(
        "mx-auto flex min-h-0 w-full flex-1 flex-col items-center justify-center px-6 text-center",
        isList ? "py-8" : "py-16",
        options.className,
      ),
    )
    .children(
      hasIllustration &&
        h.div
          .attr("data-slot", "empty-state-illustration")
          .class("flex max-h-25 items-center justify-center")
          .children(options.illustration),
      heading
        .attr("data-slot", "empty-state-title")
        .class(
          cx(
            "max-w-80 text-ui leading-copy font-normal text-balance text-muted-foreground",
            hasIllustration && "mt-4",
          ),
        )
        .children(options.title),
      options.description !== undefined &&
        h.p
          .attr("data-slot", "empty-state-description")
          .class("mt-1 max-w-80 text-ui-xs leading-copy text-balance text-muted-foreground")
          .children(options.description),
      options.action !== undefined &&
        h.div
          .class(cx("flex flex-wrap justify-center gap-2", isList ? "mt-2" : "mt-3"))
          .children(options.action),
    );
};

export {
  ariaKeyShortcutsOf,
  buttonClasses,
  checkboxCheck,
  inputClasses,
  inputLargeClasses,
  labelClasses,
  searchFieldClasses,
  selectClasses,
  tagColours,
  textareaClasses,
  uiAlert,
  uiAvatar,
  uiAvatarEmpty,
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
  uiFileDropArea,
  uiField,
  uiFieldset,
  uiFileDrop,
  uiFileInput,
  uiForm,
  uiInput,
  uiSearchField,
  uiKbd,
  uiKbdSequence,
  uiLinkButton,
  uiListFrame,
  uiListToolbar,
  uiNativeSelect,
  uiProgress,
  uiRadioGroup,
  uiScrollArea,
  uiSelectionBar,
  uiSeparator,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsRow,
  uiSettingsTitle,
  uiSkeleton,
  uiSlider,
  uiSwitch,
  uiTable,
  uiTableBody,
  uiTableCell,
  uiTableHead,
  uiTableHeader,
  uiTableRow,
  uiTag,
  uiTagDot,
  uiTagGroup,
  uiTextarea,
  uiThemeToggle,
};

export type {
  AlertVariant,
  BadgeVariant,
  ButtonCorners,
  ButtonSize,
  ButtonVariant,
  KbdSize,
  TagColour,
};

export { uiCollapsible } from "./primitives/collapsible";
export {
  uiCopyButton,
  uiFilterChip,
  uiKeyValueRow,
  uiMetricTile,
  uiStatusDot,
} from "./primitives/display";
export type { StatusTone } from "./primitives/display";
export { uiToggle, uiToggleGroup } from "./primitives/toggle";
export type { ToggleGroupItemOption } from "./primitives/toggle";
export { uiToolbar } from "./primitives/toolbar";
export type { ToolbarControl } from "./primitives/toolbar";
