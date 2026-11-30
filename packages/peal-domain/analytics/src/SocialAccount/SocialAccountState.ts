import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { ClaimKey } from "./Claim.id.ts";
import { LeaveCause } from "./UntrackSocialAccount.command.ts";

const held = {
  workspaceId: WorkspaceId,
  platform: Platform,
  claim: ClaimKey,
  // When its metrics were last counted: the due time of that turn.
  refreshedAt: Schema.NullOr(Schema.DateTimeUtc),
};

const Tracked = Schema.TaggedStruct("Tracked", { ...held, next: Schema.DateTimeUtc });
const Left = Schema.TaggedStruct("Left", { ...held, cause: LeaveCause });

export const SocialAccountState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Tracked,
  // Left its workspace: kept until forgotten, or handed to the social account it came back as.
  Left,
  Schema.TaggedStruct("HandedOver", { to: SocialAccountId }),
  Schema.TaggedStruct("Forgotten", {}),
]);
export type SocialAccountState = typeof SocialAccountState.Type;

