import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-kernel/CurrentActor.context";
import { ChannelId } from "peal-kernel/Channel.id";
import { Part } from "./Part.ts";
import { PostId } from "peal-kernel/Post.id";
import { PostTargetId } from "peal-kernel/PostTarget.id";
import { WorkspaceId } from "peal-kernel/Workspace.id";
import { ShortCode } from "./ShortLink.id.ts";
import { DisableShortLink, ShortLinkDisabled } from "./DisableShortLink.command.ts";
import { EnableShortLink, ShortLinkEnabled } from "./EnableShortLink.command.ts";
import { ShortLinkIssued } from "./IssueShortLink.command.ts";
import { ShortLinkNotFound } from "./ShortLinkNotFound.rejection.ts";
import { StaffOnly } from "peal-kernel/StaffOnly.rejection";

const Issued = Schema.TaggedStruct("Issued", {
  workspaceId: WorkspaceId,
  channelId: ChannelId,
  postId: PostId,
  targetId: PostTargetId,
  part: Part,
  destination: Schema.String,
  issuedAt: Schema.DateTimeUtc,
  disabledAt: Schema.NullOr(Schema.DateTimeUtc),
});
type Issued = typeof Issued.Type;

export const ShortLinkState = Schema.Union([Schema.TaggedStruct("Unissued", {}), Issued]);
export type ShortLinkState = typeof ShortLinkState.Type;

// The staff member asking, and the issued link: the shared rule of both commands.
const staffOn = Effect.fn(function* (link: ShortLinkState, code: ShortCode) {
  const actor = yield* CurrentActor;
  if (actor._tag !== "Staff") return yield* new StaffOnly();
  if (link._tag !== "Issued") return yield* new ShortLinkNotFound({ code });
  return { link, by: actor.staffId };
});

const whileIssued = (s: ShortLinkState, f: (issued: Issued) => Issued): ShortLinkState =>
  s._tag === "Issued" ? f(s) : s;

/**
 * One short address, keyed by its code: what it leads to and whether staff
 * turned it off. `Issuance` issues it, with the part of the post it is in.
 */
export class ShortLink extends Domain.Aggregate(
  "ShortLink",
  {
    id: ShortCode,
    state: ShortLinkState,
    initial: { _tag: "Unissued" },
    events: [ShortLinkIssued],
    commands: [DisableShortLink, EnableShortLink],
    keyOf: (command) => command.code,
    decide: {
      DisableShortLink: Effect.fn(function* (s, cmd) {
        const { link, by } = yield* staffOn(s, cmd.code);
        return link.disabledAt === null ? [new ShortLinkDisabled({ by })] : [];
      }),
      EnableShortLink: Effect.fn(function* (s, cmd) {
        const { link, by } = yield* staffOn(s, cmd.code);
        return link.disabledAt === null ? [] : [new ShortLinkEnabled({ by })];
      }),
    },
    evolve: {
      ShortLinkIssued: (_, e, { at }) => ({
        _tag: "Issued" as const,
        workspaceId: e.workspaceId,
        channelId: e.channelId,
        postId: e.postId,
        targetId: e.targetId,
        part: e.part,
        destination: e.destination,
        issuedAt: at,
        disabledAt: null,
      }),
      ShortLinkDisabled: (s, _, { at }) => whileIssued(s, (l) => ({ ...l, disabledAt: at })),
      ShortLinkEnabled: (s) => whileIssued(s, (l) => ({ ...l, disabledAt: null })),
    },
  },
  { description: "One short address, keyed by its code: where it leads and whether staff turned it off." },
) {}
