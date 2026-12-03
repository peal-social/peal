import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { PostId } from "peal-domain-shared/Post.id";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { grace } from "../Schedule/Schedule.ts";
import { duplicateWindow, isWithinWindow } from "./Digest.ts";
import { DropFingerprint, FingerprintDropped } from "./DropFingerprint.command.ts";
import { FingerprintKept } from "./FingerprintKept.event.ts";
import { KeepFingerprint } from "./KeepFingerprint.command.ts";

const Entry = Schema.Struct({ postId: PostId, digest: Schema.String, at: Schema.DateTimeUtc });
type Entry = typeof Entry.Type;

export const FingerprintsState = Schema.Struct({ entries: Schema.Array(Entry) });
export type FingerprintsState = typeof FingerprintsState.Type;

// No post made from now on can be closer than the window to an entry whose
// time is a window and a grace before now: it goes.
const current = (entries: ReadonlyArray<Entry>, now: DateTime.Utc) => {
  const horizon = DateTime.subtractDuration(now, Duration.sum(duplicateWindow, grace));
  return entries.filter((entry) => DateTime.isGreaterThan(entry.at, horizon));
};

/** Another post of the social account sends the same digest less than the window from `at`. */
export const clashOf = (
  state: FingerprintsState,
  postId: PostId,
  digest: string,
  at: DateTime.Utc,
) =>
  state.entries.find(
    (entry) => entry.postId !== postId && entry.digest === digest && isWithinWindow(entry.at, at),
  );

/**
 * What the posts going out on one social account send, and when: the digests the
 * duplicate refusal compares, keyed by the social account so every post made for
 * it in one call reads the same instance. It keeps a window's worth.
 */
export class Fingerprints extends Domain.Aggregate(
  "Fingerprints",
  {
    id: SocialAccountId,
    state: FingerprintsState,
    initial: { entries: [] },
    commands: [KeepFingerprint, DropFingerprint],
    keyOf: (command) => command.socialAccountId,
    decide: {
      KeepFingerprint: (s, cmd) =>
        s.entries.some(
          (entry) =>
            entry.postId === cmd.postId &&
            entry.digest === cmd.digest &&
            DateTime.Equivalence(entry.at, cmd.at),
        )
          ? []
          : [FingerprintKept.make({ postId: cmd.postId, digest: cmd.digest, at: cmd.at })],
      DropFingerprint: (s, cmd) =>
        s.entries.some((entry) => entry.postId === cmd.postId)
          ? [FingerprintDropped.make({ postId: cmd.postId })]
          : [],
    },
    evolve: {
      FingerprintKept: (s, e, { at }) => ({
        entries: [
          ...current(s.entries, at).filter((entry) => entry.postId !== e.postId),
          { postId: e.postId, digest: e.digest, at: e.at },
        ],
      }),
      FingerprintDropped: (s, e) => ({
        entries: s.entries.filter((entry) => entry.postId !== e.postId),
      }),
    },
  },
  {
    description:
      "What the posts going out on one social account send, and when, for the duplicate refusal.",
  },
) {}
