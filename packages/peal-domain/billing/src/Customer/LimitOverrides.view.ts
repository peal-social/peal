import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { staffOnly } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { Customer } from "./Customer.aggregate.ts";

/** The one key every active limit override is listed under. */
export const ActiveOverrides = Schema.Literal("active");
export type ActiveOverrides = typeof ActiveOverrides.Type;

/** One active limit override, as staff read it. */
export const ActiveLimitOverride = Schema.Struct({
  by: Schema.String,
  reason: StaffReason,
  at: Schema.DateTimeUtc,
});
export type ActiveLimitOverride = typeof ActiveLimitOverride.Type;

const without = (
  overrides: Readonly<Record<string, ActiveLimitOverride>>,
  id: string,
): Record<string, ActiveLimitOverride> =>
  Object.fromEntries(Object.entries(overrides).filter(([key]) => key !== id));

/**
 * Every customer whose Peal limits are currently overridden by staff, keyed
 * by its paying workspace id. A customer leaves the list once staff revoke the
 * override or the customer closes. Read with the key `active`. Staff only.
 */
export class LimitOverrides extends Domain.View(
  "LimitOverrides",
  {
    from: [Customer],
    key: ActiveOverrides,
    keyOf: {
      LimitOverrideGranted: () => "active" as const,
      LimitOverrideRevoked: () => "active" as const,
      CustomerClosed: () => "active" as const,
    },
    middleware: [Session],
    rejects: [StaffOnly],
    state: Schema.Struct({ overrides: Schema.Record(Schema.String, ActiveLimitOverride) }),
    initial: { overrides: {} },
    evolve: {
      LimitOverrideGranted: (v, e, { at, source }) => ({
        overrides: {
          ...v.overrides,
          [source.id]: { by: e.by, reason: e.reason, at },
        },
      }),
      LimitOverrideRevoked: (v, _, { source }) => ({
        overrides: without(v.overrides, source.id),
      }),
      CustomerClosed: (v, _, { source }) =>
        source.id in v.overrides ? { overrides: without(v.overrides, source.id) } : v,
    },
  },
  {
    description:
      "Every customer whose Peal limits are currently overridden by staff, by paying workspace id, with who granted it, why and when. Read with the key `active`. Staff only.",
  },
) {}

/** The server's staff only. */
export const LimitOverridesLive = LimitOverrides.toLayer(
  Effect.succeed(
    Effect.fn(function* () {
      yield* staffOnly();
    }),
  ),
);
