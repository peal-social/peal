import { Effect } from "effect";
import { BrowserStorage } from "#browser/storage.ts";

// What the browser keeps of a person's work in a workspace (the Studio's
// draft, the agent panel's tabs, the analytics board) is keyed by the
// person and the workspace, `peal.<kind>.<userId>.<workspaceId>`: on a
// shared computer, the next member of the same workspace loads none of
// it, and the person finds their own again once back. Keys an older page
// named by the workspace alone are never read, and dropped as found.
// Deleting the account forgets all of the person's (`forgetPersonKeysEffect`).

/** What the browser keeps per person and workspace. */
export type KeptKind = "agent-panel" | "analytics-board" | "studio-draft";

/**
 * Where an older page kept each kind under the workspace alone, which
 * anyone signed in to it would have loaded.
 */
const workspaceKeys: Readonly<Record<KeptKind, (workspaceId: string) => string>> = {
  "agent-panel": (workspaceId) => `peal.agent-panel.${workspaceId}`,
  "analytics-board": (workspaceId) => `peal.analytics.board.${workspaceId}`,
  "studio-draft": (workspaceId) => `peal.studio-draft.${workspaceId}`,
};

const keptKinds: readonly KeptKind[] = ["agent-panel", "analytics-board", "studio-draft"];

/** Whose work it is, and in which workspace. */
export interface KeptFor {
  readonly userId: string;
  readonly workspaceId: string;
}

/** Where the browser keeps a person's work of a kind in a workspace. */
export const personKeyOf = (kind: KeptKind, { userId, workspaceId }: KeptFor): string =>
  `peal.${kind}.${userId}.${workspaceId}`;

/**
 * Drops what an older page kept of this kind under the workspace alone,
 * which anyone signed in to it would have loaded.
 */
export const dropWorkspaceKeyEffect = (
  kind: KeptKind,
  workspaceId: string,
): Effect.Effect<void, never, BrowserStorage> =>
  Effect.gen(function* dropKey() {
    const { local } = yield* BrowserStorage;

    yield* local.remove(workspaceKeys[kind](workspaceId)).pipe(Effect.ignore);
  });

/**
 * Forgets everything the browser keeps of the person, in every
 * workspace: once their account is deleted or they sign out.
 */
export const forgetPersonKeysEffect = (
  userId: string,
): Effect.Effect<void, never, BrowserStorage> =>
  Effect.gen(function* forgetKeys() {
    const { local } = yield* BrowserStorage;
    const prefixes = keptKinds.map((kind) => `peal.${kind}.${userId}.`);

    yield* Effect.forEach(prefixes, (prefix) => local.clearPrefix(prefix).pipe(Effect.ignore), {
      concurrency: 1,
      discard: true,
    });
  });
