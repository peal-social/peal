import * as Domain from "@alchemy.run/domain";
import * as Layer from "effect/Layer";
import { Bearer } from "./Key/Bearer.view.ts";
import { Digest } from "./Key/Digest.aggregate.ts";
import { Issuance } from "./Key/Issuance.decision.ts";
import { Key } from "./Key/Key.aggregate.ts";
import { Keys, KeysLive } from "./Key/Keys.view.ts";
import { Members, MembersLive } from "./Workspace/Members.view.ts";
import { Standing } from "./Workspace/Standing.view.ts";
import { Workspace } from "./Workspace/Workspace.aggregate.ts";

/**
 * Who may act in each workspace: its members and their roles, its API keys,
 * and its security. Sign-in itself (accounts, sessions, passwords, second
 * factors) is Better Auth's, in the server; what Peal's own rules decide is
 * here.
 */
export class Access extends Domain.Model(
  "Access",
  {
    aggregates: [Workspace, Key, Digest],
    decisions: [Issuance],
    views: [Members, Standing, Keys, Bearer],
  },
  { description: "Each workspace's members and their roles, its API keys and its security." },
) {}

/** Who may read each guarded view. */
export const AccessHandlers = Layer.mergeAll(MembersLive, KeysLive);
