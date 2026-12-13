import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { SocialAccount } from "../SocialAccount/SocialAccount.aggregate.ts";
import { Thread } from "./Thread.aggregate.ts";
import { ThreadId } from "./Thread.id.ts";

/** What a sweep asks about: a thread's comments, or a social account's messages. */
export const KeptAsk = Schema.Union([
  Schema.TaggedStruct("Thread", { threadId: ThreadId }),
  Schema.TaggedStruct("Messages", { socialAccountId: SocialAccountId }),
]);
export type KeptAsk = typeof KeptAsk.Type;

/**
 * Whether what a sweep read is still kept, as `RecordRead` and
 * `RecordMessagesRead` reply `kept`: a thread followed and being read, an
 * account not gone with its messages on. A sweep whose record was sent by
 * an earlier run (its command id reused) asks here instead, and takes back
 * what it wrote when it is not. Internal, served in process only.
 */
export class Kept extends Domain.Query(
  "Kept",
  { input: { ask: KeptAsk }, success: Schema.Boolean },
  { description: "Whether a thread's comments, or a social account's messages, are still kept." },
) {}

export const KeptLive = Kept.toLayer(
  Effect.gen(function* () {
    const threads = yield* Thread;
    const accounts = yield* SocialAccount;

    return Effect.fn(function* ({ ask }) {
      if (ask._tag === "Thread") {
        const s = yield* threads.get(Thread.ref(ask.threadId));
        return s._tag === "Followed" && s.reading._tag === "Reading";
      }
      const s = yield* accounts.get(SocialAccount.ref(ask.socialAccountId));

      return s.status !== "gone" && s.messages._tag === "On";
    });
  }),
);
