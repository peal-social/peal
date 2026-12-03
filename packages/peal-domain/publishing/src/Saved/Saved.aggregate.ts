import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Kind } from "./Name.id.ts";

// The limits are the old server's (`domain/queue.ts`, `tag.ts`,
// `signature.ts`, `channel-set.ts` on main).

/** The most of each kind a workspace keeps, whatever its plan. */
export const limits: Readonly<Record<Kind, number>> = {
  queue: 20,
  tag: 100,
  signature: 50,
  set: 50,
};

/** A thing was saved: it counts against its kind's limit. */
export class Shelved extends Domain.Event("Shelved", { kind: Kind, itemId: Schema.String }) {}

/** A thing was removed: it no longer counts. */
export class Unshelved extends Domain.Event("Unshelved", { kind: Kind, itemId: Schema.String }) {}

/** The queue a post added to no queue in particular takes; null for none. */
export class DefaultQueueChosen extends Domain.Event("DefaultQueueChosen", {
  queueId: Schema.NullOr(Schema.String),
}) {}

/**
 * The default signature of a scope (`workspace`, `platform:<name>`,
 * `social-account:<id>`), added to new posts that ask for defaults; null for none.
 * `text` is the signature's text then: chosen again when a default's text
 * changes, so a new post is signed from the workspace's saved things alone.
 */
export class DefaultSignatureChosen extends Domain.Event("DefaultSignatureChosen", {
  scope: Schema.String,
  signatureId: Schema.NullOr(Schema.String),
  text: Schema.optionalKey(Schema.String),
}) {}

/** Stop counting a thing that was removed. Sent by the `Tidying` policy; one not counted changes nothing. */
export class Unshelve extends Domain.Command(
  "Unshelve",
  { input: { workspaceId: WorkspaceId, kind: Kind, itemId: Schema.String }, events: [Unshelved] },
  { description: "Stops counting a removed thing against its kind's limit." },
) {}

/** The workspace keeps as many of this kind as it may. */
export class LimitReached extends Domain.Rejection(
  "LimitReached",
  { kind: Kind, maximum: Schema.Int },
  {
    httpApiStatus: 409,
    description: "The workspace keeps as many of these as it may: remove one first.",
  },
) {}

export const SavedState = Schema.Struct({
  queue: Schema.Array(Schema.String),
  tag: Schema.Array(Schema.String),
  signature: Schema.Array(Schema.String),
  set: Schema.Array(Schema.String),
  defaultQueue: Schema.NullOr(Schema.String),
  defaultSignatures: Schema.Array(
    Schema.Struct({
      scope: Schema.String,
      signatureId: Schema.String,
      text: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type SavedState = typeof SavedState.Type;

/**
 * What a workspace saved to write and file posts, as one count per kind
 * and its defaults: every decision that saves a thing reads it, so a
 * workspace never keeps more than its kind's limit, and has one default
 * queue and one default signature per scope at most.
 */
export class Saved extends Domain.Aggregate(
  "Saved",
  {
    id: WorkspaceId,
    state: SavedState,
    initial: {
      queue: [],
      tag: [],
      signature: [],
      set: [],
      defaultQueue: null,
      defaultSignatures: [],
    },
    events: [Shelved, DefaultQueueChosen, DefaultSignatureChosen],
    commands: [Unshelve],
    keyOf: (command) => command.workspaceId,
    decide: {
      Unshelve: (s, cmd) =>
        s[cmd.kind].includes(cmd.itemId)
          ? [Unshelved.make({ kind: cmd.kind, itemId: cmd.itemId })]
          : [],
    },
    evolve: {
      Shelved: (s, e) =>
        s[e.kind].includes(e.itemId) ? s : { ...s, [e.kind]: [...s[e.kind], e.itemId] },
      Unshelved: (s, e) => ({
        ...s,
        [e.kind]: s[e.kind].filter((id) => id !== e.itemId),
        defaultQueue: e.kind === "queue" && s.defaultQueue === e.itemId ? null : s.defaultQueue,
        defaultSignatures:
          e.kind === "signature"
            ? s.defaultSignatures.filter((each) => each.signatureId !== e.itemId)
            : s.defaultSignatures,
      }),
      DefaultQueueChosen: (s, e) => ({ ...s, defaultQueue: e.queueId }),
      DefaultSignatureChosen: (s, e) => ({
        ...s,
        defaultSignatures: [
          ...s.defaultSignatures.filter((each) => each.scope !== e.scope),
          ...(e.signatureId === null
            ? []
            : [
                {
                  scope: e.scope,
                  signatureId: e.signatureId,
                  ...(e.text === undefined ? {} : { text: e.text }),
                },
              ]),
        ],
      }),
    },
  },
  {
    description:
      "What a workspace saved to write and file posts, counted by kind, and its defaults.",
  },
) {}

/** Whether one more of a kind fits, for a thing not already counted. */
export const hasRoom = (s: SavedState, kind: Kind, itemId: string): boolean =>
  s[kind].includes(itemId) || s[kind].length < limits[kind];
