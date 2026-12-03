import type { View } from "effect/ui";
import { Html } from "effect/ui/html";
import { Button, Checkbox, Switch } from "effect/ui/kit";

import { cn } from "../lib/utils";
import {
  alertDescriptionClass,
  alertTitleClass,
  alertVariants,
} from "../recipes/alert";
import type { AlertVariantProps } from "../recipes/alert";
import { badgeVariants } from "../recipes/badge";
import type { BadgeVariantProps } from "../recipes/badge";
import { buttonVariants } from "../recipes/button";
import type { ButtonVariantProps } from "../recipes/button";
import {
  cardClass,
  cardContentClass,
  cardDescriptionClass,
  cardFooterClass,
  cardHeaderClass,
  cardTitleClass,
} from "../recipes/card";
import {
  checkboxBoxClass,
  checkboxIndicatorClass,
  inputClass,
  labelClass,
  selectClass,
  switchThumbClass,
  switchTrackClass,
  textareaClass,
} from "../recipes/form";
import {
  settingsCardBodyClass,
  settingsCardClass,
  settingsPageClass,
  settingsRowClass,
  settingsRowControlClass,
  settingsRowDescriptionClass,
  settingsRowLabelClass,
  settingsRowTextClass,
  settingsSectionClass,
  settingsSectionDescriptionClass,
  settingsSectionTitleClass,
} from "../recipes/settings";
import {
  emptyStateActionsClass,
  emptyStateClass,
  emptyStateDescriptionClass,
  emptyStateTitleClass,
  kbdClass,
  kbdGroupClass,
  kbdSequenceClass,
  listFrameClass,
  separatorClass,
  skeletonClass,
  tagClass,
  tagDotVariants,
} from "../recipes/surface";
import type { TagColour } from "../recipes/surface";

type ButtonVariant = NonNullable<ButtonVariantProps["variant"]>;

type ButtonSize = NonNullable<ButtonVariantProps["size"]>;

type ButtonCorners = NonNullable<ButtonVariantProps["corners"]>;

type BadgeVariant = NonNullable<BadgeVariantProps["variant"]>;

type AlertVariant = NonNullable<AlertVariantProps["variant"]>;

const buttonClasses = (
  variant: ButtonVariant = "default",
  size: ButtonSize = "default",
  extra?: string,
  corners: ButtonCorners = "default"
): string =>
  cn(buttonVariants({ corners, size, variant }), "cursor-pointer", extra);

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
  } = {}
) => {
  const btn = Button(h, {
    onPress: options.onPress,
    props: {
      disabled: options.disabled,
      focusableWhenDisabled: options.focusableWhenDisabled,
      type: options.type ?? "button",
    },
  }).class(
    buttonClasses(
      options.variant,
      options.size,
      options.className,
      options.corners
    )
  );

  return options.ariaLabel === undefined
    ? btn
    : btn.attr("aria-label", options.ariaLabel);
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
  }
) => {
  const link = h.a
    .attr("href", options.href)
    .class(
      buttonClasses(
        options.variant,
        options.size,
        options.className,
        options.corners
      )
    );

  return options.ariaLabel === undefined
    ? link
    : link.attr("aria-label", options.ariaLabel);
};

const inputClasses = inputClass;
const textareaClasses = textareaClass;
const selectClasses = selectClass;
const labelClasses = labelClass;

const uiBadge = <Msg>(
  h: Html.H<Msg>,
  text: string,
  variant: BadgeVariant = "secondary",
  className?: string
) =>
  h.span
    .attr("data-slot", "badge")
    .class(cn(badgeVariants({ variant }), className))
    .children(text);

const uiCard = <Msg>(
  h: Html.H<Msg>,
  className?: string,
  size: "default" | "sm" = "default"
) =>
  h.div
    .attrs({ "data-size": size, "data-slot": "card" })
    .class(cn(cardClass, "gap-3 p-4", className));

const uiCardHeader = <Msg>(h: Html.H<Msg>, className?: string) =>
  h.div.attr("data-slot", "card-header").class(cn(cardHeaderClass, className));

const uiCardTitle = <Msg>(h: Html.H<Msg>, className?: string) =>
  h.div.attr("data-slot", "card-title").class(cn(cardTitleClass, className));

const uiCardDescription = <Msg>(h: Html.H<Msg>, className?: string) =>
  h.div
    .attr("data-slot", "card-description")
    .class(cn(cardDescriptionClass, className));

const uiCardContent = <Msg>(h: Html.H<Msg>, className?: string) =>
  h.div
    .attr("data-slot", "card-content")
    .class(cn(cardContentClass, className));

