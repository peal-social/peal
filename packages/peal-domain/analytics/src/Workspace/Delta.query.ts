import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { readAnalytics } from "../Permissions.ts";
import { Platform } from "../Platform.ts";
import { PostLedger } from "../Post/PostLedger.projection.ts";
import {
  Cursor,
  defaultDeltaPageSize,
  DeltaPage,
  maxDeltaPageSize,
  parseDeltaCursor,
  Snapshots,
} from "../Snapshots.ts";
import { SocialAccountLedger } from "../SocialAccount/SocialAccountLedger.projection.ts";
import { InvalidDeltaCursor } from "./InvalidDeltaCursor.rejection.ts";

/**
 * Incremental warehouse delta sync: returns only posts and active social
 * accounts whose metrics were refreshed strictly after `cursor`, ordered
 * ascending by `(refreshedAt, id)`.
 */
export class Delta extends Domain.Query(
  "Delta",
  {
    input: {
      cursor: Cursor.pipe(Schema.NullOr, Schema.optional),
      take: Schema.optional(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxDeltaPageSize })),
      ),
      platform: Platform.pipe(Schema.NullOr, Schema.optional),
      socialAccountId: SocialAccountId.pipe(Schema.NullOr, Schema.optional),
    },
    success: DeltaPage,
    waitsFor: [PostLedger, SocialAccountLedger],
    middleware: [Session],
    rejects: [MissingPermission, InvalidDeltaCursor],
  },
  {
    description: `Incremental delta sync for data warehouses: returns posts and active social accounts whose metrics changed since \`cursor\`, up to ${maxDeltaPageSize} per entity type (default ${defaultDeltaPageSize}), ordered by \`refreshedAt\` ascending, plus the next opaque \`cursor\` and \`hasMore\`. Needs analytics:read.`,
  },
) {}

export const DeltaLive = Delta.toLayer(
  Effect.gen(function* () {
    const snapshots = yield* Snapshots;

    return Effect.fn(function* (input) {
      const actor = yield* memberWith(readAnalytics);
      const rawCursor = input.cursor ?? null;
      const after = rawCursor === null ? null : parseDeltaCursor(rawCursor);
      if (rawCursor !== null && after === undefined) {
        return yield* InvalidDeltaCursor.make({});
      }
      return yield* snapshots.delta(actor.workspaceId, {
        after: after ?? null,
        take: input.take ?? defaultDeltaPageSize,
        platform: input.platform ?? null,
        socialAccountId: input.socialAccountId ?? null,
      });
    });
  }),
);
