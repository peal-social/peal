import type { Component } from "effect/ui";
import {
  DirectionProvider,
  DirectionProviderDirection,
  DirectionProviderProps,
} from "effect/ui/kit";

export type DirectionProviderParts = Component.Headless.Parts<typeof DirectionProvider>;

export { DirectionProvider, DirectionProviderDirection, DirectionProviderProps };
