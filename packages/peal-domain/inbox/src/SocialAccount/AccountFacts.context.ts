import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Standing } from "../Comment/Facts.context.ts";
import { Platform } from "../Platform.ts";

/**
 * What the social accounts model knows of the social account a member's
 * switch names, ids and flags only: `Unknown` when it is not connected;
 * otherwise its workspace, its platform, and whether the inbox can read and
 * send its messages now (`messaging`: its scopes, the platform, and this
 * server's switch for it).
 */
export const AccountFactsValue = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Schema.TaggedStruct("Known", {
    workspaceId: WorkspaceId,
    platform: Platform,
    /** Whether the inbox reads and answers its comments and reviews now. */
    replying: Standing,
    /** Whether it can hide or delete others' comments now, where its platform lets it. */
    moderating: Standing,
    messaging: Standing,
  }),
]);
export type AccountFactsValue = typeof AccountFactsValue.Type;

/** The facts `AccountLookup` read for the command's social account. */
export class AccountFacts extends Domain.RequestContext<AccountFacts>()(
  "Peal/Inbox/AccountFacts",
  AccountFactsValue,
) {}
