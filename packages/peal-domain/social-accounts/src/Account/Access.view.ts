import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Login, Platform } from "../Platform.ts";
import { Account } from "./Account.aggregate.ts";
import { ClaimKey } from "./Claim.id.ts";

const fields = {
  workspaceId: WorkspaceId,
  platform: Platform,
  login: Schema.NullOr(Login),
  // Which platform account it is, as a digest (`Claim.id.ts`): a reconnect's sign-in is checked against it before its set is kept.
  claim: ClaimKey,
  // The token set in force: the one the gate reads from the Tokens store.
  generation: Schema.Int,
  scopes: Schema.Array(Schema.String),
  disabled: Schema.Boolean,
  reconnectNeeded: Schema.Boolean,
};

export const AccessState = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Schema.TaggedStruct("Pending", fields),
  Schema.TaggedStruct("Connected", fields),
  Schema.TaggedStruct("Gone", { workspaceId: WorkspaceId, platform: Platform }),
]);
export type AccessState = typeof AccessState.Type;

type Live = Extract<AccessState, { readonly _tag: "Pending" | "Connected" }>;

const whileLive = (v: AccessState, f: (live: Live) => Live): AccessState =>
  v._tag === "Pending" || v._tag === "Connected" ? f(v) : v;

/**
 * What the server needs before it calls a platform for an account, in the
 * gate and in other models' adapters: whose it is, which platform and way
 * in, which platform account it is (its claim), the token set in force and what it allows, and whether it may be
 * used at all (connected, not turned off, not waiting for a reconnect).
 * The old `ChannelAccess.account`, `workspaceOf` and `platformOf`.
 * Internal: no middleware, so only the in-process InternalApi serves it.
 */
export class Access extends Domain.View(
  "Access",
  {
    from: [Account],
    key: Account,
    state: AccessState,
    initial: { _tag: "Unknown" },
    evolve: {
      AccountRequested: (_, e) => ({
        _tag: "Pending" as const,
        workspaceId: e.workspaceId,
        platform: e.platform,
        login: e.login,
        claim: e.claim,
        generation: 0,
        scopes: [],
        disabled: false,
        reconnectNeeded: false,
      }),
      TokenIssued: (v, e) =>
        whileLive(v, (l) => ({ ...l, generation: e.generation, scopes: e.scopes })),
      TokenRenewed: (v, e) =>
        whileLive(v, (l) => ({
          ...l,
          generation: e.generation,
          scopes: e.scopes,
          reconnectNeeded: false,
        })),
      AccountMovedIn: (_, e) => ({
        _tag: "Connected" as const,
        workspaceId: e.workspaceId,
        platform: e.platform,
        login: e.login,
        claim: e.claim,
        generation: e.generation,
        scopes: e.scopes,
        disabled: e.disabled,
        reconnectNeeded: e.reconnectNeeded,
      }),
      AccountConnected: (v) => (v._tag === "Pending" ? { ...v, _tag: "Connected" as const } : v),
      AccountReconnected: (v, e) =>
        whileLive(v, (l) => ({ ...l, login: e.login, reconnectNeeded: false })),
      AccountDisabled: (v) => whileLive(v, (l) => ({ ...l, disabled: true })),
      AccountEnabled: (v) => whileLive(v, (l) => ({ ...l, disabled: false })),
      TokenRejected: (v) => whileLive(v, (l) => ({ ...l, reconnectNeeded: true })),
      TokenExpired: (v) => whileLive(v, (l) => ({ ...l, reconnectNeeded: true })),
      AccountRefused: (v) =>
        v._tag === "Pending" || v._tag === "Connected"
          ? { _tag: "Gone" as const, workspaceId: v.workspaceId, platform: v.platform }
          : v,
      AccountDisconnected: (v) =>
        v._tag === "Pending" || v._tag === "Connected"
          ? { _tag: "Gone" as const, workspaceId: v.workspaceId, platform: v.platform }
          : v,
    },
  },
  {
    description:
      "Whose an account is, its platform and way in, the token set in force and whether it may be used, for the server's calls to the platform.",
  },
) {}
