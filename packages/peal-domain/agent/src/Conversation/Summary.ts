import * as Schema from "effect/Schema";
import type { ConversationState } from "./ConversationState.ts";

/** What a conversation's commands reply: its title, its star and how many messages it holds. */
export const Summary = {
  title: Schema.NullOr(Schema.String),
  starred: Schema.Boolean,
  messages: Schema.Int,
};

const isList = (
  state: ConversationState | ReadonlyArray<ConversationState>,
): state is ReadonlyArray<ConversationState> => Array.isArray(state);

/** A conversation's summary, from its state (or, as a decision's reply is typed, a list holding it). */
export const summaryOf = (given: ConversationState | ReadonlyArray<ConversationState>) => {
  const state: ConversationState = isList(given) ? (given[0] ?? { _tag: "Unstarted" }) : given;
  return state._tag === "Open"
    ? { title: state.title, starred: state.starred, messages: state.messages }
    : { title: null, starred: false, messages: 0 };
};