const uiCardFooter = <Msg>(h: Html.H<Msg>, className?: string) =>
  h.div.attr("data-slot", "card-footer").class(cn(cardFooterClass, className));

const uiAlert = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly variant?: AlertVariant;
    readonly title?: string;
    readonly description?: string;
    readonly className?: string;
  }
) =>
  h.div
    .attrs({ "data-slot": "alert", role: "alert" })
    .class(cn(alertVariants({ variant: options.variant }), options.className))
    .children(
      options.title !== undefined &&
        h.p
          .attr("data-slot", "alert-title")
          .class(alertTitleClass)
          .children(options.title),
      options.description !== undefined &&
        h.p
          .attr("data-slot", "alert-description")
          .class(
            options.title === undefined
              ? "text-current"
              : cn(alertDescriptionClass, "mt-0.5")
          )
          .children(options.description)
    );

const uiSeparator = <Msg>(
  h: Html.H<Msg>,
  orientation: "horizontal" | "vertical" = "horizontal",
  className?: string
) =>
  h.div
    .attrs({
      "aria-orientation": orientation,
      "data-slot": "separator",
      role: "separator",
    })
    .class(
      cn(
        separatorClass,
        orientation === "horizontal" ? "h-px w-full" : "h-full w-px",
        className
      )
    );

const uiSkeleton = <Msg>(h: Html.H<Msg>, className?: string) =>
  h.div.attr("data-slot", "skeleton").class(cn(skeletonClass, className));

const uiTagDot = <Msg>(
  h: Html.H<Msg>,
  colour: TagColour = "gray",
  className?: string
) =>
  h.span
    .attrs({ "aria-hidden": "true", "data-slot": "tag-dot" })
    .class(cn(tagDotVariants({ colour }), className));

const uiTag = <Msg>(
  h: Html.H<Msg>,
  text: string,
  colour?: TagColour,
  className?: string
) =>
  h.span
    .attr("data-slot", "tag")
    .class(cn(tagClass, className))
    .children(
      colour === undefined ? undefined : uiTagDot(h, colour),
      h.span.class("truncate").children(text)
    );

const uiKbd = <Msg>(h: Html.H<Msg>, text: string, className?: string) =>
  h.kbd.attr("data-slot", "kbd").class(cn(kbdClass, className)).children(text);

const uiKbdSequence = <Msg>(
  h: Html.H<Msg>,
  keys: readonly string[],
  className?: string
) =>
  h.span
    .attr("data-slot", "kbd-group")
    .class(cn(kbdGroupClass, className))
    .children(
      ...keys.flatMap((key, index) => [
        index > 0 ? h.span.class(kbdSequenceClass).children("then") : undefined,
        uiKbd(h, key),
      ])
    );

const uiSwitch = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly checked: boolean;
    readonly disabled?: boolean;
    readonly id?: string;
    readonly name?: string;
    readonly ariaLabel?: string;
    readonly onToggle: (checked: boolean) => Msg;
  }
) =>
  Switch(h, {
    onToggle: ({ checked }) => options.onToggle(checked),
    props: {
      checked: options.checked,
      disabled: options.disabled,
      name: options.name,
    },
    view: (parts) => {
      const root = parts
        .root(h.button.class(cn(switchTrackClass, "cursor-pointer")))
        .children(parts.thumb(h.span.class(switchThumbClass)));

      const withId =
        options.id === undefined ? root : root.attr("id", options.id);

      return options.ariaLabel === undefined
        ? withId
        : withId.attr("aria-label", options.ariaLabel);
    },
  });

const uiCheckbox = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly checked: boolean;
    readonly disabled?: boolean;
    readonly id?: string;
    readonly name?: string;
    readonly ariaLabel?: string;
    readonly onToggle: (checked: boolean) => Msg;
  }
) =>
  Checkbox(h, {
    key: options.id ?? options.name ?? "checkbox",
    onEmit: {
      Toggled: ({ checked }) => options.onToggle(checked),
    },
    props: {
      checked: options.checked,
      disabled: options.disabled,
      name: options.name,
    },
    view: (parts) => {
      const root = parts
        .root(h.button.class(cn(checkboxBoxClass, "cursor-pointer")))
        .children(
          parts.indicator(
            h.span.class(checkboxIndicatorClass).children(
              h.svg
                .class("size-3")
                .attrs({
                  "aria-hidden": "true",
                  fill: "none",
                  stroke: "currentColor",
                  "stroke-linecap": "round",
                  "stroke-linejoin": "round",
                  "stroke-width": "3",
                  viewBox: "0 0 24 24",
                })
                .children(h.path.attr("d", "M20 6 9 17l-5-5"))
            )
          )
        );

      const withId =
        options.id === undefined ? root : root.attr("id", options.id);

      return options.ariaLabel === undefined
        ? withId
        : withId.attr("aria-label", options.ariaLabel);
    },
  });

