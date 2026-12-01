import { Atom } from "effect/reactivity";

import type { PickedSkill } from "#agent/timeline.ts";
import type { Refusal } from "#api/refusals.ts";

// What the person is writing in a conversation, and the message on its
// way: kept while the tab lives (`Atom.keepAlive`), so the page and the
// panel show the same draft, and a message sent in one goes on when the
// other closes. A message whose answer was lost keeps its id for its next
// try with the same words (`retry`, `messageIdFor`), so the model writes
// it once.

/** A message whose answer was lost, by its id and its words. */
export interface Retry {
  readonly messageId: string;
  readonly text: string;
}

export interface Draft {
  readonly text: string;
  readonly skills: readonly PickedSkill[];
  /** A message is on its way. */
  readonly sending: boolean;
  /** Why the last message was not sent; null once sent. */
  readonly refusal: Refusal | null;
  /** A message whose answer was lost, to send again under its id. */
  readonly retry: Retry | null;
}

export const emptyDraft: Draft = {
  refusal: null,
  retry: null,
  sending: false,
  skills: [],
  text: "",
};

/** The key of a conversation not started yet, one a workspace. */
export const newChatKey = (workspaceId: string): string => `new:${workspaceId}`;

/** A conversation's draft, by its id (or `newChatKey`). */
export const draftAtom = Atom.family((_key: string) =>
  Atom.make<Draft>(emptyDraft).pipe(Atom.keepAlive)
);

/** The draft once its message is on its way: the field empties. */
export const sendingFrom = (draft: Draft): Draft => ({
  ...draft,
  refusal: null,
  sending: true,
  skills: [],
  text: "",
});

/**
 * The draft once its message went: what the person wrote meanwhile
 * stays.
 */
export const sentFrom = (draft: Draft): Draft => ({
  ...draft,
  refusal: null,
  retry: null,
  sending: false,
});

/**
 * The draft once its message was refused: the words and skills back in
 * the field, unless the person wrote again meanwhile, and the refusal;
 * the message's id kept, with its words, when its answer was lost.
 */
export const refusedFrom = (
  draft: Draft,
  sent: { readonly text: string; readonly skills: readonly PickedSkill[] },
  refusal: Refusal,
  messageId: string
): Draft => {
  const untouched = draft.text === "" && draft.skills.length === 0;

  return {
    refusal,
    retry: refusal._tag === "Unknown" ? { messageId, text: sent.text } : null,
    sending: false,
    skills: untouched ? sent.skills : draft.skills,
    text: untouched ? sent.text : draft.text,
  };
};

/**
 * The id a message goes with: the lost one's when its words are the same,
 * a new one (`fresh`) otherwise.
 */
export const messageIdFor = (
  draft: Draft,
  text: string,
  fresh: () => string
): string =>
  draft.retry !== null && draft.retry.text === text
    ? draft.retry.messageId
    : fresh();
