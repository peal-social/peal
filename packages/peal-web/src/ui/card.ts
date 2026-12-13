import type { Html } from "effect/ui/html";
import { cn } from "#lib/cn";
import { cardSurfaceClass } from "#ui/surface";

interface ClassOption {
  readonly class?: string | undefined;
}

export const Card = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("flex flex-col overflow-hidden", cardSurfaceClass, options.class));

export const CardHeader = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("flex items-start justify-between gap-3 px-4 pt-4 pb-2", options.class));

export const CardTitle = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.h3.class(cn("text-ink-primary m-0 text-[14px] leading-snug font-medium", options.class));

export const CardDescription = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.p.class(cn("text-ink-tertiary m-0 mt-0.5 text-xs leading-normal", options.class));

export const CardAction = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("flex shrink-0 items-center gap-1.5", options.class));

export const CardContent = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(cn("px-4 py-2", options.class));

export const CardFooter = <Msg>(h: Html.H<Msg>, options: ClassOption = {}) =>
  h.div.class(
    cn(
      "border-hairline flex items-center justify-between gap-2 border-t-[0.5px] px-4 py-3",
      options.class,
    ),
  );
