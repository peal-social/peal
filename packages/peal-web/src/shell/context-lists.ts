import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

// The inbox's list and the agent's chat list sit in the contextual sidebar
// wider than 880px and in the drawer at 880px and narrower, while the item
// they open shows in the panel (DESIGN.md, Contextual sidebar). Neither is
// inside the other, so what they share lives in headless owners around the
// workspace frame (`App.ts`, beside `PostActions`): the inbox's list choices
// that are not in its address, and the agent's "New chat" requests.

export const InboxOrderSchema = Schema.Literals(["recent", "unanswered"]);

const InboxListPrefsModel = Schema.Struct({
  /** Display: newest first, or what waits for a reply first. */
  order: InboxOrderSchema,
  /** The Filter popover's text filter. */
  search: Schema.String,
  /** Messages: unread conversations only. */
  unreadOnly: Schema.Boolean,
  /** Reviews: waiting reviews only. */
  waitingReviews: Schema.Boolean,
});

export type InboxListPrefsState = typeof InboxListPrefsModel.Type;

export const inboxListDefaults: InboxListPrefsState = {
  order: "recent",
  search: "",
  unreadOnly: false,
  waitingReviews: false,
};

export const InboxListPrefsMsg = UiSchema.TaggedEnum({
  ChangedOrder: { order: InboxOrderSchema },
  ChangedSearch: { value: Schema.String },
  Cleared: {},
  ToggledUnreadOnly: { pressed: Schema.Boolean },
  ToggledWaitingReviews: { pressed: Schema.Boolean },
});

/**
 * The inbox list's choices that are not in its address (the address holds
 * the view, the channel and "Waiting for an answer" on comments), shared by
 * the list in the contextual sidebar and the one in the drawer, so a choice
 * made in one holds in the other and survives the drawer closing.
 */
export const InboxListPrefs = Html.component({
  message: InboxListPrefsMsg,
  model: InboxListPrefsModel,
  name: "InboxListPrefs",
  props: Schema.Struct({}),
  restore: false,
  shares: {
    receives: [
      "ChangedOrder",
      "ChangedSearch",
      "Cleared",
      "ToggledUnreadOnly",
      "ToggledWaitingReviews",
    ],
    value: ({ model }) => model,
  },
}).make({
  init: () => inboxListDefaults,
  update: {
    ChangedOrder: ($, { order }) => $.evolve({ order }),
    ChangedSearch: ($, { value }) => $.evolve({ search: value }),
    Cleared: ($) => $.evolve({ search: "", unreadOnly: false, waitingReviews: false }),
    ToggledUnreadOnly: ($, { pressed }) => $.evolve({ unreadOnly: pressed }),
    ToggledWaitingReviews: ($, { pressed }) => $.evolve({ waitingReviews: pressed }),
  },
});

export const AgentNewChatMsg = UiSchema.TaggedEnum({ Requested: {} });

/**
 * "New chat" in the agent's chat list (the contextual sidebar's compose
 * button, the drawer's first row): how many times it was pressed. The
 * agent's page hears each change and starts over with an empty composer,
 * unless a message is on its way (DESIGN.md, Agent).
 */
export const AgentNewChat = Html.component({
  message: AgentNewChatMsg,
  model: Schema.Finite,
  name: "AgentNewChat",
  props: Schema.Struct({}),
  restore: false,
  shares: {
    receives: ["Requested"],
    value: ({ model }) => model,
  },
}).make({
  init: () => 0,
  update: {
    Requested: ($) => $.set($.model + 1),
  },
});
