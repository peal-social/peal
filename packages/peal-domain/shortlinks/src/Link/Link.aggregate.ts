import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { ChannelId } from "peal-domain-shared/Channel.id";
import { Part } from "./Part.ts";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ShortCode } from "./Link.id.ts";
import { DisableLink, LinkDisabled } from "./DisableLink.command.ts";
import { EnableLink, LinkEnabled } from "./EnableLink.command.ts";
import { LinkIssued } from "./IssueLink.command.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";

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

export const LinkState = Schema.Union([Schema.TaggedStruct("Unissued", {}), Issued]);
export type LinkState = typeof LinkState.Type;

// The staff member asking, and the issued link: the shared rule of both commands.
const staffOn = Effect.fn(function* (link: LinkState, code: ShortCode) {
  const actor = yield* CurrentActor;
  if (actor._tag !== "Staff") return yield* new StaffOnly();
  if (link._tag !== "Issued") return yield* new LinkNotFound({ code });
  return { link, by: actor.staffId };
});

// What the staff commands answer: the link as it stands after them.
const standingOf = (s: LinkState) =>
  s._tag === "Issued"
    ? { disabled: s.disabledAt !== null, disabledAt: s.disabledAt }
    : { disabled: false, disabledAt: null };

const whileIssued = (s: LinkState, f: (issued: Issued) => Issued): LinkState =>
  s._tag === "Issued" ? f(s) : s;

/**
 * One short address, keyed by its code: what it leads to and whether staff
 * turned it off. `Issuance` issues it, with the part of the post it is in.
 */
export class Link extends Domain.Aggregate(
  "Link",
  {
    id: ShortCode,
    state: LinkState,
    initial: { _tag: "Unissued" },
    events: [LinkIssued],
    commands: [DisableLink, EnableLink],
    keyOf: (command) => command.code,
    decide: {
      DisableLink: Effect.fn(function* (s, cmd) {
        const { link, by } = yield* staffOn(s, cmd.code);
        return link.disabledAt === null ? [new LinkDisabled({ by })] : [];
      }),
      EnableLink: Effect.fn(function* (s, cmd) {
        const { link, by } = yield* staffOn(s, cmd.code);
        return link.disabledAt === null ? [] : [new LinkEnabled({ by })];
      }),
    },
    evolve: {
      LinkIssued: (_, e, { at }) => ({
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
      LinkDisabled: (s, _, { at }) => whileIssued(s, (l) => ({ ...l, disabledAt: at })),
      LinkEnabled: (s) => whileIssued(s, (l) => ({ ...l, disabledAt: null })),
    },
    reply: {
      DisableLink: standingOf,
      EnableLink: standingOf,
    },
  },
  { description: "One short address, keyed by its code: where it leads and whether staff turned it off." },
) {}
