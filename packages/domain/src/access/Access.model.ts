import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { ApiKey } from "./ApiKey.aggregate.ts";
import { ErasureCleanup, ErasureCleanupLive } from "./ErasureCleanup.policy.ts";
import { OAuthClient } from "./OAuthClient.aggregate.ts";
import { Workspace } from "./Workspace.aggregate.ts";
import { WorkspaceKeys, WorkspaceKeysLive } from "./WorkspaceKeys.view.ts";
import { WorkspaceMembers, WorkspaceMembersLive } from "./WorkspaceMembers.view.ts";

/** Workspace membership (3 roles), scoped API keys, MCP OAuth 2.1 consent, and erasure. */
export class Access extends Domain.Model("Access", {
  aggregates: [Workspace, ApiKey, OAuthClient],
  policies: [ErasureCleanup],
  views: [WorkspaceMembers, WorkspaceKeys],
}) {}

export const AccessHandlers = Layer.mergeAll(
  WorkspaceMembersLive,
  WorkspaceKeysLive,
  ErasureCleanupLive,
);
