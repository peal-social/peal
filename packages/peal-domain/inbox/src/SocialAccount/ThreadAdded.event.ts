import * as Domain from "@alchemy.run/domain";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Platform } from "../Platform.ts";
import { ThreadId } from "../Thread/Thread.id.ts";

/** A thread of the social account is followed: the social account knows it, so its departure ends it. */
export class ThreadAdded extends Domain.Event("ThreadAdded", {
  threadId: ThreadId,
  workspaceId: WorkspaceId,
  platform: Platform,
}) {}
