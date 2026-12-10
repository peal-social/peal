import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

/** What is counted: a test or a single resend, or deliveries resent by the many. */
export type SendKind = "single" | "bulk";

/** The count could not be read or kept: the send is refused. */
export class CountUnavailable extends Schema.TaggedError<
  CountUnavailable,
  { readonly brand: unique symbol }
>()("CountUnavailable", {
  cause: Schema.optional(Schema.Unknown),
}) {}

/**
 * What a workspace's members sent by hand, per kind and fixed UTC hour,
 * shared by every process: Postgres in the server
 * (`webhooks.send_counts`), memory in tests. `take` adds `count` to the
 * hour only while the sum stays within `allowed`, whole or not at all, in
 * one statement, and drops the workspace's counts older than `forgetBefore`.
 */
export class SendCounts extends Context.Service<
  SendCounts,
  {
    readonly take: (request: {
      readonly workspaceId: string;
      readonly kind: SendKind;
      readonly hour: Date;
      readonly count: number;
      readonly allowed: number;
      readonly forgetBefore: Date;
    }) => Effect.Effect<boolean, CountUnavailable>;
    /** Gives back what a refused command took. */
    readonly giveBack: (request: {
      readonly workspaceId: string;
      readonly kind: SendKind;
      readonly hour: Date;
      readonly count: number;
    }) => Effect.Effect<void, CountUnavailable>;
  }
>()("Peal/Webhooks/SendCounts") {}

/** The counts in memory, fresh each time the Layer is built. */
export const MemorySendCounts = Layer.sync(SendCounts, () => {
  const counts = new Map<
    string,
    { readonly workspaceId: string; readonly hour: Date; sent: number }
  >();
  const keyOf = (workspaceId: string, kind: SendKind, hour: Date) =>
    `${workspaceId}|${kind}|${hour.toISOString()}`;
  return SendCounts.of({
    take: ({ workspaceId, kind, hour, count, allowed, forgetBefore }) =>
      Effect.sync(() => {
        for (const [key, row] of counts) {
          if (row.workspaceId === workspaceId && row.hour < forgetBefore) counts.delete(key);
        }
        const key = keyOf(workspaceId, kind, hour);
        const sent = counts.get(key)?.sent ?? 0;
        if (sent + count > allowed) return false;
        counts.set(key, { workspaceId, hour, sent: sent + count });
        return true;
      }),
    giveBack: ({ workspaceId, kind, hour, count }) =>
      Effect.sync(() => {
        const row = counts.get(keyOf(workspaceId, kind, hour));
        if (row !== undefined) row.sent = Math.max(0, row.sent - count);
      }),
  });
});
