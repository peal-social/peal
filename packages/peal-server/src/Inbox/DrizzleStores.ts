import type * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Redacted from "effect/Redacted";
import {
  DrizzleCommentStore,
  DrizzleMentionStore,
  DrizzleReviewLocations,
  DrizzleReviewStore,
  DrizzleThreadIndex,
} from "./stores/DrizzleCommentStores.ts";
import {
  DrizzleBroadcastStore,
  DrizzleContactStore,
  DrizzleInboxAnalyticsStore,
} from "./stores/DrizzleContactBroadcastStores.ts";
import {
  DrizzleConversationStore,
  DrizzleMailboxIndex,
  DrizzleMatchIndex,
} from "./stores/DrizzleConversationStores.ts";

export {
  DrizzleBroadcastStore,
  DrizzleCommentStore,
  DrizzleContactStore,
  DrizzleConversationStore,
  DrizzleMailboxIndex,
  DrizzleMatchIndex,
  DrizzleMentionStore,
  DrizzleReviewLocations,
  DrizzleReviewStore,
  DrizzleThreadIndex,
};

export const DrizzleInboxStores = <E, R>(url: Effect.Effect<Redacted.Redacted<string>, E, R>) =>
  Layer.mergeAll(
    DrizzleThreadIndex(url),
    DrizzleCommentStore(url),
    DrizzleReviewStore(url),
    DrizzleMentionStore(url),
    DrizzleContactStore(url),
    DrizzleBroadcastStore(url),
    DrizzleConversationStore(url),
    DrizzleInboxAnalyticsStore(url),
    DrizzleMailboxIndex(url),
    DrizzleMatchIndex(url),
    DrizzleReviewLocations(url),
  );
