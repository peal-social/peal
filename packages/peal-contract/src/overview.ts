import { Schema } from "effect";

// One reason for now: a list of one would be written as a union of one.
export const OverviewRefusalSchema = Schema.Literal("twoStepRequired").annotate(
  {
    description:
      "Why a workspace shows no figure. `twoStepRequired`: the workspace requires two-step verification, and the person's account does not have it on.",
    identifier: "OverviewRefusal",
  }
);

export type OverviewRefusal = typeof OverviewRefusalSchema.Type;

export const OverviewPostsSchema = Schema.Struct({
  awaitingApproval: Schema.Int.annotateKey({
    description: "How many posts wait for an approval.",
  }),
  failedLast7Days: Schema.Int.annotateKey({
    description:
      "How many posts finished in the last 7 days with a channel that failed (the outcomes `failed` and `partiallyPublished`).",
  }),
  mayApprove: Schema.Boolean.annotateKey({
    description: "Whether the caller may approve the posts that wait.",
  }),
  scheduledNext7Days: Schema.Int.annotateKey({
    description: "How many posts go out in the next 7 days.",
  }),
  unconfirmedLast7Days: Schema.Int.annotateKey({
    description:
      "How many posts finished in the last 7 days with a channel that may have them live and must be checked (the outcome `unconfirmed`).",
  }),
}).annotate({
  description: "A workspace's posts that need someone, counted.",
  identifier: "OverviewPosts",
});

export type OverviewPosts = typeof OverviewPostsSchema.Type;

export const OverviewChannelsSchema = Schema.Struct({
  connected: Schema.Int.annotateKey({
    description: "How many channels the workspace has connected.",
  }),
  off: Schema.Int.annotateKey({
    description: "How many of them are turned off.",
  }),
  toReconnect: Schema.Int.annotateKey({
    description: "How many of them must be reconnected.",
  }),
}).annotate({
  description:
    "A workspace's channels, those to reconnect, and those turned off, counted.",
  identifier: "OverviewChannels",
});

export type OverviewChannels = typeof OverviewChannelsSchema.Type;

export const OverviewInboxSchema = Schema.Struct({
  unanswered: Schema.Int.annotateKey({
    description:
      "How many threads of the inbox have a comment waiting for an answer.",
  }),
}).annotate({
  description: "A workspace's inbox threads that wait for an answer, counted.",
  identifier: "OverviewInbox",
});

export type OverviewInbox = typeof OverviewInboxSchema.Type;
