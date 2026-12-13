import { Positioning } from "effect/ui/kit";

export { Positioning };

/** Standard Peal viewport collision padding (`8px`) for popovers, menus, and tooltips. */
export const pealCollisionPadding = 8;

/** Merges Peal's default collision padding into any `Positioning.PositionerOptions`. */
export const withPealPositioning = (
  options: Positioning.PositionerOptions = {},
): Positioning.PositionerOptions => ({
  collisionPadding: pealCollisionPadding,
  ...options,
});
