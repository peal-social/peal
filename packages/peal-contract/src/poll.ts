import { Schema } from "effect";

/** The most choices a poll keeps: no platform Peal sends one to takes more. */
export const maxPollChoices = 4;

/**
 * The longest a choice is kept, in UTF-16 code units: it only bounds what
 * a draft stores. Each platform's limit (`poll` in its capabilities) is
 * checked when the post is scheduled.
 */
export const maxPollChoiceLength = 200;

/**
 * The longest a poll is kept open, in minutes: the longest any platform
 * Peal sends a poll to takes (Mastodon's default, 2,629,746 seconds).
 */
export const maxPollDurationMinutes = 43_829;

export const PollSchema = Schema.Struct({
  choices: Schema.Array(
    Schema.String.check(Schema.isMaxLength(maxPollChoiceLength))
  )
    .check(Schema.isMaxLength(maxPollChoices))
    .annotateKey({
      description: `The choices, in order, ${String(maxPollChoices)} at most, each ${String(maxPollChoiceLength)} characters at most. Each platform's own bounds are checked when the post is scheduled.`,
    }),
  durationMinutes: Schema.Int.check(
    Schema.isBetween({ maximum: maxPollDurationMinutes, minimum: 1 })
  ).annotateKey({
    description: `How many minutes the poll stays open, from 1 to ${String(maxPollDurationMinutes)}.`,
  }),
  multipleChoice: Schema.optionalKey(Schema.Boolean).annotateKey({
    description: "Whether a reader may pick several choices. Left out, false.",
  }),
}).annotate({
  description:
    "A poll the post asks its readers with its first part, whose text is the question. It goes where the platform takes one (`poll` in its capabilities: X, Mastodon, Threads); scheduling refuses it anywhere else (`pollNotSupported`), and past each of the platform's bounds. A draft may hold it unfinished.",
  identifier: "Poll",
});

export type Poll = typeof PollSchema.Type;
