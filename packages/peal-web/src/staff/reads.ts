import { Effect, Schema } from "effect";
import { Belonging } from "peal-domain-access/Workspace/Belonging";
import { Overseen } from "peal-domain-access/Workspace/Oversight.query";
import { StaffRow } from "peal-domain-audit-logs/Staff/StaffIndex";
import { OpenRequest } from "peal-domain-billing/Contract/OpenRequests.view";
import { Identity } from "peal-domain-billing/Contract/Sender";
import { OpenProblem } from "peal-domain-billing/CreditProblem/CreditProblems.view";
import { OversightState as CustomerOversight } from "peal-domain-billing/Customer/Oversight.view";

import { StaffRefused, staffQuery, staffView } from "#api/staff.ts";
import type { serverStaff, StaffFailure } from "#api/staff.ts";

// The console's reads, each a model's staff call decoded with the model's
// own schema, for the pages' Server Components (`staffRead`).

type Target = Effect.Success<ReturnType<typeof serverStaff>>;

/** A refusal of `tag` read as nothing found. */
const noneOn =
  (tag: string) =>
  <A>(
    read: Effect.Effect<A, StaffFailure>
  ): Effect.Effect<A | null, StaffFailure> =>
    read.pipe(
      Effect.catchIf(
        (failure): failure is StaffRefused =>
          failure instanceof StaffRefused && failure.tag === tag,
        () => Effect.succeed(null)
      )
    );

/** A workspace by its id or by a slug it holds or held, or null. */
export const workspaceOf = (
  target: Target,
  input: { readonly workspaceId: string } | { readonly slug: string }
) =>
  staffQuery(target, {
    input,
    model: "access",
    name: "Oversight",
    success: Overseen,
  }).pipe(noneOn("WorkspaceNotFound"));

/** The workspaces a person is in. */
export const belongingsOf = (target: Target, userId: string) =>
  staffQuery(target, {
    input: { userId },
    model: "access",
    name: "Belongings",
    success: Schema.Struct({ workspaces: Schema.Array(Belonging) }),
  });

/** The customer a workspace pays as, or null when billing knows none. */
export const customerOf = (target: Target, workspaceId: string) =>
  staffView(target, {
    key: workspaceId,
    model: "billing",
    name: "Oversight",
    state: CustomerOversight,
  });

/** The credit problems not settled yet, by key. */
export const openCreditProblems = (target: Target) =>
  staffView(target, {
    key: "open",
    model: "billing",
    name: "CreditProblems",
    state: Schema.Struct({
      problems: Schema.Record(Schema.String, OpenProblem),
    }),
  });

/** The requests to cancel or withdraw not settled yet, by id (billing's `OpenRequests`). */
export const openContractRequests = (target: Target) =>
  staffView(target, {
    key: "open",
    model: "billing",
    name: "OpenRequests",
    state: Schema.Struct({
      requests: Schema.Record(Schema.String, OpenRequest),
    }),
  });

/**
 * What the senders of form requests wrote, opened by the billing model for
 * staff alone, by request id: null once forgotten.
 */
export const contractRequestSenders = (
  target: Target,
  requestIds: readonly string[]
) =>
  staffQuery(target, {
    input: { requestIds },
    model: "billing",
    name: "Senders",
    success: Schema.Record(Schema.String, Schema.NullOr(Identity)),
  });

/** A page of the staff's audit log, newest first. */
export const staffEntries = (
  target: Target,
  input: { readonly staffId?: string; readonly targetId?: string },
  after: string | undefined
) =>
  staffQuery(target, {
    after,
    input,
    model: "audit-logs",
    name: "StaffEntries",
    success: Schema.Struct({
      cursor: Schema.NullOr(Schema.String),
      entries: Schema.Array(StaffRow),
    }),
    take: 30,
  });
