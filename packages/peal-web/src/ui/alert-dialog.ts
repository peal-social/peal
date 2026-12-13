import type { Html } from "effect/ui/html";
import { AlertDialog, type AlertDialogParts } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { Button, type ButtonSize, type ButtonVariant, buttonVariants } from "#ui/button";
import {
  DialogBackdrop,
  DialogDescription,
  DialogFooter,
  DialogPortal,
  DialogTitle,
  DialogViewport,
} from "#ui/dialog";
import { dialogPopupClass } from "#ui/surface";

export { AlertDialog };

export type { AlertDialogParts };

interface ClassOption {
  readonly class?: string | undefined;
}

export const AlertDialogPortal = DialogPortal;
export const AlertDialogBackdrop = DialogBackdrop;
export const AlertDialogViewport = DialogViewport;
export const AlertDialogTitle = DialogTitle;
export const AlertDialogDescription = DialogDescription;
export const AlertDialogFooter = DialogFooter;

export const AlertDialogTrigger = <Msg>(
  h: Html.H<Msg>,
  dialog: AlertDialogParts,
  options: ClassOption & {
    readonly id?: string | undefined;
    readonly variant?: ButtonVariant | undefined;
    readonly size?: ButtonSize | undefined;
  } = {},
) => {
  const base = h.button.class(
    buttonVariants({
      variant: options.variant ?? "outline",
      size: options.size ?? "sm",
      class: options.class,
    }),
  );
  return dialog.trigger(options.id === undefined ? base : base.id(options.id));
};

export const AlertDialogPopup = <Msg>(
  h: Html.H<Msg>,
  dialog: AlertDialogParts,
  options: ClassOption = {},
) =>
  dialog.popup(
    h.div.class(
      cn(
        dialogPopupClass,
        "shadow-palette my-auto max-h-[calc(100dvh-1.5rem)] w-full max-w-[420px] overflow-y-auto overscroll-contain p-5",
        options.class,
      ),
    ),
  );

/**
 * Styled close/cancel button bound to `dialog.close(...)` (emits `RequestedClose`).
 * Set `initialFocus: true` (default) to place initial keyboard focus on the safe cancel action.
 */
export const AlertDialogCancel = <Msg>(
  h: Html.H<Msg>,
  dialog: AlertDialogParts,
  options: ClassOption & {
    readonly variant?: ButtonVariant | undefined;
    readonly size?: ButtonSize | undefined;
    readonly disabled?: boolean | undefined;
    readonly initialFocus?: boolean | undefined;
  } = {},
) => {
  const closed = dialog.close(h.button);
  const target = options.initialFocus === false ? closed : dialog.initialFocus(closed);
  return Button(h, {
    element: target,
    variant: options.variant ?? "outline",
    size: options.size ?? "sm",
    class: options.class,
    ...(options.disabled === true ? { props: { disabled: true } } : {}),
  });
};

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
