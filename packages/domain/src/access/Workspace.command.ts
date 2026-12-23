import * as Domain from "@alchemy.run/domain";
import { SAFE_ID_PATTERN, UserId, WorkspaceId } from "@peal/shared/Ids";
import { WorkspaceRole } from "@peal/shared/Roles";
import { TimeZone } from "@peal/shared/TimeZone";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";
import { Forbidden, HumanSessionRequired } from "../shared/Rejections.ts";
import { Session } from "../shared/Session.middleware.ts";

export const WorkspaceName = Schema.NonEmptyString.check(Schema.isMaxLength(120));
export const WorkspaceSlug = Schema.String.check(
  Schema.isPattern(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u),
);
export const InvitationId = Schema.NonEmptyString.check(
  Schema.isMaxLength(128),
  Schema.isPattern(SAFE_ID_PATTERN),
).pipe(Schema.brand("InvitationId"));
export type InvitationId = typeof InvitationId.Type;

export const EmailAddress = Schema.NonEmptyString.check(Schema.isMaxLength(320));

// --- Rejections ---

export class WorkspaceAlreadyExists extends Domain.Rejection("WorkspaceAlreadyExists") {}
export class WorkspaceNotActive extends Domain.Rejection("WorkspaceNotActive") {}
export class MemberAlreadyExists extends Domain.Rejection("MemberAlreadyExists") {}
export class MemberNotFound extends Domain.Rejection("MemberNotFound") {}
export class LastOwnerRequired extends Domain.Rejection("LastOwnerRequired") {}
export class InvitationNotFound extends Domain.Rejection("InvitationNotFound") {}

// --- Events ---

export class WorkspaceCreated extends Domain.Event("WorkspaceCreated", {
  name: WorkspaceName,
  ownerId: UserId,
  slug: WorkspaceSlug,
  timeZone: TimeZone,
  workspaceId: WorkspaceId,
}) {}

export class WorkspaceRenamed extends Domain.Event("WorkspaceRenamed", {
  name: WorkspaceName,
  timeZone: TimeZone,
}) {}

export class MemberInvited extends Domain.Event("MemberInvited", {
  email: EmailAddress,
  invitationId: InvitationId,
  invitedBy: UserId,
  role: WorkspaceRole,
}) {}

export class InvitationAccepted extends Domain.Event("InvitationAccepted", {
  invitationId: InvitationId,
  role: WorkspaceRole,
  userId: UserId,
}) {}

export class InvitationRevoked extends Domain.Event("InvitationRevoked", {
  invitationId: InvitationId,
}) {}

export class MemberRoleChanged extends Domain.Event("MemberRoleChanged", {
  role: WorkspaceRole,
  userId: UserId,
}) {}

export class MemberRemoved extends Domain.Event("MemberRemoved", {
  userId: UserId,
}) {}

export class WorkspaceErased extends Domain.Event("WorkspaceErased", {
  erasedBy: UserId,
  workspaceId: WorkspaceId,
}) {}

// --- Commands ---

const randomHex = (): string =>
  Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

/** The id of a new workspace. Only the server picks it, so it can never equal another object's id. */
export const generateWorkspaceId = (): WorkspaceId => WorkspaceId.make(`ws_${randomHex()}`);

const createWorkspaceInput = {
  name: WorkspaceName,
  ownerId: UserId,
  slug: WorkspaceSlug,
  timeZone: TimeZone,
  workspaceId: WorkspaceId,
};

/** Marks an id that code in this process passed to its own `PealApi` client. Never sent to a caller. */
const inProcessMark = `${randomHex()}.`;

/**
 * `CreateWorkspace` input as it travels to the server. A request over `/v1`, `/rpc` or the CLI can't
 * carry this process's mark, so its `workspaceId` is replaced with a generated one. An id the server
 * generated itself (workspace bootstrap) comes back through its in-process client unchanged.
 */
const createWorkspaceWireInput = Schema.Struct({
  ...createWorkspaceInput,
  workspaceId: Schema.optionalKey(
    Schema.String.annotate({
      description:
        "Ignored. Peal generates the workspace's id and returns it in `reply.workspaceId`.",
    }),
  ).pipe(
    Schema.decodeTo(WorkspaceId, {
      decode: SchemaGetter.transformOptional((sent) =>
        Option.some(
          Option.isSome(sent) && sent.value.startsWith(inProcessMark)
            ? sent.value.slice(inProcessMark.length)
            : generateWorkspaceId(),
        ),
      ),
      encode: SchemaGetter.transformOptional(Option.map((id: string) => `${inProcessMark}${id}`)),
    }),
  ),
});

export class CreateWorkspace extends Domain.Command("CreateWorkspace", {
  events: [WorkspaceCreated],
  input: createWorkspaceInput,
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, WorkspaceAlreadyExists],
  reply: { workspaceId: WorkspaceId },
}) {
  static {
    Object.defineProperty(this, "rpc", {
      value: this.rpc.setPayload({
        ...this.rpc.payloadSchema.fields,
        input: createWorkspaceWireInput,
      }),
    });
  }
}

export class RenameWorkspace extends Domain.Command("RenameWorkspace", {
  events: [WorkspaceRenamed],
  input: {
    name: WorkspaceName,
    timeZone: TimeZone,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, WorkspaceNotActive],
}) {}

export class InviteMember extends Domain.Command("InviteMember", {
  events: [MemberInvited],
  input: {
    email: EmailAddress,
    invitationId: InvitationId,
    role: WorkspaceRole,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, WorkspaceNotActive],
}) {}

export class AcceptInvitation extends Domain.Command("AcceptInvitation", {
  events: [InvitationAccepted],
  input: {
    email: EmailAddress,
    invitationId: InvitationId,
    userId: UserId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [
    Forbidden,
    HumanSessionRequired,
    WorkspaceNotActive,
    InvitationNotFound,
    MemberAlreadyExists,
  ],
}) {}

export class RevokeInvitation extends Domain.Command("RevokeInvitation", {
  events: [InvitationRevoked],
  input: {
    invitationId: InvitationId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, WorkspaceNotActive, InvitationNotFound],
}) {}

export class ChangeMemberRole extends Domain.Command("ChangeMemberRole", {
  events: [MemberRoleChanged],
  input: {
    role: WorkspaceRole,
    userId: UserId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, WorkspaceNotActive, MemberNotFound, LastOwnerRequired],
}) {}

export class RemoveMember extends Domain.Command("RemoveMember", {
  events: [MemberRemoved],
  input: {
    userId: UserId,
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, WorkspaceNotActive, MemberNotFound, LastOwnerRequired],
}) {}

export class EraseWorkspace extends Domain.Command("EraseWorkspace", {
  events: [WorkspaceErased],
  input: {
    workspaceId: WorkspaceId,
  },
  middleware: [Session],
  rejects: [Forbidden, HumanSessionRequired, WorkspaceNotActive],
}) {}
