import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { NameKey } from "./Name.id.ts";

/** A saved thing took the name, in the decision that created or renamed it. */
export class NameTaken extends Domain.Event("NameTaken", { itemId: Schema.String }) {}

/** The thing that held the name was renamed or removed. */
export class NameFreed extends Domain.Event("NameFreed", { itemId: Schema.String }) {}

/**
 * Let a name go: its thing was renamed or removed. Sent by the `Tidying`
 * policy. A name another thing took since stays its.
 */
export class FreeName extends Domain.Command(
  "FreeName",
  { input: { nameKey: NameKey, itemId: Schema.String }, events: [NameFreed] },
  { description: "Lets a saved thing's former name go. A name another thing holds stays its." },
) {}

/** Another of the workspace's things of this kind has the name, whatever its case. */
export class NameInUse extends Domain.Rejection(
  "NameInUse",
  { name: Schema.String },
  {
    httpApiStatus: 409,
    description: "Another of the workspace's things of this kind has this name, whatever its case.",
  },
) {}

export const NameState = Schema.Union([
  Schema.TaggedStruct("Free", {}),
  Schema.TaggedStruct("Taken", { itemId: Schema.String }),
]);
export type NameState = typeof NameState.Type;

/**
 * One name of one kind in one workspace, and the thing that holds it: the
 * value kept unique has an aggregate of its own, and every decision that
 * gives a thing a name reads it, so two things asking for one name at once
 * cannot both get it.
 */
export class Name extends Domain.Aggregate(
  "Name",
  {
    id: NameKey,
    state: NameState,
    initial: { _tag: "Free" },
    events: [NameTaken],
    commands: [FreeName],
    keyOf: (command) => command.nameKey,
    decide: {
      FreeName: (name, cmd) =>
        name._tag === "Taken" && name.itemId === cmd.itemId
          ? [NameFreed.make({ itemId: cmd.itemId })]
          : [],
    },
    evolve: {
      NameTaken: (_, e) => ({ _tag: "Taken" as const, itemId: e.itemId }),
      NameFreed: () => ({ _tag: "Free" as const }),
    },
  },
  { description: "One name a workspace gave a saved thing, and the thing that holds it." },
) {}

/** Whether the name is free for `itemId`: nobody holds it, or the thing itself. */
export const isFreeFor = (name: NameState, itemId: string): boolean =>
  name._tag === "Free" || name.itemId === itemId;
