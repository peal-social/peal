import type { View } from "effect/ui";
import type { Html } from "effect/ui/html";
import { PealButton } from "./PealButton.ts";
import { PealCopyField, PealInput } from "./PealField.ts";
import { PealIcon, pealIcons } from "./PealIcon.ts";
import { popoverWrapper, renderDismissBackdrop } from "./popoverHelpers.ts";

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

  const renderInputField = (field: PealIdentityFieldBase<M>) =>
    PealInput(h, {
      ...(field.hint !== undefined ? { hint: field.hint } : {}),
      id: field.id,
      label: field.label,
      onInput: field.onInput,
      ...(field.placeholder !== undefined ? { placeholder: field.placeholder } : {}),
      ...(field.prefix !== undefined ? { prefix: field.prefix } : {}),
      ...(field.type !== undefined ? { type: field.type } : {}),
      value: field.value,
    });

  return root.class("rounded-xl border border-border bg-card").children(
    // Header + Interactive Logo / Avatar Trigger & Anchored Picker Popover
    h.div.class("rounded-t-xl border-b border-border px-6 py-5").children(
      h.div.class("flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between").children(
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
        popoverWrapper(
          h,
          "relative shrink-0 self-start sm:self-center",
          options.mediaMenuOpen,
          () => options.onCloseMediaMenu,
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
          options.mediaMenuOpen && renderDismissBackdrop(h, options.onCloseMediaMenu),
          options.mediaMenuOpen &&
            h.div
              .attrs({ "aria-label": options.mediaLabel, role: "dialog" })
              .class(
                "absolute top-full left-0 z-40 mt-2 w-64 rounded-xl border border-border bg-card p-3.5 shadow-xl shadow-zinc-950/12 sm:right-0 sm:left-auto dark:shadow-black/60",
              )
              .children(
                h.p.class("text-[12.5px] font-medium text-foreground").children(options.mediaLabel),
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
                            const candidate = files[0]?.name ?? value.split(/[\\/]/u).pop() ?? "";
                            const fileName = candidate.trim();

                            return fileName.length > 0 ? onSelectMediaFile(fileName) : undefined;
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
        PealCopyField(h, {
          className: "max-w-md",
          copied: options.idCopied,
          copyAriaLabel: options.idCopyAriaLabel,
          ...(options.idHint !== undefined ? { hint: options.idHint } : {}),
          id: options.idFieldId,
          label: options.idLabel,
          onCopy: options.onCopyId,
          value: options.idValue,
        }),
      ),
    ),

    // Single Atomic Footer with Dirty-State Save Button
    h.footer
      .class(
        "flex flex-wrap items-center justify-between gap-3 rounded-b-xl border-t border-border bg-sidebar px-6 py-3",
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
