import type { Component } from "effect/ui";
import type { Html } from "effect/ui/html";
import { type InputElement, Slider } from "effect/ui/kit";
import { cn } from "#lib/cn";
import { definedAttrs } from "#ui/surface";

export { Slider };

export type SliderParts = Component.Headless.Parts<typeof Slider>;

interface ClassOption {
  readonly class?: string | undefined;
}

type DivBuilder<Msg, R = never> = Html.Element<Msg, R, Html.EventsOf<"div">, HTMLDivElement, "div">;

type InputBuilder<Msg, R = never> = InputElement<Msg, R>;

export const SliderRoot = <Msg, R = never>(
  h: Html.H<Msg>,
  slider: SliderParts,
  options: ClassOption & {
    readonly label?: string | undefined;
    readonly element?: DivBuilder<Msg, R> | undefined;
  } = {},
) =>
  slider.root(
    (options.element ?? h.div)
      .attrs(definedAttrs({ "aria-label": options.label }))
      .class(
        cn(
          "flex w-full flex-col gap-2 select-none data-[orientation=vertical]:h-44 data-[orientation=vertical]:w-fit " +
            "data-[disabled]:opacity-50",
          options.class,
        ),
      ),
  );

export const SliderValue = <Msg>(h: Html.H<Msg>, slider: SliderParts, options: ClassOption = {}) =>
  slider.value(h.output.class(cn("text-xs tabular-nums text-ink-tertiary", options.class)));

export const SliderControl = <Msg>(
  h: Html.H<Msg>,
  slider: SliderParts,
  options: ClassOption = {},
) =>
  slider.control(
    h.div.class(
      cn(
        "relative flex touch-none items-center select-none " +
          "data-[orientation=horizontal]:h-5 data-[orientation=horizontal]:w-full " +
          "data-[orientation=vertical]:h-full data-[orientation=vertical]:w-5 data-[orientation=vertical]:flex-col",
        options.class,
      ),
    ),
  );

export const SliderTrack = <Msg>(h: Html.H<Msg>, slider: SliderParts, options: ClassOption = {}) =>
  slider.track(
    h.div.class(
      cn(
        "relative rounded-full bg-canvas ring-1 ring-inset ring-control " +
          "data-[orientation=horizontal]:h-1.5 data-[orientation=horizontal]:w-full " +
          "data-[orientation=vertical]:h-full data-[orientation=vertical]:w-1.5",
        options.class,
      ),
    ),
  );

export const SliderIndicator = <Msg>(
  h: Html.H<Msg>,
  slider: SliderParts,
  options: ClassOption = {},
) =>
  slider.indicator(
    h.div.class(
      cn(
        "absolute rounded-full bg-brand " +
          "data-[orientation=horizontal]:top-0 data-[orientation=horizontal]:left-[var(--slider-indicator-start)] " +
          "data-[orientation=horizontal]:h-full data-[orientation=horizontal]:w-[var(--slider-indicator-size)] " +
          "data-[orientation=vertical]:bottom-[var(--slider-indicator-start)] data-[orientation=vertical]:left-0 " +
          "data-[orientation=vertical]:h-[var(--slider-indicator-size)] data-[orientation=vertical]:w-full",
        options.class,
      ),
    ),
  );

export const SliderThumb = <Msg, R = never>(
  h: Html.H<Msg>,
  slider: SliderParts,
  options: ClassOption & {
    readonly index?: number | undefined;
    readonly label?: string | undefined;
    readonly name?: string | undefined;
    readonly input?: InputBuilder<Msg, R> | undefined;
  } = {},
) =>
  slider.thumb({
    index: options.index,
    element: h.div.class(
      cn(
        "absolute size-4 cursor-pointer rounded-full border-2 border-brand bg-white shadow-xs " +
          "transition-[scale,border-color] duration-[var(--peal-duration-fast)] ease-[var(--peal-ease-out)] " +
          "hover:scale-110 " +
          "focus-within:ring-2 focus-within:ring-[var(--peal-focus-ring)] focus-within:ring-offset-1 focus-within:ring-offset-canvas " +
          "data-[dragging]:scale-110 " +
          "data-[orientation=horizontal]:top-1/2 data-[orientation=horizontal]:left-[var(--slider-thumb-position)] " +
          "data-[orientation=horizontal]:-translate-x-1/2 data-[orientation=horizontal]:-translate-y-1/2 " +
          "data-[orientation=vertical]:bottom-[var(--slider-thumb-position)] data-[orientation=vertical]:left-1/2 " +
          "data-[orientation=vertical]:-translate-x-1/2 data-[orientation=vertical]:translate-y-1/2 " +
          "data-[disabled]:cursor-not-allowed",
        options.class,
      ),
    ),
    input: (options.input ?? h.input).attrs(
      definedAttrs({
        "aria-label": options.label,
        name: options.name,
      }),
    ),
  });