const uiProgress = <Msg>(
  h: Html.H<Msg>,
  value: number,
  max = 100,
  className?: string
) => {
  const pct = Math.max(0, Math.min(100, max > 0 ? (value / max) * 100 : 0));

  return h.div
    .attrs({
      "aria-valuemax": String(max),
      "aria-valuemin": "0",
      "aria-valuenow": String(value),
      role: "progressbar",
    })
    .class(
      Html.classNames(
        "relative h-1.5 w-full overflow-hidden rounded-full bg-muted",
        className
      )
    )
    .children(
      h.div
        .class("h-full bg-primary transition-all")
        .style({ width: `${String(pct)}%` })
    );
};

// Settings layout primitives (DESIGN.md, "Settings")
const uiSettingsPage = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .attr("data-slot", "settings-page")
    .class(cn(settingsPageClass, "px-6 py-6"))
    .children(...children);

const uiSettingsGroup = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly description?: string;
    readonly danger?: boolean;
  },
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.section
    .attr("data-slot", "settings-section")
    .class(settingsSectionClass)
    .children(
      h.div
        .class("flex flex-col gap-0.5")
        .children(
          h.h2
            .class(
              cn(
                settingsSectionTitleClass,
                options.danger === true
                  ? "text-destructive-text"
                  : "text-foreground"
              )
            )
            .children(options.title),
          options.description !== undefined &&
            h.p
              .class(settingsSectionDescriptionClass)
              .children(options.description)
        ),
      ...children
    );

const uiSettingsCard = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) =>
  h.div
    .attr("data-slot", "settings-card")
    .class(settingsCardClass)
    .children(...children);

const uiSettingsRow = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly label: string;
    readonly description?: string;
    readonly htmlFor?: string;
  },
  control: View.Input<Msg, R>
) =>
  h.div
    .attr("data-slot", "settings-row")
    .class(settingsRowClass)
    .children(
      h.div
        .class(settingsRowTextClass)
        .children(
          options.htmlFor === undefined
            ? h.p
                .class(cn(settingsRowLabelClass, "text-foreground"))
                .children(options.label)
            : h.label
                .attr("for", options.htmlFor)
                .class(cn(settingsRowLabelClass, "text-foreground block"))
                .children(options.label),
          options.description !== undefined &&
            h.p.class(settingsRowDescriptionClass).children(options.description)
        ),
      h.div.class(settingsRowControlClass).children(control)
    );

const uiSettingsCardBody = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) => h.div.class(settingsCardBodyClass).children(...children);

const uiListFrame = <Msg, R = never>(
  h: Html.H<Msg>,
  ...children: readonly View.Input<Msg, R>[]
) => h.div.class(listFrameClass).children(...children);

const uiEmptyState = <Msg, R = never>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly description?: string;
    readonly action?: View.Content<Msg, R>;
    readonly className?: string;
  }
) =>
  h.div
    .attr("data-slot", "empty-state")
    .class(
      cn(
        emptyStateClass,
        "border-border min-h-0 rounded-xl border border-dashed",
        options.className
      )
    )
    .children(
      h.h2
        .attr("data-slot", "empty-state-title")
        .class(emptyStateTitleClass)
        .children(options.title),
      options.description !== undefined &&
        h.p.class(emptyStateDescriptionClass).children(options.description),
      options.action !== undefined &&
        h.div.class(emptyStateActionsClass).children(options.action)
    );

export {
  buttonClasses,
  inputClasses,
  labelClasses,
  selectClasses,
  textareaClasses,
  uiAlert,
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
  uiKbd,
  uiKbdSequence,
  uiLinkButton,
  uiListFrame,
  uiProgress,
  uiSeparator,
  uiSettingsCard,
  uiSettingsCardBody,
  uiSettingsGroup,
  uiSettingsPage,
  uiSettingsRow,
  uiSkeleton,
  uiSwitch,
  uiTag,
  uiTagDot,
};

export type {
  AlertVariant,
  BadgeVariant,
  ButtonCorners,
  ButtonSize,
  ButtonVariant,
};

export type { TagColour } from "../recipes/surface";
