import type * as React from "react";

import { cn } from "../lib/utils";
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
  settingsSectionHeaderClass,
  settingsSectionTitleClass,
} from "../recipes/settings";

/**
 * A settings page's column (DESIGN.md, "Settings"): 48 rem wide at most,
 * centred in the panel, its sections 32 px apart.
 */
const SettingsPage = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="settings-page"
    className={cn(settingsPageClass, className)}
    {...props}
  />
);

/** A group of settings: its heading, then its card, 12 px under it. */
const SettingsSection = ({
  className,
  ...props
}: React.ComponentProps<"section">) => (
  <section
    data-slot="settings-section"
    className={cn(settingsSectionClass, className)}
    {...props}
  />
);

/**
 * A section's heading: its title and one muted line, with what acts on the
 * whole section (New, Revoke all) at its end.
 */
const SettingsSectionHeader = ({
  className,
  ...props
}: React.ComponentProps<"div">) => (
  <div
    data-slot="settings-section-header"
    className={cn(settingsSectionHeaderClass, className)}
    {...props}
  />
);

const SettingsSectionTitle = ({
  children,
  className,
  ...props
}: Omit<React.ComponentProps<"h2">, "children"> & {
  readonly children: React.ReactNode;
}) => (
  <h2
    data-slot="settings-section-title"
    className={cn(settingsSectionTitleClass, className)}
    {...props}
  >
    {children}
  </h2>
);

const SettingsSectionDescription = ({
  className,
  ...props
}: React.ComponentProps<"p">) => (
  <p
    data-slot="settings-section-description"
    className={cn(settingsSectionDescriptionClass, className)}
    {...props}
  />
);

/**
 * The section's rows, in one white card cut by hairlines (DESIGN.md,
 * "`card`"): never a card a row.
 */
const SettingsCard = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="settings-card"
    className={cn(settingsCardClass, className)}
    {...props}
  />
);

/**
 * One setting: its label and hint at the start, its control at the end,
 * 12 by 16 px inside. On a phone the control takes a line of its own.
 */
const SettingsRow = ({ className, ...props }: React.ComponentProps<"div">) => (
  <div
    data-slot="settings-row"
    className={cn(settingsRowClass, className)}
    {...props}
  />
);

/** The label and hint of a row, which take the room the control leaves. */
const SettingsRowText = ({
  className,
  ...props
}: React.ComponentProps<"div">) => (
  <div
    data-slot="settings-row-text"
    className={cn(settingsRowTextClass, className)}
    {...props}
  />
);

/**
 * What the setting is, in 14 px, 500. With `htmlFor` it is the label of
 * the control at the row's end.
 */
const SettingsRowLabel = ({
  className,
  htmlFor,
  ...props
}: React.ComponentProps<"label">) =>
  htmlFor === undefined ? (
    <span
      data-slot="settings-row-label"
      className={cn(settingsRowLabelClass, className)}
      {...props}
    />
  ) : (
    <label
      htmlFor={htmlFor}
      data-slot="settings-row-label"
      className={cn(settingsRowLabelClass, className)}
      {...props}
    />
  );

/** The hint under a row's label, or a row's whole text when it is muted. */
const SettingsRowDescription = ({
  className,
  ...props
}: React.ComponentProps<"p">) => (
  <p
    data-slot="settings-row-description"
    className={cn(settingsRowDescriptionClass, className)}
    {...props}
  />
);

/** The control at a row's end: a field, a select, a switch or buttons. */
const SettingsRowControl = ({
  className,
  ...props
}: React.ComponentProps<"div">) => (
  <div
    data-slot="settings-row-control"
    className={cn(settingsRowControlClass, className)}
    {...props}
  />
);

/**
 * A part of a card that is not a row, such as a form that opens under a
 * row or a list the section holds: 16 px inside.
 */
const SettingsCardBody = ({
  className,
  ...props
}: React.ComponentProps<"div">) => (
  <div
    data-slot="settings-card-body"
    className={cn(settingsCardBodyClass, className)}
    {...props}
  />
);

export {
  SettingsCard,
  SettingsCardBody,
  SettingsPage,
  SettingsRow,
  SettingsRowControl,
  SettingsRowDescription,
  SettingsRowLabel,
  SettingsRowText,
  SettingsSection,
  SettingsSectionDescription,
  SettingsSectionHeader,
  SettingsSectionTitle,
};
