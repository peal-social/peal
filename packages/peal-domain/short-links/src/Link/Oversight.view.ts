import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { staffOnly } from "peal-domain-shared/Permission";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { Session } from "peal-domain-shared/Session.middleware";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { StaffReason } from "peal-domain-shared/StaffReason";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Link } from "./Link.aggregate.ts";
import { Part } from "./Part.ts";

/** The last time staff turned the link off or on: who, why and when. */
export const Switch = Schema.Struct({
  disabled: Schema.Boolean,
  by: Schema.String,
  reason: StaffReason,
  at: Schema.DateTimeUtc,
});
export type Switch = typeof Switch.Type;

export const OversightState = Schema.Union([
  Schema.TaggedStruct("Unknown", {}),
  Schema.TaggedStruct("Known", {
    destination: Schema.String,
    workspaceId: WorkspaceId,
    socialAccountId: SocialAccountId,
    postId: PostId,
    targetId: PostTargetId,
    part: Part,
    createdAt: Schema.DateTimeUtc,
    disabledAt: Schema.NullOr(Schema.DateTimeUtc),
    lastSwitch: Schema.NullOr(Switch),
  }),
]);
export type OversightState = typeof OversightState.Type;

/**
 * A short link as the server's staff see it when someone reports it: where
 * it leads, the workspace, account, post and part it belongs to, when it
 * was made, whether it is off, and the last time staff turned it off or on,
 * with their reason.
 */
export class Oversight extends Domain.View(
  "Oversight",
  {
    from: [Link],
    key: Link,
    middleware: [Session],
    rejects: [StaffOnly],
    state: OversightState,
    initial: { _tag: "Unknown" },
    evolve: {
      LinkCreated: (_, e, { at }) => ({
        _tag: "Known" as const,
        destination: e.destination,
        workspaceId: e.workspaceId,
        socialAccountId: e.socialAccountId,
        postId: e.postId,
        targetId: e.targetId,
        part: e.part,
        createdAt: at,
        disabledAt: null,
        lastSwitch: null,
      }),
      LinkDisabled: (v, e, { at }) =>
        v._tag === "Unknown"
          ? v
          : {
              ...v,
              disabledAt: at,
              lastSwitch: { disabled: true, by: e.by, reason: e.reason, at },
            },
      LinkEnabled: (v, e, { at }) =>
        v._tag === "Unknown"
          ? v
          : {
              ...v,
              disabledAt: null,
              lastSwitch: { disabled: false, by: e.by, reason: e.reason, at },
            },
    },
  },
  {
    description:
      "A short link as the server's staff see it: its destination, workspace, social account, post and part, when it was made, whether staff turned it off, and the last time they turned it off or on, with their reason. Staff only.",
  },
) {}

/** The server's staff only. */
export const OversightLive = Oversight.toLayer(
  Effect.succeed(
    Effect.fn(function* () {
      yield* staffOnly();
    }),
  ),
);
