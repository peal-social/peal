import * as Domain from "@alchemy.run/domain";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { ThreadId } from "../Thread/Thread.id.ts";

/** A removed thread is no longer the social account's. */
export class ThreadReleased extends Domain.Event("ThreadReleased", { threadId: ThreadId }) {}

/** Let go of a thread that was removed. Sent by `Removal`; never refused. */
export class ReleaseThread extends Domain.Command(
  "ReleaseThread",
  { input: { socialAccountId: SocialAccountId, threadId: ThreadId }, events: [ThreadReleased] },
  { description: "Lets go of a removed thread." },
) {}
