import { Schema } from "effect";

export const POINTER_MOVE_THRESHOLD_PX = 4;

export const InputModality = Schema.Literals(["keyboard", "pointer"]);

export type InputModality = typeof InputModality.Type;

export const ModalityState = Schema.Struct({
  lastPointerX: Schema.NullOr(Schema.Number),
  lastPointerY: Schema.NullOr(Schema.Number),
  modality: InputModality,
});

export type ModalityState = typeof ModalityState.Type;

export const initialModality: ModalityState = {
  lastPointerX: null,
  lastPointerY: null,
  modality: "pointer",
};

/**
 * Transitions modality to `"keyboard"` and clears any prior pointer origin on
 * every list/palette navigation key so sub-threshold pointer jitter cannot
 * accumulate across keypresses and hijack active focus.
 */
export const onKeyboardNav = (state: ModalityState): ModalityState =>
  state.modality === "keyboard" && state.lastPointerX === null && state.lastPointerY === null
    ? state
    : { lastPointerX: null, lastPointerY: null, modality: "keyboard" };

/**
 * Records pointer movement and unlocks `"pointer"` hover only once the pointer
 * physically moves at least `POINTER_MOVE_THRESHOLD_PX` Manhattan distance.
 * Returns `state` unchanged when already in `"pointer"` mode to avoid high-rate
 * state updates on routine mouse movement.
 */
export const onPointerMove = (state: ModalityState, x: number, y: number): ModalityState => {
  if (state.modality === "pointer") {
    return state;
  }

  if (state.lastPointerX === null || state.lastPointerY === null) {
    return { lastPointerX: x, lastPointerY: y, modality: "keyboard" };
  }

  const distance = Math.abs(x - state.lastPointerX) + Math.abs(y - state.lastPointerY);

  if (distance >= POINTER_MOVE_THRESHOLD_PX) {
    return { lastPointerX: x, lastPointerY: y, modality: "pointer" };
  }

  return state;
};

/** Explicit pointer clicks always switch back to pointer modality. */
export const onPointerPress = (
  x: number | null = null,
  y: number | null = null,
): ModalityState => ({
  lastPointerX: x,
  lastPointerY: y,
  modality: "pointer",
});

/** True when row `pointerenter` should update the active cursor. */
export const shouldAllowPointerHover = (state: ModalityState): boolean =>
  state.modality === "pointer";
