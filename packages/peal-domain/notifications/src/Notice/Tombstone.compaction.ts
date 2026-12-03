import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { NoticeAddressed } from "./AddressNotice.command.ts";
import { NoticeExpired } from "./ExpireNotice.command.ts";
import { NoticeIssued } from "./IssueNotice.command.ts";
import { Notice } from "./Notice.aggregate.ts";
import { NoticeResolved } from "./ResolveNotice.command.ts";

/**
 * A notice's history, rolled up to what it is now. `Retention` compacts an
 * expired notice, whose roll-up is its one `NoticeExpired`: the tombstone
 * that keeps it told once, with nothing of what it told nor to whom. The
 * other states roll up to the events that made them, so a compaction never
 * loses anything.
 */
export class Tombstone extends Domain.Compaction("Tombstone", {
  of: Notice,
  rollup: (s) => {
    switch (s._tag) {
      case "Absent":
        return [];
      case "Settled":
        return [NoticeResolved.make({ resolvedAt: s.resolvedAt })];
      case "Expired":
        return [NoticeExpired.make({ expiredAt: s.expiredAt })];
      case "Issued":
        return [
          NoticeIssued.make({
            workspaceId: s.workspaceId,
            kind: s.kind,
            audience: s.audience,
            issuedAt: s.issuedAt,
          }),
          ...(s.readers === null ? [] : [NoticeAddressed.make({ readers: s.readers })]),
          ...(s.resolvedAt === null ? [] : [NoticeResolved.make({ resolvedAt: s.resolvedAt })]),
        ];
    }
  },
}) {}

/** The events a tombstone replaces are let go: their retention ended. */
export const TombstoneLive = Tombstone.toLayer(Effect.succeed(() => Effect.void));
