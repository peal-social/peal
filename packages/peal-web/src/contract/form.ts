import { Schema } from "effect";
import { RequestEmail, RequestText } from "peal-domain-billing/Contract/Sender";

/** Which contract function a page is. */
export type FunctionKind = "cancellation" | "withdrawal";

/** What the person wrote, or confirmed, in the function's rubrics. */
export interface FunctionValues {
  /** The workspace's name, as they named the contract; empty when not given. */
  readonly contract: string;
  /** The day wanted for a cancellation, as `2026-12-31`; empty for none. */
  readonly desiredOn: string;
  readonly email: string;
  readonly name: string;
}

/** A rubric whose value the server would refuse. */
export type InvalidField = "contract" | "email" | "name";

/** An amount, in the currency's minor units. */
export interface Money {
  readonly amount: number;
  readonly currency: string;
}

/** Where the person is: the rubrics, the summary, then what was done. */
export type FunctionStep =
  | { readonly _tag: "form" }
  | { readonly _tag: "summary" }
  // A form's request, received: its acknowledgement says what follows.
  | { readonly _tag: "received"; readonly receivedAt: Date }
  // A member's, received and being applied.
  | { readonly _tag: "pending"; readonly receivedAt: Date }
  | { readonly _tag: "cancelled"; readonly endsAt: Date }
  | { readonly _tag: "withdrawn"; readonly refunded: Money | null }
  | { readonly _tag: "refused"; readonly refusal: string };

/** Why the last try failed. */
export type FunctionError =
  | "captcha"
  | "desiredDayTooFar"
  | "forbidden"
  | "generic"
  | "notEnabled"
  | "tooMany"
  | "unavailable";

const isText = Schema.is(RequestText);
const isEmail = Schema.is(RequestEmail);

/**
 * The rubrics the server would refuse, by the billing model's own rules,
 * so the person hears before the summary. A member acting in their
 * session names the contract by their workspace, and writes none.
 */
export const invalidFields = (
  values: FunctionValues,
  inSession: boolean
): readonly InvalidField[] => {
  const contract = values.contract.trim();

  return [
    ...(isText(values.name.trim()) ? [] : ["name" as const]),
    ...(isEmail(values.email.trim()) ? [] : ["email" as const]),
    ...(inSession || contract === "" || isText(contract)
      ? []
      : ["contract" as const]),
  ];
};

/** What a request answered or became, for the page to say; a `FunctionError` for a refusal of the route or the model. */
export const errorOfTag = (tag: string): FunctionError => {
  switch (tag) {
    case "BillingOff": {
      return "notEnabled";
    }

    case "CaptchaRefused": {
      return "captcha";
    }

    case "DesiredDayTooFar": {
      return "desiredDayTooFar";
    }

    case "MissingPermission":
    case "PersonRequired":
    case "SecondStepRequired": {
      return "forbidden";
    }

    case "TooManyRequests": {
      return "tooMany";
    }

    case "UnknownOutcome":
    case "Unavailable": {
      return "unavailable";
    }

    default: {
      return "generic";
    }
  }
};
