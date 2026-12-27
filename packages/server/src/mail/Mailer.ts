import * as ResendCredentials from "@distilled.cloud/resend/Credentials";
import { createEmail } from "@distilled.cloud/resend/resend";
import { ReconnectAlertFailed, ReconnectAlerts } from "@peal/domain";
import type { PealEmail, RenderedEmail } from "@peal/emails";
import { PEAL_CLOUD_OPERATOR_FOOTER, renderEmail } from "@peal/emails";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Metric from "effect/Metric";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import { ServerConfig } from "../config/ServerConfig.ts";
import { OperationalStore, sha256Hex } from "../db/OperationalStore.ts";
import { compositeKey } from "../shared/CompositeKey.ts";
import { accessEndReason } from "./AccessEndReason.ts";
import { AlertedAccount } from "./AlertedAccount.ts";
import { takeOwnerMail } from "./UserMail.ts";

export const mailDeliveryFailuresTotal = Metric.counter("peal.mail.failures", {
  description: "Total transactional email delivery failures",
  incremental: true,
});

export class MailDeliveryError extends Schema.TaggedError<
  MailDeliveryError,
  { readonly brand: unique symbol }
>()("MailDeliveryError", {
  reason: Schema.String,
}) {}

export interface SentEmailRecord {
  readonly email: PealEmail;
  readonly from: string;
  readonly id: string;
  readonly idempotencyKey?: string | undefined;
  readonly rendered: RenderedEmail;
  readonly to: string;
}

export interface MailerShape {
  readonly getSentEmails: Effect.Effect<readonly SentEmailRecord[]>;
  readonly send: (input: {
    readonly email: PealEmail;
    readonly idempotencyKey?: string;
    readonly to: string;
  }) => Effect.Effect<SentEmailRecord, MailDeliveryError>;
}

/**
 * Transactional mailer rendering `@peal/emails` templates and delivering via `@distilled.cloud/resend`.
 */
export class Mailer extends Context.Service<Mailer, MailerShape>()("Peal/Mailer") {}

/**
 * In-memory `Mailer` recording every rendered email for tests and local self-hosting without Resend.
 */
export const MailerMemory: Layer.Layer<Mailer> = Layer.effect(
  Mailer,
  Effect.gen(function* () {
    const sentRef = yield* Ref.make<readonly SentEmailRecord[]>([]);

    const send: MailerShape["send"] = Effect.fn(function* ({ email, idempotencyKey, to }) {
      const rendered = renderEmail(email, { appUrl: "http://127.0.0.1:4173" });
      const current = yield* Ref.get(sentRef);
      const record: SentEmailRecord = {
        email,
        from: "Peal <no-reply@peal.local>",
        id: `mail_mem_${String(current.length + 1)}`,
        ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
        rendered,
        to,
      };
      yield* Ref.update(sentRef, (items) => [...items, record]);

      return record;
    });

    return {
      getSentEmails: Ref.get(sentRef),
      send,
    };
  }),
);

/**
 * Live `Mailer` delivering `@peal/emails` HTML + plain text via `@distilled.cloud/resend`.
 * Captures emails in memory for tests and local dev when `RESEND_API_KEY` is unset,
 * and fails closed in production (`NODE_ENV === "production"`) so emails never silently vanish.
 */
export const MailerLive: Layer.Layer<Mailer, never, ServerConfig | HttpClient.HttpClient> =
  Layer.effect(
    Mailer,
    Effect.gen(function* () {
      const config = yield* ServerConfig;
      const httpClient = yield* HttpClient.HttpClient;
      const sentRef = yield* Ref.make<readonly SentEmailRecord[]>([]);
      const isProduction = config.nodeEnv.toLowerCase() === "production";
      const resendCredsLayer = Option.isSome(config.resendApiKey)
        ? ResendCredentials.fromApiKey({
            apiKey: config.resendApiKey.value,
          })
        : null;

      if (isProduction && resendCredsLayer === null) {
        yield* Effect.logError(
          "RESEND_API_KEY is not configured in production; transactional email delivery will fail closed.",
        );
      }

      const renderOptions = {
        appUrl: config.appUrl,
        ...(config.billingEnabled ? { operatorFooter: PEAL_CLOUD_OPERATOR_FOOTER } : {}),
      };

      const send: MailerShape["send"] = Effect.fn(function* ({ email, idempotencyKey, to }) {
        const rendered = renderEmail(email, renderOptions);

        if (resendCredsLayer === null) {
          if (isProduction) {
            yield* Metric.update(
              Metric.withAttributes(mailDeliveryFailuresTotal, {
                reason: "missing_resend_api_key",
              }),
              1,
            );
            yield* Effect.logError(
              "Refusing to drop transactional email in production because RESEND_API_KEY is unset",
            ).pipe(
              Effect.annotateLogs({
                emailKind: email.kind,
                hasIdempotencyKey: idempotencyKey !== undefined,
              }),
            );

            return yield* new MailDeliveryError({
              reason: "RESEND_API_KEY is required in production to deliver transactional emails.",
            });
          }

          const current = yield* Ref.get(sentRef);
          const record: SentEmailRecord = {
            email,
            from: config.emailFrom,
            id: `mail_local_${String(current.length + 1)}`,
            ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
            rendered,
            to,
          };
          yield* Ref.update(sentRef, (items) => [...items.slice(-199), record]);

          return record;
        }

        // Resend refuses a key over 256 characters, and ids and addresses alone can take more.
        const providerKey =
          idempotencyKey !== undefined
            ? { idempotencyKey: yield* sha256Hex(idempotencyKey) }
            : undefined;

        const response = yield* createEmail({
          from: config.emailFrom,
          html: rendered.html,
          ...providerKey,
          subject: rendered.subject,
          text: rendered.text,
          to,
        }).pipe(
          Effect.provide(resendCredsLayer),
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.tapError((error) =>
            Metric.update(
              Metric.withAttributes(mailDeliveryFailuresTotal, {
                reason: "provider_error",
              }),
              1,
            ).pipe(
              Effect.andThen(
                Effect.logError("Transactional email delivery failed via Resend").pipe(
                  Effect.annotateLogs({
                    emailKind: email.kind,
                    errorTag: error._tag,
                    hasIdempotencyKey: idempotencyKey !== undefined,
                  }),
                ),
              ),
            ),
          ),
          Effect.mapError((error) => new MailDeliveryError({ reason: String(error) })),
        );

        const record: SentEmailRecord = {
          email,
          from: config.emailFrom,
          id: response.id,
          ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
          rendered,
          to,
        };
        yield* Ref.update(sentRef, (items) => [...items.slice(-199), record]);

        return record;
      });

      return {
        getSentEmails: Ref.get(sentRef),
        send,
      };
    }),
  );

