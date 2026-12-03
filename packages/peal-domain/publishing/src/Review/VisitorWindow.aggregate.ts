import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import type { LinkId } from "./Link.id.ts";

// The old server's limits, kept in one process's memory
// (`infrastructure/limited-visitor-guard.ts` on main): here, in the model,
// for every process.

/** The most writes one address makes in ten minutes. */
export const maxWritesPerAddress = 20;

/** The most writes made through one link in an hour. */
export const maxWritesPerLink = 60;

/**
 * The ten minutes a time falls in, as `2026-11-30T09:10` (UTC): the window
 * a visitor's command names, and its decision checks against its clock.
 */
export const windowOf = (now: DateTime.Utc): string => {
  const iso = DateTime.formatIso(now);
  return `${iso.slice(0, 15)}0`;
};

/** A window's key: `<kind>:<who>@<period>`, an address's ten minutes or a link's hour. */
export const WindowKey = Schema.String.pipe(Schema.brand("WindowKey"));
export type WindowKey = typeof WindowKey.Type;

/** The address's ten minutes, then the link's hour, that a write of `window` counts in. */
export const windowsOf = (
  addressDigest: string,
  linkId: LinkId,
  window: string,
): ReadonlyArray<WindowKey> => [
  WindowKey.make(`address:${addressDigest}@${window}`),
  WindowKey.make(`link:${linkId}@${window.slice(0, 13)}`),
];

/** The most writes a window takes, by its kind. */
export const limitOf = (key: WindowKey): number =>
  key.startsWith("address:") ? maxWritesPerAddress : maxWritesPerLink;

/** A visitor wrote through a link (a comment, an approval, a request for changes). */
export class WriteCounted extends Domain.Event("WriteCounted", {}) {}

/**
 * One period of one visitor's address (ten minutes) or of one link (an
 * hour), and the writes made in it. Each period is an instance of its own,
 * keyed by it, so it starts at nothing and is never written again once it
 * passed: the books close by themselves. Every decision that records a
 * visitor's write reads both of its windows.
 */
export class VisitorWindow extends Domain.Aggregate(
  "VisitorWindow",
  {
    id: WindowKey,
    state: Schema.Struct({ writes: Schema.Int }),
    initial: { writes: 0 },
    events: [WriteCounted],
    evolve: {
      WriteCounted: (s) => ({ writes: s.writes + 1 }),
    },
  },
  {
    description:
      "The writes one visitor's address made in ten minutes, or one link took in an hour.",
  },
) {}
