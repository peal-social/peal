import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { cx } from "../tokens/cx.ts";
import { PealButton } from "./PealButton.ts";
import { PealCopyButton } from "./PealCopyButton.ts";
import { PealIcon, pealIcons } from "./PealIcon.ts";

export interface PealIdentityFieldBase<M> {
  readonly hint?: string;
  readonly id: string;
  readonly label: string;
  readonly onInput: (value: string) => M;
  readonly placeholder?: string;
  readonly prefix?: string;
  readonly type?: "text" | "email";
  readonly value: string;
}

export interface PealIdentityCardOptions<
  M,
  P extends View.Children<M> = [],
  C extends View.Children<M> = [],
> {
  readonly description: string;
  readonly dirty: boolean;
  readonly footerHint: string;
  readonly idCopied: boolean;
  readonly idCopyAriaLabel: string;
  readonly idFieldId: string;
  readonly idHint?: string;
  readonly idLabel: string;
  readonly idValue: string;
  readonly key?: string;
  readonly mediaControls: C;
  readonly mediaDescription: string;
  readonly mediaEditAriaLabel: string;
  readonly mediaLabel: string;
  readonly mediaMenuOpen: boolean;
  readonly mediaPreview: P;
  readonly nameField: PealIdentityFieldBase<M>;
  readonly onCloseMediaMenu: M;
  readonly onCopyId: M;
  readonly onSave: M;
  readonly onSelectMediaFile?: (filename: string) => M;
  readonly onToggleMediaMenu: M;
  readonly secondaryField: PealIdentityFieldBase<M>;
  readonly title: string;
}

/**
 * Unified identity settings card shared by both Workspace General (`Name`, `Slug`, `ID`, `Logo`)
 * and Account General (`Name`, `Email`, `ID`, `Avatar`).
 * Uses shadcn Field + InputGroup grammar with a single atomic dirty-state `Save Changes` footer.
 */
export const PealIdentitySettingsCard = <
  M,
  P extends View.Children<M> = [],
  C extends View.Children<M> = [],
