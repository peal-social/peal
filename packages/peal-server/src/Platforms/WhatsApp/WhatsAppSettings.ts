import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

/**
 * Operator settings for WhatsApp Business Cloud API (OAuth / Embedded Signup + webhooks):
 *
 * - `WHATSAPP_APP_ID` / `WHATSAPP_APP_SECRET` (fallback `META_APP_ID` / `META_APP_SECRET`):
 *   Meta app credentials used for OAuth / Embedded Signup and webhook HMAC verification.
 * - `WHATSAPP_CONFIG_ID` (optional): Facebook Login for Business / Embedded Signup configuration ID.
 * - `WHATSAPP_WEBHOOK_VERIFY_TOKEN` (fallback `META_WEBHOOK_VERIFY_TOKEN`): challenge token for
 *   `GET /api/platform-events/whatsapp`.
 * - `WHATSAPP_API_BASE_URL` (optional): Graph API base URL (defaults to `https://graph.facebook.com`).
 */
export interface WhatsAppSettings {
  readonly appId: string;
  readonly appSecret: Redacted.Redacted<string>;
  readonly configId: string | null;
  readonly webhookVerifyToken: Redacted.Redacted<string> | null;
  readonly apiBaseUrl: string;
}

export const defaultWhatsAppApiBaseUrl = "https://graph.facebook.com";

export const whatsappSettings: Effect.Effect<WhatsAppSettings | null, Config.ConfigError> =
  Effect.gen(function* () {
    const waAppId = yield* Config.option(Config.String("WHATSAPP_APP_ID"));
    const metaAppId = yield* Config.option(Config.String("META_APP_ID"));
    const appId = Option.orElse(waAppId, () => metaAppId);

    const waSecret = yield* Config.option(Config.Redacted("WHATSAPP_APP_SECRET"));
    const metaSecret = yield* Config.option(Config.Redacted("META_APP_SECRET"));
    const appSecret = Option.orElse(waSecret, () => metaSecret);

    if (Option.isNone(appId) || Option.isNone(appSecret)) return null;

    const configId = yield* Config.option(Config.String("WHATSAPP_CONFIG_ID"));
    const waVerify = yield* Config.option(Config.Redacted("WHATSAPP_WEBHOOK_VERIFY_TOKEN"));
    const metaVerify = yield* Config.option(Config.Redacted("META_WEBHOOK_VERIFY_TOKEN"));
    const webhookVerifyToken = Option.orElse(waVerify, () => metaVerify);
    const apiBaseUrl = yield* Config.String("WHATSAPP_API_BASE_URL").pipe(
      Config.withDefault(defaultWhatsAppApiBaseUrl),
    );

    return {
      appId: appId.value,
      appSecret: appSecret.value,
      configId: Option.getOrNull(configId),
      webhookVerifyToken: Option.getOrNull(webhookVerifyToken),
      apiBaseUrl: apiBaseUrl.replace(/\/+$/u, ""),
    };
  });
