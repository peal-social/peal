import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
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
  rollup: (s) =>
    Match.valueTags(s, {
      Absent: () => [],
      Settled: (settled) => [NoticeResolved.make({ resolvedAt: settled.resolvedAt })],
      Expired: (expired) => [NoticeExpired.make({ expiredAt: expired.expiredAt })],
      Issued: (issued) => [
        NoticeIssued.make({
          workspaceId: issued.workspaceId,
          kind: issued.kind,
          audience: issued.audience,
          issuedAt: issued.issuedAt,
        }),
        ...(issued.readers === null ? [] : [NoticeAddressed.make({ readers: issued.readers })]),
        ...(issued.resolvedAt === null
          ? []
          : [NoticeResolved.make({ resolvedAt: issued.resolvedAt })]),
      ],
    }),
}) {}

/** The events a tombstone replaces are let go: their retention ended. */
export const TombstoneLive = Tombstone.toLayer(Effect.succeed(() => Effect.void));
