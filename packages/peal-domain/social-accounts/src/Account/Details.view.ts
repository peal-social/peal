import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { readSocialAccounts } from "../Permissions.ts";
import { Login, Platform } from "../Platform.ts";
import { expiryOf } from "../Token/TokenLifetime.ts";
import { Account } from "./Account.aggregate.ts";
import { AccountNotFound } from "./AccountNotFound.rejection.ts";
import { Label } from "./Profile.ts";
import { Status } from "./Standing.ts";

const Present = Schema.TaggedStruct("Present", {
  workspaceId: WorkspaceId,
  platform: Platform,
  login: Schema.NullOr(Login),
  handle: Schema.String,
  displayName: Schema.NullOr(Schema.String),
  avatarUrl: Schema.NullOr(Schema.String),
  label: Schema.NullOr(Label),
  status: Status,
  // Kept beside the status, which shows `disabled` first.
  reconnectNeeded: Schema.Boolean,
  reconnectReason: Schema.NullOr(Schema.Literals(["tokenRejected", "tokenExpired"])).pipe(
    Schema.optionalKey,
  ),
  scopes: Schema.Array(Schema.String),
  tokenExpiresAt: Schema.NullOr(Schema.DateTimeUtc),
  /** Whether Peal renews the token before `tokenExpiresAt`, so no member has to connect it again by then. */
  tokenRenews: Schema.Boolean,
  connectedAt: Schema.NullOr(Schema.DateTimeUtc),
});
type Present = typeof Present.Type;

export const DetailsState = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Present,
  Schema.TaggedStruct("Gone", { workspaceId: WorkspaceId }),
]);
export type DetailsState = typeof DetailsState.Type;

const whilePresent = (v: DetailsState, f: (present: Present) => Present): DetailsState =>
  v._tag === "Present" ? f(v) : v;

const statusOf = (disabled: boolean, reconnectNeeded: boolean): Present["status"] => {
  if (disabled) return "disabled";
  if (reconnectNeeded) return "reconnectNeeded";
  return "active";
};

// The status once the flags changed: pending stays pending until connected.
const restatus = (p: Present, disabled: boolean): Present["status"] =>
  p.status === "pending" ? "pending" : statusOf(disabled, p.reconnectNeeded);

/**
 * One account as its workspace's members see it: where it stands, what
 * the platform shows of it, the name the workspace gave it, what it allows
 * and when its token runs out. Never a token. Needs social-accounts:read in the
 * account's workspace.
 */
export class Details extends Domain.View(
  "Details",
  {
    from: [Account],
    key: Account,
    middleware: [Session],
    rejects: [AccountNotFound, MissingPermission],
    state: DetailsState,
    initial: { _tag: "Unknown" },
    evolve: {
      AccountRequested: (_, e) => ({
        _tag: "Present" as const,
        workspaceId: e.workspaceId,
        platform: e.platform,
        login: e.login,
        handle: "",
        displayName: null,
        avatarUrl: null,
        label: null,
        status: "pending" as const,
        reconnectNeeded: false,
        reconnectReason: null,
        scopes: [],
        tokenExpiresAt: null,
        tokenRenews: false,
        connectedAt: null,
      }),
      ProfileReceived: (v, e) =>
        whilePresent(v, (p) => ({
          ...p,
          handle: e.handle,
          displayName: e.displayName,
          avatarUrl: e.avatarUrl,
        })),
      TokenIssued: (v, e) =>
        whilePresent(v, (p) => ({
          ...p,
          reconnectReason: null,
          scopes: e.scopes,
          tokenExpiresAt: expiryOf(e.lifetime),
          tokenRenews: e.lifetime._tag === "Renewable",
        })),
      TokenRenewed: (v, e) =>
        whilePresent(v, (p) => {
          const next = {
            ...p,
            reconnectNeeded: false,
            reconnectReason: null,
            scopes: e.scopes,
            tokenExpiresAt: expiryOf(e.lifetime),
            tokenRenews: e.lifetime._tag === "Renewable",
          };
          return { ...next, status: restatus(next, p.status === "disabled") };
        }),
      AccountMovedIn: (_, e, { at }) => ({
        _tag: "Present" as const,
        workspaceId: e.workspaceId,
        platform: e.platform,
        login: e.login,
        handle: e.handle,
        displayName: e.displayName,
        avatarUrl: e.avatarUrl,
        label: e.label,
        status: statusOf(e.disabled, e.reconnectNeeded),
        reconnectNeeded: e.reconnectNeeded,
        scopes: e.scopes,
        tokenExpiresAt: expiryOf(e.lifetime),
        tokenRenews: e.lifetime._tag === "Renewable",
        connectedAt: at,
      }),
      AccountConnected: (v, _, { at }) =>
        whilePresent(v, (p) => ({ ...p, status: "active" as const, connectedAt: at })),
      AccountReconnected: (v, e) =>
        whilePresent(v, (p) => {
          const next = { ...p, login: e.login, reconnectNeeded: false, reconnectReason: null };
          return { ...next, status: restatus(next, p.status === "disabled") };
        }),
      AccountDisabled: (v) => whilePresent(v, (p) => ({ ...p, status: "disabled" as const })),
      AccountEnabled: (v) => whilePresent(v, (p) => ({ ...p, status: restatus(p, false) })),
      AccountRenamed: (v, e) => whilePresent(v, (p) => ({ ...p, label: e.label })),
      TokenRejected: (v) =>
        whilePresent(v, (p) => {
          const next = { ...p, reconnectNeeded: true, reconnectReason: "tokenRejected" as const };
          return { ...next, status: restatus(next, p.status === "disabled") };
        }),
      TokenExpired: (v) =>
        whilePresent(v, (p) => {
          const next = { ...p, reconnectNeeded: true, reconnectReason: "tokenExpired" as const };
          return { ...next, status: restatus(next, p.status === "disabled") };
        }),
      AccountRefused: (v) =>
        v._tag === "Present" ? { _tag: "Gone" as const, workspaceId: v.workspaceId } : v,
      AccountDisconnected: (v) =>
        v._tag === "Present" ? { _tag: "Gone" as const, workspaceId: v.workspaceId } : v,
    },
  },
  {
    description:
      "One account of the workspace: its platform, its handle, display name and picture, the name the workspace gave it, where it stands (pending, active, reconnectNeeded or disabled), what it allows and when its token runs out. Needs social-accounts:read.",
  },
) {}

/** A member of the account's workspace with social-accounts:read; to anyone else the account is not found. */
export const DetailsLive = Details.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, details) {
      const actor = yield* CurrentActor;
      if (
        details?._tag !== "Present" ||
        actor._tag !== "Member" ||
        actor.workspaceId !== details.workspaceId
      ) {
        return yield* AccountNotFound.make({ accountId: request.key.id });
      }
      yield* memberWith(readSocialAccounts, details.workspaceId);
    }),
  ),
);
