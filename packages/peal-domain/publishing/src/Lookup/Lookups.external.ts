import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { PlatformName } from "../Rules/PlatformName.ts";
import { Answer, Ask } from "./Ask.ts";

/**
 * Why the platform could not answer: its adapter has no such read
 * (`notSupported`), the platform did not answer or asked to slow down
 * (`unavailable`, `rateLimited`), the account must be reconnected
 * (`reconnectNeeded`), or what was asked does not exist there (`notFound`,
 * a board of another account).
 */
export class LookupFailed extends Domain.Rejection(
  "LookupFailed",
  {
    reason: Schema.Literals([
      "notSupported",
      "unavailable",
      "rateLimited",
      "reconnectNeeded",
      "notFound",
    ]),
  },
  {
    httpApiStatus: 502,
    description:
      "The platform could not answer the lookup: it has no such read, did not answer, or the account must be reconnected.",
  },
) {}

/**
 * The platforms, as the composer reads them before a post: one read of a
 * social account the workspace has connected (`platform` is its own, as
 * the social accounts model knows it). The server implements it through
 * the social account's gate, with the token in force, and each platform's
 * adapter answers the asks it has; it only reads, so it is safe to ask
 * twice.
 */
export class Lookups extends Domain.ExternalSystem(
  "Lookups",
  {
    look: {
      args: {
        workspaceId: WorkspaceId,
        socialAccountId: SocialAccountId,
        platform: PlatformName,
        ask: Ask,
      },
      success: Answer,
      error: LookupFailed,
    },
  },
  {
    description:
      "What a connected account's platform tells the composer: boards, a creator's settings, the account's restrictions.",
  },
) {}
