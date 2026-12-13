import * as Effect from "effect/Effect";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { memberInPerson, memberWith } from "peal-domain-shared/Permission";
import { useAssistant } from "../Permissions.ts";
import { ConversationNotFound } from "./ConversationNotFound.rejection.ts";
import type { ConversationState } from "./ConversationState.ts";

/** The open conversation and the caller, when the caller is its author in its workspace; ConversationNotFound otherwise. */
const ownerOf = Effect.fn(function* (state: ConversationState) {
  const actor = yield* CurrentActor;
  if (
    state._tag !== "Open" ||
    actor._tag !== "Member" ||
    actor.workspaceId !== state.workspaceId ||
    actor.userId !== state.userId
  ) {
    return yield* ConversationNotFound.make();
  }

  return state;
});

/**
 * The open conversation, when the caller is its author in its workspace
 * and may use the agent; ConversationNotFound for anyone else, so another
 * person's conversation reads as none. Their agent's session, acting as
 * them, passes too.
 */
export const authorOf = Effect.fn(function* (state: ConversationState) {
  const open = yield* ownerOf(state);
  const member = yield* memberWith(useAssistant, open.workspaceId);

  return { open, member };
});

/**
 * Like {@link authorOf}, and only the person in their own session: what
 * the person decides (approving, rejecting, starring, deleting, writing).
 */
export const authorInPerson = Effect.fn(function* (state: ConversationState) {
  const open = yield* ownerOf(state);
  const member = yield* memberInPerson(useAssistant, open.workspaceId);

  return { open, member };
});
