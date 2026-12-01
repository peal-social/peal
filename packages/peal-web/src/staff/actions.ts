import { Effect, Schema } from "effect";
import type { Exit } from "effect";

import { browserStaff, staffCommand } from "#api/staff.ts";
import type { StaffFailure, StaffModel } from "#api/staff.ts";
import type { LegalRequestInput } from "#staff/legal-request.ts";

// What staff do from the console: each model's staff command, sent from
// the browser with its session cookie (the server checks the page's
// origin), once under a command id made for the intent. The pages read
// again after each (`router.refresh`).

/** A command id, one per intent. */
export const newCommandId = (): string => globalThis.crypto.randomUUID();

/** What the console's commands take, each as its model's command does. */
type StaffInput =
  // A short link, by its code, and why.
  | { readonly code: string; readonly reason: string }
  // A customer, by the workspace that pays, and why.
  | { readonly customerId: string; readonly reason: string }
  // Money owed back, settled by hand.
  | {
      readonly key: string;
      readonly reason: string;
      readonly refundId: string | null;
    }
  // An authority's request, under its id.
  | (LegalRequestInput & { readonly requestId: string })
  // A request to cancel or withdraw, applied to a contract or closed, and why.
  | {
      readonly requestId: string;
      readonly customerId?: string;
      readonly reason: string;
    };

const send = async <A>(
  model: StaffModel,
  name: string,
  input: StaffInput,
  reply: Schema.Decoder<A>,
  commandId: string = newCommandId()
): Promise<Exit.Exit<A, StaffFailure>> =>
  await Effect.runPromiseExit(
    staffCommand(browserStaff(), { commandId, input, model, name, reply })
  );

const LinkStatusSchema = Schema.Struct({
  disabled: Schema.Boolean,
  disabledAt: Schema.NullOr(Schema.String),
});

/** How a short link stands after staff turned it off or on. */
export type LinkStatus = typeof LinkStatusSchema.Type;

/**
 * Turns a short link off (it answers 410 and counts nothing), or on again,
 * for the reason given, which the staff's audit log keeps.
 */
export const switchShortLink = async (
  code: string,
  on: boolean,
  reason: string
): Promise<Exit.Exit<LinkStatus, StaffFailure>> =>
  await send(
    "short-links",
    on ? "EnableLink" : "DisableLink",
    { code, reason },
    LinkStatusSchema
  );

const FreeTier = Schema.Struct({ freeTier: Schema.Boolean });

/**
 * Takes a customer's free tier away after abuse, or gives it back, for the
 * reason given, which the staff's audit log keeps: the customer is the
 * workspace that pays.
 */
export const changeFreeTier = async (
  customerId: string,
  free: boolean,
  reason: string
): Promise<Exit.Exit<typeof FreeTier.Type, StaffFailure>> =>
  await send(
    "billing",
    free ? "RestoreFreeTier" : "RequirePaymentMethod",
    { customerId, reason },
    FreeTier
  );

const Settled = Schema.Struct({ settled: Schema.Boolean });

/**
 * Settles money owed back that the payment provider did not give, once
 * staff paid it by hand: the problem's key, how, and the refund made.
 */
export const settleCreditProblem = async (
  input: {
    readonly key: string;
    readonly reason: string;
    readonly refundId: string | null;
  },
  commandId: string
): Promise<Exit.Exit<typeof Settled.Type, StaffFailure>> =>
  await send("billing", "SettleCreditProblem", input, Settled, commandId);

const Answered = Schema.Struct({
  answeredAt: Schema.String,
  readableUntil: Schema.String,
});

/**
 * Records the answer to an authority's request, under `requestId`, before
 * anything is read: the page then reads what it covers (`Answer`).
 */
export const answerLegalRequest = async (
  requestId: string,
  input: LegalRequestInput
): Promise<Exit.Exit<typeof Answered.Type, StaffFailure>> =>
  await send(
    "legal",
    "AnswerRequest",
    { ...input, requestId },
    Answered,
    `answer:${requestId}`
  );

/**
 * Applies a request to cancel or withdraw that waits for staff to the
 * contract of the paying workspace `customerId`, as of when it was
 * received, or closes it without applying it, for the reason given, which
 * the staff's log keeps. Under the command id made for the intent.
 */
export const settleContractRequest = async (
  input:
    | {
        readonly action: "apply";
        readonly requestId: string;
        readonly customerId: string;
        readonly reason: string;
      }
    | {
        readonly action: "close";
        readonly requestId: string;
        readonly reason: string;
      },
  commandId: string
): Promise<Exit.Exit<unknown, StaffFailure>> =>
  input.action === "apply"
    ? await send(
        "billing",
        "ApplyRequest",
        {
          customerId: input.customerId,
          reason: input.reason,
          requestId: input.requestId,
        },
        Schema.Unknown,
        commandId
      )
    : await send(
        "billing",
        "CloseRequest",
        { reason: input.reason, requestId: input.requestId },
        Schema.Unknown,
        commandId
      );