>(
  h: Html.H<M>,
  options: PealIdentityCardOptions<M, P, C>,
) => {
  const root = options.key === undefined ? h.section : h.section.key(options.key);
  const { nameField, onSelectMediaFile, secondaryField } = options;

  const renderInputField = (field: PealIdentityFieldBase<M>) => {
    const hintId = field.hint !== undefined ? `${field.id}-hint` : undefined;

    return h.div.class("space-y-1.5").children(
      h.label
        .attr("for", field.id)
        .class("block text-[13px] font-medium text-foreground")
        .children(field.label),
      field.prefix !== undefined
        ? h.div
            .class(
              "flex min-h-9.5 overflow-hidden rounded-xl border border-gray-200 bg-white transition-[border-color,box-shadow] duration-150 focus-within:border-[#415eee] focus-within:ring-2 focus-within:ring-[#415eee]/15 dark:border-obsidian-700 dark:bg-obsidian-800 dark:focus-within:border-[#415eee]",
            )
            .children(
              h.span
                .class(
                  "inline-flex shrink-0 items-center border-r border-border bg-sidebar px-3 font-mono text-xs text-muted-foreground select-none",
                )
                .children(field.prefix),
              h.input
                .attrs({
                  "aria-describedby": hintId,
                  "data-slot": "input",
                  id: field.id,
                  name: field.id,
                  placeholder: field.placeholder,
                  type: field.type ?? "text",
                })
                .class(
                  "min-w-0 flex-1 bg-transparent px-3 font-mono text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none",
                )
                .value(field.value)
                .on("input", ({ value }) => field.onInput(value)),
            )
        : h.input
            .attrs({
              "aria-describedby": hintId,
              "data-slot": "input",
              id: field.id,
              name: field.id,
              placeholder: field.placeholder,
              type: field.type ?? "text",
            })
            .class(
              "block h-9.5 w-full rounded-xl border border-gray-200 bg-white px-3 text-[13.5px] text-foreground placeholder:text-muted-foreground transition-[border-color,box-shadow] duration-150 focus:border-[#415eee] focus:outline-none focus:ring-2 focus:ring-[#415eee]/15 dark:border-obsidian-700 dark:bg-obsidian-800 dark:focus:border-[#415eee]",
            )
            .value(field.value)
            .on("input", ({ value }) => field.onInput(value)),
      field.hint !== undefined &&
        h.p.attr("id", hintId).class("text-xs text-muted-foreground").children(field.hint),
    );
  };

  return root
    .class(
      "rounded-2xl border border-gray-200 bg-white dark:border-obsidian-700 dark:bg-obsidian-900",
    )
    .children(
      // Header + Interactive Logo / Avatar Trigger & Anchored Picker Popover
      h.div
        .class("rounded-t-2xl border-b border-gray-200 px-6 py-5 dark:border-obsidian-700")
        .children(
          h.div
            .class("flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between")
            .children(
              h.div
                .class("min-w-0 space-y-1")
                .children(
                  h.h2
                    .class("text-[16px] font-semibold tracking-[-0.015em] text-foreground")
                    .children(options.title),
                  h.p
                    .class("text-[13.5px] leading-relaxed text-muted-foreground")
                    .children(options.description),
                ),
              (options.mediaMenuOpen
                ? h.div
                    .class("relative shrink-0 self-start sm:self-center")
                    .on(
                      "keydown",
                      ({ key }) => (key === "Escape" ? options.onCloseMediaMenu : undefined),
                      {
                        preventDefault: true,
                      },
                    )
                : h.div.class("relative shrink-0 self-start sm:self-center")
              ).children(
                h.button
                  .attrs({
                    "aria-expanded": options.mediaMenuOpen ? "true" : "false",
                    "aria-haspopup": "dialog",
                    "aria-label": options.mediaEditAriaLabel,
                    title: options.mediaEditAriaLabel,
                    type: "button",
                  })
                  .class(
                    "group relative inline-flex shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:ring-offset-2 focus-visible:ring-offset-card cursor-pointer",
                  )
                  .on("click", options.onToggleMediaMenu)
                  .children(
                    options.mediaPreview,
                    h.span
                      .attr("aria-hidden", "true")
                      .class(
                        "pointer-events-none absolute inset-0 flex items-center justify-center rounded-full bg-black/45 text-white opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100",
                      )
                      .children(PealIcon(h, pealIcons.camera, "h-4 w-4")),
                  ),
                options.mediaMenuOpen &&
                  h.div
                    .attrs({ "aria-hidden": "true" })
                    .class("fixed inset-0 z-30 bg-transparent")
                    .on("click", options.onCloseMediaMenu),
                options.mediaMenuOpen &&
                  h.div
                    .attrs({ "aria-label": options.mediaLabel, role: "dialog" })
                    .class(
                      "absolute top-full left-0 z-40 mt-2 w-64 rounded-xl border border-border bg-card p-3.5 shadow-xl shadow-zinc-950/12 sm:right-0 sm:left-auto dark:shadow-black/60",
                    )
                    .children(
                      h.p
                        .class("text-[12.5px] font-medium text-foreground")
                        .children(options.mediaLabel),
                      h.div
                        .class("mt-2.5 flex flex-wrap items-center gap-2")
                        .children(options.mediaControls),
                      h.p
                        .class("mt-2.5 text-xs leading-relaxed text-muted-foreground")
                        .children(options.mediaDescription),
                      onSelectMediaFile !== undefined &&
                        h.div.class("mt-3 border-t border-border pt-3").children(
                          h.label
                            .attrs({ "data-slot": "button" })
                            .class(
                              "inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted focus-within:ring-2 focus-within:ring-zinc-900/15 focus-within:ring-offset-1 focus-within:ring-offset-card dark:focus-within:ring-zinc-400/25 cursor-pointer",
                            )
                            .children(
                              PealIcon(h, pealIcons.upload, "h-3.5 w-3.5 text-muted-foreground"),
                              "Upload image",
                              h.input
                                .attrs({
                                  accept: "image/png,image/jpeg,image/webp",
                                  type: "file",
                                })
                                .class("sr-only")
                                .value("")
                                .on("change", ({ files, value }) => {
                                  const candidate =
                                    files[0]?.name ?? value.split(/[\\/]/u).pop() ?? "";
                                  const fileName = candidate.trim();

                                  return fileName.length > 0
                                    ? onSelectMediaFile(fileName)
                                    : undefined;
                                }),
                            ),
                        ),
                    ),
              ),
            ),
        ),

      // Unified FieldGroup Body: Name, Slug/Email, and copyable ID
      h.div.class("space-y-5 p-6").children(
        h.div
          .class("grid grid-cols-1 gap-5 sm:grid-cols-2")
          .children(renderInputField(nameField), renderInputField(secondaryField)),

        h.div.class("border-t border-border pt-5").children(
          // Read-only copyable ID InputGroup
          h.div.class("max-w-md space-y-1.5").children(
            h.label
              .attr("for", options.idFieldId)
              .class("block text-[13px] font-medium text-foreground")
              .children(options.idLabel),
            h.div
              .class(
                "flex min-h-9.5 items-center gap-1.5 rounded-xl border border-gray-200 bg-gray-50/70 py-1 pr-1 pl-3 transition-[border-color,box-shadow] duration-150 focus-within:border-[#415eee] focus-within:ring-2 focus-within:ring-[#415eee]/15 dark:border-obsidian-700 dark:bg-obsidian-950/60",
              )
              .children(
                h.input
                  .attrs({
                    "aria-describedby":
                      options.idHint !== undefined ? `${options.idFieldId}-hint` : undefined,
                    "data-slot": "input",
                    id: options.idFieldId,
                    name: options.idFieldId,
                    readonly: "",
                    type: "text",
                  })
                  .class(
                    "min-w-0 flex-1 bg-transparent font-mono text-xs text-muted-foreground focus:outline-none",
                  )
                  .value(options.idValue),
                PealCopyButton(h, {
                  ariaLabel: options.idCopyAriaLabel,
                  copied: options.idCopied,
                  onCopy: options.onCopyId,
                }),
              ),
            options.idHint !== undefined &&
              h.p
                .attr("id", `${options.idFieldId}-hint`)
                .class("text-xs text-muted-foreground")
                .children(options.idHint),
          ),
        ),
      ),

      // Single atomic Save Changes footer strip
      h.footer
        .class(
          cx(
            "flex flex-wrap items-center justify-between gap-3 rounded-b-2xl border-t border-gray-200 bg-gray-50/80 px-6 py-3.5 dark:border-obsidian-700 dark:bg-obsidian-950/50",
          ),
        )
        .children(
          h.p.class("text-xs text-muted-foreground").children(options.footerHint),
          PealButton(h, {
            children: ["Save Changes"],
            disabled: !options.dirty,
            onPress: options.onSave,
            size: "sm",
            variant: "primary",
          }),
        ),
    );
};
