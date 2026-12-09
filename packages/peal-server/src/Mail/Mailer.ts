import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type { MailDeliveryFailed } from "./MailDeliveryFailed.ts";

/** One email to one address, rendered, as a transport takes it. */
export interface Email {
  /** Overrides the transport's default `MAIL_FROM` when set (e.g. welcome or billing emails). */
  readonly from?: string;
  /** Reply-To address when replies should go somewhere other than `from`. */
  readonly replyTo?: string;
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  /** Headers of its own, such as a digest's `List-Unsubscribe`; none for most. */
  readonly headers?: Readonly<Record<string, string>>;
  /**
   * The same for every attempt at one email, so a transport that keeps
   * them (Resend, for a day) sends it once however often it is tried.
   */
  readonly idempotencyKey?: string;
}

/**
 * Sends email from Peal's address: through Resend's API with
 * `@distilled.cloud/resend` (`ResendMailer`), or through any SMTP server,
 * Mailpit in development and whatever a self-hoster runs (`SmtpMailer`).
 * `MailerLive` picks one from the settings.
 */
export class Mailer extends Context.Service<
  Mailer,
  { readonly send: (email: Email) => Effect.Effect<void, MailDeliveryFailed> }
>()("Peal/Mailer") {}
