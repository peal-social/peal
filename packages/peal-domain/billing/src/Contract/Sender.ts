import * as Domain from "@alchemy.run/domain";
import * as Schema from "effect/Schema";
import { RequestLocale } from "./Request.ts";

/** The longest name or contract a form's request holds. */
export const maxRequestText = 100;

/** The longest email address a form's request holds. */
export const maxRequestEmail = 254;

// Letters, digits, spaces and the punctuation names hold: nothing a link or
// an address is written with, as the acknowledgement quotes them to an
// address nobody checked.
const quotable = /^[\p{L}\p{M}\p{N} '’,&()-]+$/u;

/**
 * What a person writes in the form to say who they are, or which contract
 * they mean: trimmed, 100 characters at most, and nothing a link is made of.
 */
export const RequestText = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(maxRequestText),
  Schema.isPattern(quotable),
);

/** An email address, as the form takes it: trimmed, with one `@`. */
export const RequestEmail = Schema.Trimmed.check(
  Schema.isMaxLength(maxRequestEmail),
  Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/u),
);

/** What a form's sender wrote to say who they are and which contract they mean. */
export const Identity = Schema.Struct({
  name: RequestText,
  email: RequestEmail,
  /** The contract as they named it, its workspace's name; null when not given. */
  contract: Schema.NullOr(RequestText),
});
export type Identity = typeof Identity.Type;

/**
 * What a form's sender wrote, sealed under the request's own key
 * (`senderSubject`): the model carries it and opens it only to match the
 * request, acknowledge it and show it to staff. Shredding the key erases it
 * everywhere, backups of the events included, once its retention is over.
 */
export const SealedIdentity = Domain.Sealed(Identity);

/** The key a request's sender is sealed under: the request's alone. */
export const senderSubject = (requestId: string): string => `contract-request.${requestId}`;

/**
 * Whom a form's acknowledgements go to, as a keyed pseudonym of the address
 * the server computes with its secret: never the address itself, and the
 * same for every request from it, so the acknowledgements one address is
 * sent a day are counted without reading any of them.
 */
export const RecipientKey = Schema.NonEmptyString.check(Schema.isMaxLength(128)).pipe(
  Schema.brand("RecipientKey"),
);
export type RecipientKey = typeof RecipientKey.Type;

/**
 * Who sent a request from the form: what the law lets a trader ask to
 * identify the customer and the contract (Code de la consommation D215-2
 * and D221-5), sealed; the language of the page, which the acknowledgement
 * is written in; and whom acknowledgements go to.
 */
export const Sender = Schema.Struct({
  identity: SealedIdentity,
  locale: RequestLocale,
  recipient: RecipientKey,
});
export type Sender = typeof Sender.Type;

/** A sender as the acknowledgement takes them, opened. */
export const OpenedSender = Schema.Struct({ ...Identity.fields, locale: RequestLocale });
export type OpenedSender = typeof OpenedSender.Type;
