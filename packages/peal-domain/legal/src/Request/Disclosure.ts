import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { UserId } from "peal-domain-shared/User.id";
import { Hold } from "../Hold/Hold.aggregate.ts";
import { HoldIndex, type HoldKey } from "../Hold/HoldIndex.ts";
import { Identifiers, Identity, Payments, SignIn } from "../Hold/Identification.ts";
import { Connection } from "../Journal/Connection.ts";
import { Journal } from "../Journal/Journal.ts";
import type { Answered } from "./Request.aggregate.ts";
import { RequestId } from "./Request.id.ts";

/**
 * A closed account as an answer hands it over: its id and when it closed,
 * which say which hold answered, and each category the request covers; null
 * for one it does not. A category covered whose term is over is empty.
 */
export const DisclosedAccount = Schema.Struct({
  userId: UserId,
  closedAt: Schema.DateTimeUtc,
  identity: Schema.NullOr(Identity.value),
  identifiers: SignIn.pipe(Schema.Array, Schema.NullOr),
  payments: Schema.NullOr(Payments.value),
});
export type DisclosedAccount = typeof DisclosedAccount.Type;

/**
 * What an answer hands over: the closed accounts the request names, and the
 * connections it reaches, as Peal kept them when the request was answered,
 * each only as far as the request covers it.
 */
export const Disclosure = Schema.Struct({
  requestId: RequestId,
  answeredAt: Schema.DateTimeUtc,
  accounts: Schema.Array(DisclosedAccount),
  /** Null when the request did not cover connections. */
  connections: Connection.pipe(Schema.Array, Schema.NullOr),
});
export type Disclosure = typeof Disclosure.Type;

const before = (a: DateTime.Utc, b: DateTime.Utc) =>
  DateTime.toEpochMillis(a) <= DateTime.toEpochMillis(b);

/**
 * Reads what an answered request hands over, at `now`: the holds the
 * subject names that were placed by the time it was answered, opened only
 * for what it covers, and the connections of those accounts, of the account
 * named or in the workspace named, in its period and no later than its
 * answer. The `Answer` query hands it over and `AnswerCount` counts it, so
 * the two never part. The only reader of what closed accounts left.
 */
export const disclosureReader = Effect.gen(function* () {
  const holds = yield* Hold;
  const index = yield* HoldIndex;
  const journal = yield* Journal;
  const vault = yield* Domain.Vault;

  const opened = <A>(value: Option.Option<A>, fallback: A) =>
    Option.getOrElse(value, () => fallback);

  return Effect.fn(function* (requestId: RequestId, request: Answered, now: DateTime.Utc) {
    const covers = new Set(request.covers);
    let key: HoldKey | null = null;
    if ("email" in request.subject) {
      key = { email: request.subject.email };
    } else if ("userId" in request.subject) {
      key = { userId: request.subject.userId };
    }
    const rows =
      key === null
        ? []
        : (yield* index.find(key)).filter((row) => before(row.closedAt, request.answeredAt));

    const accounts: Array<DisclosedAccount> = [];
    for (const row of rows) {
      const held = yield* holds.get(row.userId);
      if (held._tag !== "Held") continue;
      let identity: DisclosedAccount["identity"] = null;
      if (covers.has("identity")) {
        const openedIdentity = yield* vault.open(Identity, held.identity).pipe(Effect.orDie);
        identity = Option.getOrNull(openedIdentity);
      }
      let identifiers: DisclosedAccount["identifiers"] = null;
      if (covers.has("identifiers")) {
        if (held.identifiers === null) {
          identifiers = [];
        } else {
          const openedIdentifiers = yield* vault
            .open(Identifiers, held.identifiers)
            .pipe(Effect.orDie);
          identifiers = opened(openedIdentifiers, []);
        }
      }
      let payments: DisclosedAccount["payments"] = null;
      if (covers.has("payments")) {
        if (held.payments === null) {
          payments = [];
        } else {
          const openedPayments = yield* vault.open(Payments, held.payments).pipe(Effect.orDie);
          payments = opened(openedPayments, []);
        }
      }
      accounts.push({
        userId: row.userId,
        closedAt: held.closedAt,
        identity,
        identifiers,
        payments,
      });
    }

    const userIds = [
      ...new Set([
        ...rows.map((row) => row.userId),
        ...("userId" in request.subject ? [request.subject.userId] : []),
      ]),
    ];
    const until =
      request.until !== null && before(request.until, request.answeredAt)
        ? request.until
        : request.answeredAt;
    const connections = covers.has("connections")
      ? yield* journal.find(
          {
            userIds,
            workspaceIds: "workspaceId" in request.subject ? [request.subject.workspaceId] : [],
            since: Option.fromNullishOr(request.since),
            until,
          },
          now,
        )
      : null;

    return {
      requestId,
      answeredAt: request.answeredAt,
      accounts,
      connections,
    } satisfies Disclosure;
  });
});
