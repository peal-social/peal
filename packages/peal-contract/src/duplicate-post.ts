import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

/**
 * How close two posts with the same content on one channel must be, by the
 * times they go out, for the second to be refused: less than this many
 * hours, the shortest day a time zone has.
 */
export const duplicateWindowHours = 23;

export const DuplicateOnChannelSchema = Schema.Struct({
  channelId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description: "The id of the channel that already has the content.",
  }),
  postId: Schema.String.annotate({ format: "uuid" }).annotateKey({
    description:
      "The id of the earliest post that sends the content to that channel within the window.",
  }),
}).annotate({
  description:
    "A channel that already has the content, and the post that sends it.",
  identifier: "DuplicateOnChannel",
});

export type DuplicateOnChannel = typeof DuplicateOnChannelSchema.Type;

export class DuplicatePost extends Schema.TaggedError<DuplicatePost>()(
  "DuplicatePost",
  {
    ...errorEnvelope,
    duplicates: Schema.Array(DuplicateOnChannelSchema).annotateKey({
      description:
        "One entry per channel that has the content, with the earliest post that sends it there in that time. Empty when another row of the same imported file has it, which is no post yet: `message` names the row.",
    }),
  },
  {
    description: `Another post of the workspace sends the same content (the text the channel receives and the same media, in the same order) to some of the same channels, less than ${duplicateWindowHours} hours from this one's time: nothing was made. \`duplicates\` names each such channel and that post. Only posts that go out or went out count, those that wait for an approval among them: not drafts, cancelled posts, nor a channel where the post failed. When it is meant, send the request again with \`allowDuplicate: true\`.`,
    httpApiStatus: 409,
  }
) {}
