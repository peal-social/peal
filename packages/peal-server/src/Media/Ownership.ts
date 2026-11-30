import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { ClaimLost } from "./ClaimLost.ts";
import { type Cluster, type FolderSelf, FolderRecord } from "./FolderRecord.ts";
import { type Marker, type MarkerRead, MarkerStore } from "./OwnerMarker.ts";

/**
 * Why the folder is not this database's (the model's `FolderNotOwned`):
 * another database's (`foreign`), this one on another cluster or timeline
 * (`restored`: a restore, a failover, an upgrade, a dump loaded), a marker
 * ahead of this database (`rewound`), no marker once this database held
 * the folder (`unmarked`), or a marker that changed while this run held it
 * (`contended`).
 */
export type Refusal = "foreign" | "restored" | "rewound" | "unmarked" | "contended";

export type Verdict = { readonly _tag: "Owned"; readonly marker: Marker } | { readonly _tag: "Refused"; readonly reason: Refusal };

const owned = (marker: Marker): Verdict => ({ _tag: "Owned", marker });
const refused = (reason: Refusal): Verdict => ({ _tag: "Refused", reason });

const same = (one: Marker, other: Marker) =>
  one.id === other.id && one.epoch === other.epoch && one.system === other.system && one.timeline === other.timeline;

/**
 * Whether the bucket's media folder is this database's: the old server's
 * owner marker, so two databases never delete each other's files. The
 * marker names a database (its id), the Postgres cluster and timeline it
 * runs on, and an epoch the database has reached; a folder that has none
 * and was never held is claimed by writing one, create-only, so of two
 * databases racing for it one wins and the other reads it as `foreign`.
 * The marker is never replaced otherwise but by an operator (`claimFolder`).
 */
export class Ownership extends Context.Service<
  Ownership,
  {
    /**
     * Before a delete the model asks for (`remove`, `abort`, `empty`): the
     * marker as it is, the epoch left where it is.
     */
    readonly check: Effect.Effect<Verdict>;
    /**
     * Before a sweep's run: the folder held for this run, its epoch moved on
     * in the database (committed first: a crash between the two leaves the
     * database ahead, which the next run passes) then in the marker, with a
     * conditional write (`contended` if another wrote meanwhile).
     */
    readonly hold: Effect.Effect<Verdict>;
    /** Whether the marker is still the one a run holds: read again before each page of a long run. */
    readonly stillHeld: (marker: Marker) => Effect.Effect<boolean>;
    /**
     * An operator's claim: writes a marker naming this database and its next
     * epoch whatever the folder held, for a database meant to be its newest
     * truth (a restore confirmed, a failover, a marker lost). Fails when the
     * store does not hold that marker once written.
     */
    readonly claim: Effect.Effect<Marker, ClaimLost>;
  }
>()("Peal/Media/Ownership") {}

export const OwnershipLive = Layer.effect(
  Ownership,
  Effect.gen(function* () {
    const record = yield* FolderRecord;
    const markers = yield* MarkerStore;

    // What a marker says of this database, whatever its epoch is.
    const judge = (marker: Marker, self: FolderSelf, cluster: Cluster): Verdict => {
      if (marker.id !== self.id) return refused("foreign");
      if (marker.system !== cluster.system || marker.timeline !== cluster.timeline) return refused("restored");
      if (marker.epoch > self.epoch) return refused("rewound");
      return owned(marker);
    };

    const judgeRead = (read: MarkerRead, self: FolderSelf, cluster: Cluster): Verdict =>
      Option.match(read.marker, { onNone: () => refused("foreign"), onSome: (marker) => judge(marker, self, cluster) });

    // No marker: claimed, create-only, by a database that never held the
    // folder; one another server wrote meanwhile is judged as found.
    const claimEmpty = (self: FolderSelf, cluster: Cluster) =>
      Effect.gen(function* () {
        if (self.claimed) return refused("unmarked");
        const epoch = yield* record.advance;
        const marker: Marker = { id: self.id, epoch, ...cluster };
        if (yield* markers.create(marker)) {
          yield* record.markClaimed;
          yield* Effect.logInfo("The media folder's owner marker now names this database");
          return owned(marker);
        }
        const written = yield* markers.read;
        return Option.match(written, {
          onNone: () => refused("unmarked"),
          onSome: (found) => judgeRead(found, { ...self, epoch }, cluster),
        });
      });

    const check = Effect.gen(function* () {
      const self = yield* record.self;
      const cluster = yield* record.cluster;
      const read = yield* markers.read;
      if (Option.isNone(read)) return yield* claimEmpty(self, cluster);
      const verdict = judgeRead(read.value, self, cluster);
      if (verdict._tag === "Owned" && !self.claimed) yield* record.markClaimed;
      return verdict;
    }).pipe(Effect.withSpan("Media.Ownership.check"));

    const hold = Effect.gen(function* () {
      const self = yield* record.self;
      const cluster = yield* record.cluster;
      const read = yield* markers.read;
      if (Option.isNone(read)) return yield* claimEmpty(self, cluster);
      const verdict = judgeRead(read.value, self, cluster);
      if (verdict._tag === "Refused") return verdict;
      const epoch = yield* record.advance;
      const marker: Marker = { id: self.id, epoch, ...cluster };
      const moved = yield* markers.replace(marker, read.value.version);
      if (!moved) return refused("contended");
      if (!self.claimed) yield* record.markClaimed;
      return owned(marker);
    }).pipe(Effect.withSpan("Media.Ownership.hold"));

    const stillHeld = (held: Marker) =>
      Effect.map(markers.read, (read) =>
        Option.exists(
          Option.flatMap(read, (found) => found.marker),
          (marker) => same(marker, held),
        ),
      );

    const claim = Effect.gen(function* () {
      const self = yield* record.self;
      const cluster = yield* record.cluster;
      const epoch = yield* record.advance;
      const marker: Marker = { id: self.id, epoch, ...cluster };
      if (!(yield* markers.replace(marker, Option.none()))) return yield* new ClaimLost();
      yield* record.markClaimed;
      return marker;
    }).pipe(Effect.withSpan("Media.Ownership.claim"));

    return Ownership.of({ check, hold, stillHeld, claim });
  }),
);
