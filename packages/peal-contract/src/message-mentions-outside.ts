import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class MessageMentionsOutside extends Schema.TaggedError<MessageMentionsOutside>()(
  "MessageMentionsOutside",
  {
    ...errorEnvelope,
    mentions: Schema.Array(Schema.String).annotateKey({
      description:
        "The mentions of accounts the conversation does not hold, as the message writes them.",
    }),
  },
  {
    description:
      "The message mentions accounts outside the conversation, which a Mastodon direct status would reach too: take the mentions out. Nothing was sent.",
    httpApiStatus: 422,
  }
) {}
