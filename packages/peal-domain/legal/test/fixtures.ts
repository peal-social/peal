import * as Domain from "@alchemy.run/domain";
import { Story } from "@alchemy.run/domain/Story";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { UserId } from "peal-domain-shared/User.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { MemoryHoldIndex } from "../src/Hold/HoldIndex.ts";
import {
  Identifiers,
  Identity,
  Payments,
  accountSubject,
  identitySubject,
} from "../src/Hold/Identification.ts";
import { HoldPlaced, PlaceHold } from "../src/Hold/PlaceHold.command.ts";
import type { Connection } from "../src/Journal/Connection.ts";
import { memoryJournal } from "../src/Journal/Journal.ts";
import { Legal, LegalHandlers } from "../src/Legal.model.ts";
import { MemoryRequestIndex } from "../src/Request/RequestIndex.ts";

// Synthetic people, ids and addresses only.
export const sam = UserId.make("user-sam");
export const alex = UserId.make("user-alex");
export const ws = WorkspaceId.make("ws-1");
export const samIdentity = { name: "Sam Synthetic", email: "Sam@example.com" };
export const samSignIns = [{ provider: "google", accountId: "google-synthetic-1" }];
export const samPayments = ["cus_synthetic_1"];

/**
 * Move the story's clock, and give the queries the same time: a story's
 * clock stamps commands and fires deadlines, while a query reads the time
 * from the Clock it runs with.
 */
export const at = (iso: string) => {
  const millis = Date.parse(iso);
  const clock: Clock.Clock = {
    currentTimeMillisUnsafe: () => millis,
    currentTimeMillis: Effect.succeed(millis),
    currentTimeNanosUnsafe: () => BigInt(millis) * 1_000_000n,
    currentTimeNanos: Effect.succeed(BigInt(millis) * 1_000_000n),
    monotonicTimeNanosUnsafe: () => BigInt(millis) * 1_000_000n,
    monotonicTimeNanos: Effect.succeed(BigInt(millis) * 1_000_000n),
    sleep: (duration) =>
      Effect.callback<void>((resume) => {
        const timer = setTimeout(() => resume(Effect.void), Duration.toMillis(duration));
        return Effect.sync(() => clearTimeout(timer));
      }),
  };
  return [Story.clock(iso), Story.provide(Clock.Clock, clock)] as const;
};

/** The model in memory, with a journal holding `lines`: what the middleware wrote. */
export const storyWith = (lines: Map<string, Connection> = new Map()) =>
  Story.make(Legal, {
    layer: LegalHandlers.pipe(
      Layer.provide(Layer.mergeAll(MemoryHoldIndex, memoryJournal(lines), MemoryRequestIndex)),
    ),
  });

/** A journal holding these connections. */
export const journalOf = (...connections: ReadonlyArray<Connection>) =>
  new Map(connections.map((connection) => [connection.id, connection]));

/** A connection Sam made in the workspace through the web app. */
export const connection = (id: string, at: string, over: Partial<Connection> = {}): Connection => ({
  id,
  at: DateTime.makeUnsafe(at),
  address: "2001:db8::1",
  protocol: "https",
  signedInWith: "Session",
  keyId: null,
  userId: sam,
  impersonatedBy: null,
  workspaceId: ws,
  ...over,
});

/** The access model's closure, holding Sam's account as closed at `closedAt`. */
export const placeHold = (closedAt: string, userId: UserId = sam) =>
  PlaceHold.make({
    userId,
    closedAt: DateTime.makeUnsafe(closedAt),
    identity: Identity.plain(identitySubject(userId), samIdentity),
    identifiers: Identifiers.plain(accountSubject(userId), samSignIns),
    payments: Payments.plain(accountSubject(userId), samPayments),
  });

/** The hold that records, sealed by the story's Vault. */
export const holdPlaced = (closedAt: string, userId: UserId = sam) =>
  HoldPlaced.make({
    closedAt: DateTime.makeUnsafe(closedAt),
    identity: Domain.sealedInTest(Identity, identitySubject(userId), samIdentity),
    identifiers: Domain.sealedInTest(Identifiers, accountSubject(userId), samSignIns),
    payments: Domain.sealedInTest(Payments, accountSubject(userId), samPayments),
  });
