import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { NoticeAddressed, Reader } from "./AddressNotice.command.ts";
import { Audience } from "./Audience.ts";
import { ExpireNotice, NoticeExpired } from "./ExpireNotice.command.ts";
import { IssueNotice, NoticeIssued } from "./IssueNotice.command.ts";
import { Kind } from "./Kind.ts";
import { NoticeId } from "./Notice.id.ts";
import { NoticeResolved, ResolveNotice } from "./ResolveNotice.command.ts";

/**
 * Where one notice stands: never asked for; resolved before it was asked
 * for, so never told; issued, with its readers once they are known and
 * when it was resolved; or expired, a tombstone that keeps only that it was
 * told, once its retention ended.
 */
export const NoticeState = Schema.Union([
  Schema.TaggedStruct("Absent", {}),
  Schema.TaggedStruct("Settled", { resolvedAt: Schema.DateTimeUtc }),
  Schema.TaggedStruct("Issued", {
    workspaceId: WorkspaceId,
    kind: Kind,
    audience: Audience,
    issuedAt: Schema.DateTimeUtc,
    readers: Reader.pipe(Schema.Array, Schema.NullOr),
    resolvedAt: Schema.NullOr(Schema.DateTimeUtc),
  }),
  Schema.TaggedStruct("Expired", { expiredAt: Schema.DateTimeUtc }),
]);
export type NoticeState = typeof NoticeState.Type;
export type Issued = Extract<NoticeState, { _tag: "Issued" }>;

/** Whether the person is among the notice's readers. */
export const isReader = (state: NoticeState, userId: string): boolean =>
  state._tag === "Issued" &&
  state.readers !== null &&
  state.readers.some((reader) => reader.userId === userId);

/**
 * One thing a workspace's members are told, keyed by the id the model that
 * tells it made from its fact. It is what makes a notice told once: its
 * key outlives every command receipt, so a fact told again a year later,
 * or by a policy run twice, tells nobody again.
 */
export class Notice extends Domain.Aggregate("Notice", {
  id: NoticeId,
  state: NoticeState,
  initial: { _tag: "Absent" },
  commands: [IssueNotice, ResolveNotice, ExpireNotice],
  events: [NoticeAddressed],
  keyOf: (command) => command.noticeId,
  decide: {
    IssueNotice: (s, cmd, { now }) =>
      s._tag === "Absent"
        ? [
            NoticeIssued.make({
              workspaceId: cmd.workspaceId,
              kind: cmd.kind,
              audience: cmd.audience,
              issuedAt: now,
            }),
          ]
        : [],
    ResolveNotice: (s, _, { now }) =>
      s._tag === "Absent" || (s._tag === "Issued" && s.resolvedAt === null)
        ? [NoticeResolved.make({ resolvedAt: now })]
        : [],
    ExpireNotice: (s, _, { now }) =>
      s._tag === "Issued" ? [NoticeExpired.make({ expiredAt: now })] : [],
  },
  evolve: {
    NoticeIssued: (_, e) => ({
      _tag: "Issued" as const,
      workspaceId: e.workspaceId,
      kind: e.kind,
      audience: e.audience,
      issuedAt: e.issuedAt,
      readers: null,
      resolvedAt: null,
    }),
    NoticeAddressed: (s, e) => (s._tag === "Issued" ? { ...s, readers: e.readers } : s),
    NoticeResolved: (s, e) => {
      if (s._tag === "Issued") return { ...s, resolvedAt: e.resolvedAt };
      if (s._tag === "Absent") return { _tag: "Settled" as const, resolvedAt: e.resolvedAt };
      return s;
    },
    NoticeExpired: (_, e) => ({ _tag: "Expired" as const, expiredAt: e.expiredAt }),
  },
}) {}
