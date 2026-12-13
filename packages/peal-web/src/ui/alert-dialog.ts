import type { Html } from "effect/ui/html";
import type { AlertDialogParts } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { Button, type ButtonSize, type ButtonVariant } from "#ui/button";
import {
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { dialogPopupClass } from "#ui/surface";

export type { AlertDialogParts };

interface ClassOption {
  readonly class?: string | undefined;
}

export const AlertDialogBackdrop = DialogBackdrop;
export const AlertDialogViewport = DialogViewport;
export const AlertDialogTitle = DialogTitle;
export const AlertDialogDescription = DialogDescription;
export const AlertDialogFooter = DialogFooter;

export const AlertDialogPopup = <Msg>(
  h: Html.H<Msg>,
  dialog: AlertDialogParts,
  options: ClassOption = {},
) =>
  dialog.popup(
    h.div.class(
      cn(
        dialogPopupClass,
        "my-auto max-h-[calc(100dvh-1.5rem)] w-full max-w-[420px] overflow-y-auto overscroll-contain p-5 shadow-palette",
        options.class,
      ),
    ),
  );

export const AlertDialogCancel = <Msg>(
  h: Html.H<Msg>,
  dialog: AlertDialogParts,
  options: ClassOption & {
    readonly variant?: ButtonVariant | undefined;
    readonly size?: ButtonSize | undefined;
    readonly disabled?: boolean | undefined;
    readonly onPress?: Msg | undefined;
  } = {},
) =>
  Button(h, {
    element: dialog.close(h.button),
    variant: options.variant ?? "outline",
    size: options.size ?? "sm",
    class: options.class,
    ...(options.disabled === true ? { props: { disabled: true } } : {}),
    onPress: options.onPress,
  });

export const AlertDialogAction = <Msg>(
  h: Html.H<Msg>,
  options: ClassOption & {
    readonly variant?: ButtonVariant | undefined;
    readonly size?: ButtonSize | undefined;
    readonly disabled?: boolean | undefined;
    readonly onPress?: Msg | undefined;
  } = {},
) =>
  Button(h, {
    variant: options.variant ?? "destructive",
    size: options.size ?? "sm",
    class: options.class,
    ...(options.disabled === true ? { props: { disabled: true } } : {}),
    onPress: options.onPress,
  });
