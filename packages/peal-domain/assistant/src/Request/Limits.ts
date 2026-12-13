import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import type { Use } from "../Provider/Catalogue.ts";

/**
 * What a workspace may ask its own provider a UTC day, whatever each
 * request ends with: 500 texts, 50 images, 50 voice-overs, 50 transcripts.
 * Nothing of Peal's quota is read or counted for them.
 */
export const ownPerDay: Readonly<Partial<Record<Use, number>>> = {
  text: 500,
  image: 50,
  speech: 50,
  transcription: 50,
};

/** The uses the server's own models answer. Videos, audio and slideshows are the workspace's provider's alone. */
export const serverUses: ReadonlyArray<Use> = ["text", "image"];

/**
 * The lanes a request takes a slot of while its provider works, so that a
 * silent endpoint starves nobody else: images on the server's model and on
 * a workspace's own, text on a workspace's own, and the video and
 * slideshow generations. Persisted names: add, never rename.
 */
export const Lane = Schema.Literals(["serverImage", "ownImage", "ownText", "generation"]);
export type Lane = typeof Lane.Type;

export interface LaneLimit {
  readonly workspace: number;
  readonly server: number;
}

/** How many slots of a lane a workspace and the whole server hold at once. */
export const laneLimits: Readonly<Record<Lane, LaneLimit>> = {
  serverImage: { workspace: 2, server: 8 },
  ownImage: { workspace: 2, server: 8 },
  ownText: { workspace: 4, server: 32 },
  generation: { workspace: 1, server: 4 },
};

/** The lane a request of a use takes, on the server's model or the workspace's own; none for the rest. */
export const laneOf = (use: Use, own: boolean): Lane | undefined => {
  if (use === "image") return own ? "ownImage" : "serverImage";
  if (use === "text" && own) return "ownText";
  return undefined;
};

/**
 * How long a request stays open at most. Its provider answers within 90
 * seconds; past this, a request nobody closed (its process died) closes as
 * expired: it counts, as the provider may have run it, and its slots free.
 */
export const requestLease = Duration.minutes(15);
