import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CurrentActor } from "peal-domain-shared/CurrentActor.context";
import { PostId } from "peal-domain-shared/Post.id";
import { PostTargetId } from "peal-domain-shared/PostTarget.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { StaffOnly } from "peal-domain-shared/StaffOnly.rejection";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { LinkCreated } from "./CreateLink.command.ts";
import { DisableLink, LinkDisabled } from "./DisableLink.command.ts";
import { EnableLink, LinkEnabled } from "./EnableLink.command.ts";
import { ShortCode } from "./Link.id.ts";
import { LinkNotFound } from "./LinkNotFound.rejection.ts";
import { Part } from "./Part.ts";

const Created = Schema.TaggedStruct("Created", {
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  postId: PostId,
  targetId: PostTargetId,
  part: Part,
  destination: Schema.String,
  createdAt: Schema.DateTimeUtc,
  disabledAt: Schema.NullOr(Schema.DateTimeUtc),
});
type Created = typeof Created.Type;

export const LinkState = Schema.Union([Schema.TaggedStruct("Absent", {}), Created]);
export type LinkState = typeof LinkState.Type;

// The staff member asking, and the created link: the shared rule of both commands.
const staffOn = Effect.fn(function* (link: LinkState, code: ShortCode) {
  const actor = yield* CurrentActor;
  if (actor._tag !== "Staff") return yield* StaffOnly.make();
  if (link._tag !== "Created") return yield* LinkNotFound.make({ code });

  return { link, by: actor.staffId };
});

// What the staff commands answer: the link as it stands after them.
const standingOf = (s: LinkState) =>
  s._tag === "Created"
    ? { disabled: s.disabledAt !== null, disabledAt: s.disabledAt }
    : { disabled: false, disabledAt: null };

const whileCreated = (s: LinkState, f: (created: Created) => Created): LinkState =>
  s._tag === "Created" ? f(s) : s;

/**
 * One short address, keyed by its code: what it leads to and whether staff
 * turned it off. `Creation` creates it, with the part of the post it is in.
 */
export class Link extends Domain.Aggregate(
  "Link",
  {
    id: ShortCode,
    state: LinkState,
    initial: { _tag: "Absent" },
    events: [LinkCreated],
    commands: [DisableLink, EnableLink],
    keyOf: (command) => command.code,
    decide: {
      DisableLink: Effect.fn(function* (s, cmd) {
        const { link, by } = yield* staffOn(s, cmd.code);

        return link.disabledAt === null ? [LinkDisabled.make({ by, reason: cmd.reason })] : [];
      }),
      EnableLink: Effect.fn(function* (s, cmd) {
        const { link, by } = yield* staffOn(s, cmd.code);

        return link.disabledAt === null ? [] : [LinkEnabled.make({ by, reason: cmd.reason })];
      }),
    },
    evolve: {
      LinkCreated: (_, e, { at }) => ({
        _tag: "Created" as const,
        workspaceId: e.workspaceId,
        socialAccountId: e.socialAccountId,
        postId: e.postId,
        targetId: e.targetId,
        part: e.part,
        destination: e.destination,
        createdAt: at,
        disabledAt: null,
      }),
      LinkDisabled: (s, _, { at }) => whileCreated(s, (l) => ({ ...l, disabledAt: at })),
      LinkEnabled: (s) => whileCreated(s, (l) => ({ ...l, disabledAt: null })),
    },
    reply: {
      DisableLink: standingOf,
      EnableLink: standingOf,
    },
  },
  {
    description:
      "One short address, keyed by its code: where it leads and whether staff turned it off.",
  },
) {}
