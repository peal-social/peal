import * as Schema from "effect/Schema";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { ClaimKey } from "./Claim.id.ts";
import { LeaveCause } from "./UntrackAccount.command.ts";

const held = {
  workspaceId: WorkspaceId,
  platform: Platform,
  claim: ClaimKey,
  // When its metrics were last counted: the due time of that turn.
  refreshedAt: Schema.NullOr(Schema.DateTimeUtc),
};

const Tracked = Schema.TaggedStruct("Tracked", { ...held, next: Schema.DateTimeUtc });
const Left = Schema.TaggedStruct("Left", { ...held, cause: LeaveCause });

export const AccountState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Tracked,
  // Left its workspace: kept until forgotten, or handed to the account it came back as.
  Left,
  Schema.TaggedStruct("HandedOver", { to: ChannelId }),
  Schema.TaggedStruct("Forgotten", {}),
]);
export type AccountState = typeof AccountState.Type;