const resolveReconnectEventBucket = (args: {
  readonly eventId?: string | undefined;
  readonly expiresAt: DateTime.Utc | null;
}): string => {
  if (args.eventId !== undefined && args.eventId.length > 0) {
    return args.eventId;
  }

  if (args.expiresAt !== null) {
    return `exp-${String(Math.floor(DateTime.toEpochMillis(args.expiresAt) / 86_400_000))}`;
  }

  return "needs-reconnect";
};

/**
 * Domain `ReconnectAlerts` ExternalSystem implementation sending immediate reconnect emails via `Mailer`.
 */
export const ReconnectAlertsLive = ReconnectAlerts.toLayer(
  Effect.gen(function* () {
    const mailer = yield* Mailer;
    const config = yield* ServerConfig;
    const maybeStore = yield* Effect.serviceOption(OperationalStore);

    return {
      notifyReconnectRequired: Effect.fn(function* (args) {
        const reconnectUrl = `${config.appUrl.replace(/\/+$/, "")}/${encodeURIComponent(args.workspaceId)}/settings/connections?reconnect=${encodeURIComponent(args.socialAccountId)}`;
        const ownerEmails = Option.isSome(maybeStore)
          ? yield* (
              maybeStore.value
                .listOwnerEmails(args.workspaceId)
                // Dying has the event delivered again, once the database answers.
                .pipe(Effect.orDie)
            )
          : [];
        const fromDomain = config.emailFrom.split("@")[1]?.replace(/>.*$/u, "").trim();
        const fallbackRecipients =
          Option.isNone(maybeStore) && fromDomain !== undefined && fromDomain.length > 0
            ? [`alerts+${args.workspaceId}@${fromDomain}`]
            : [];
        const recipients = ownerEmails.length > 0 ? ownerEmails : fallbackRecipients;
        const { handle, workspaceName } = yield* AlertedAccount;
        const eventBucket = resolveReconnectEventBucket(args);
        // From the reason as it came, so a redelivered event keeps its key.
        const reasonDigest = (yield* sha256Hex(args.reason)).slice(0, 12);

        // Every owner gets a try before one failure has the event delivered again.
        yield* Effect.validate(
          recipients,
          (recipient) =>
            Effect.gen(function* () {
              if (
                Option.isSome(maybeStore) &&
                !(yield* takeOwnerMail({
                  billingEnabled: config.billingEnabled,
                  sort: "connection",
                  store: maybeStore.value,
                  to: recipient,
                  workspaceId: args.workspaceId,
                }).pipe(Effect.orDie))
              ) {
                return;
              }

              yield* mailer.send({
                email: {
                  connectionHandle: handle,
                  kind: "accountReconnectRequired",
                  platform: args.platform,
                  reason:
                    args.expiresAt === null
                      ? args.reason
                      : accessEndReason({ endsAt: args.expiresAt, isEnded: false }),
                  reconnectUrl,
                  workspaceName,
                },
                idempotencyKey: compositeKey(
                  "reconnect",
                  args.workspaceId,
                  args.socialAccountId,
                  eventBucket,
                  reasonDigest,
                  recipient,
                ),
                to: recipient,
              });
            }),
          { concurrency: 4, discard: true },
        ).pipe(Effect.mapError(([error]) => new ReconnectAlertFailed({ reason: error.reason })));

        return { delivered: true };
      }),
    };
  }),
);
