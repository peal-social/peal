import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { CalendarDay } from "peal-domain-shared/CalendarDay";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { FreeStudio, StudioFreed } from "./FreeStudio.command.ts";
import { GenerationId } from "./Generation.id.ts";
import { GenerationAdmitted } from "./RequestGeneration.command.ts";

/**
 * A workspace's generations: the one of each kind on its way, and how many
 * of each it asked for on its latest day. The old partial unique indexes
 * and the day's count, as one instance per workspace.
 */
export const StudioState = Schema.Struct({
  video: Schema.NullOr(GenerationId),
  slideshow: Schema.NullOr(GenerationId),
  day: Schema.NullOr(CalendarDay),
  asked: Schema.Struct({ video: Schema.Int, slideshow: Schema.Int }),
});
export type StudioState = typeof StudioState.Type;

export class Studio extends Domain.Aggregate("Studio", {
  id: WorkspaceId,
  state: StudioState,
  initial: { video: null, slideshow: null, day: null, asked: { video: 0, slideshow: 0 } },
  events: [GenerationAdmitted],
  commands: [FreeStudio],
  keyOf: (cmd) => cmd.workspaceId,
  decide: {
    FreeStudio: (studio, cmd) =>
      studio[cmd.kind] === cmd.generationId
        ? [StudioFreed.make({ generationId: cmd.generationId, kind: cmd.kind })]
        : [],
  },
  evolve: {
    GenerationAdmitted: (s, e) => {
      const asked = s.day === e.day ? s.asked : { video: 0, slideshow: 0 };
      return {
        ...s,
        [e.kind]: e.generationId,
        day: e.day,
        asked: { ...asked, [e.kind]: asked[e.kind] + 1 },
      };
    },
    StudioFreed: (s, e) => (s[e.kind] === e.generationId ? { ...s, [e.kind]: null } : s),
  },
}) {}
