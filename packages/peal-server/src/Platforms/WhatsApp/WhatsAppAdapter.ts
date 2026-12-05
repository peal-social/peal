import type { Checked } from "@distilled.cloud/core/config";
import {
  Credentials as WhatsAppCredentials,
  DEFAULT_API_VERSION,
  type Config as WhatsAppConfig,
} from "@distilled.cloud/whatsapp/Credentials";
import { Retry as WhatsAppRetry } from "@distilled.cloud/whatsapp/Retry";
import { getWhatsAppBusinessAccountPhoneNumbers } from "@distilled.cloud/whatsapp/whatsapp";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { PlatformAdapter, Reached } from "../Adapter.ts";
import { PlatformHttp } from "../PlatformHttp.ts";
import { ContentRefused } from "../Refusal/ContentRefused.ts";
import { SignInRefused } from "../Refusal/SignInRefused.ts";
import { Unavailable } from "../Refusal/Unavailable.ts";
import { withSdk } from "../SdkHttp.ts";
import { type WhatsAppSettings, defaultWhatsAppApiBaseUrl } from "./WhatsAppSettings.ts";

/** Baseline scopes required for WhatsApp Business Cloud API messaging & management. */
export const whatsappScopes: ReadonlyArray<string> = [
  "whatsapp_business_messaging",
  "whatsapp_business_management",
  "business_management",
];

const TokenExchange = Schema.Struct({
  access_token: Schema.String,
  expires_in: Schema.optionalKey(Schema.Number),
});
const decodeTokenExchange = Schema.decodeUnknownEffect(Schema.fromJsonString(TokenExchange));

const BusinessesResponse = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      name: Schema.optionalKey(Schema.String),
      owned_whatsapp_business_accounts: Schema.optionalKey(
        Schema.Struct({
          data: Schema.Array(
            Schema.Struct({
              id: Schema.String,
              name: Schema.optionalKey(Schema.String),
            }),
          ),
        }),
      ),
    }),
  ),
});
const decodeBusinesses = Schema.decodeUnknownEffect(Schema.fromJsonString(BusinessesResponse));

const textDecoder = new TextDecoder();

/**
 * WhatsApp Business Cloud API platform adapter (OAuth / Meta Embedded Signup).
 * Messaging-only platform: connects a WABA phone number (`account.id = phoneNumberId`,
 * `account.server = wabaId`) for direct messaging via `WhatsAppInbox`.
 */
export const whatsappAdapter = (settings: WhatsAppSettings) =>
  Effect.gen(function* () {
    const http = yield* PlatformHttp;
    const apiBaseUrl = settings.apiBaseUrl || defaultWhatsAppApiBaseUrl;

    const onWhatsApp = (token: string) =>
      withSdk({ credentials: WhatsAppCredentials, retry: WhatsAppRetry }, {
        accessToken: Redacted.make(token),
        apiVersion: DEFAULT_API_VERSION,
        apiBaseUrl,
      } as Checked<WhatsAppConfig>);

    const start: Extract<PlatformAdapter["signIn"], { readonly _tag: "Redirect" }>["start"] = ({
      state,
      redirectUri,
      scopes,
      client,
    }) =>
      Effect.sync(() => {
        const appId = client?.clientId ?? settings.appId;
        const requestedScopes = scopes && scopes.length > 0 ? scopes : whatsappScopes;
        const url = new URL(`https://www.facebook.com/${DEFAULT_API_VERSION}/dialog/oauth`);
        url.searchParams.set("client_id", appId);
        url.searchParams.set("redirect_uri", redirectUri);
        url.searchParams.set("state", state);
        url.searchParams.set("response_type", "code");
        url.searchParams.set("scope", requestedScopes.join(","));
        if (settings.configId !== null && settings.configId !== "") {
          url.searchParams.set("config_id", settings.configId);
          url.searchParams.set("override_default_response_type", "true");
          url.searchParams.set("extras", JSON.stringify({ setup: {} }));
        }
        return { url: url.toString(), kept: "", server: null };
      });

    const complete: Extract<
      PlatformAdapter["signIn"],
      { readonly _tag: "Redirect" }
    >["complete"] = ({ code, redirectUri, client }) =>
      Effect.gen(function* () {
        const appId = client?.clientId ?? settings.appId;
        const appSecret = Redacted.value(client?.clientSecret ?? settings.appSecret);
        const tokenUrl = new URL(`${apiBaseUrl}/${DEFAULT_API_VERSION}/oauth/access_token`);
        tokenUrl.searchParams.set("client_id", appId);
        tokenUrl.searchParams.set("client_secret", appSecret);
        tokenUrl.searchParams.set("redirect_uri", redirectUri);
        tokenUrl.searchParams.set("code", code);

        const tokenRes = yield* http
          .send({
            url: tokenUrl,
            method: "GET",
            headers: { accept: "application/json" },
            body: null,
          })
          .pipe(Effect.mapError(() => Unavailable.make({ code: "network" })));
        if (tokenRes.status !== 200) {
          return yield* SignInRefused.make({ reason: "failed" });
        }
        const token = yield* decodeTokenExchange(textDecoder.decode(tokenRes.body)).pipe(
          Effect.mapError(() => SignInRefused.make({ reason: "failed" })),
        );

        const bizUrl = new URL(`${apiBaseUrl}/${DEFAULT_API_VERSION}/me/businesses`);
        bizUrl.searchParams.set("fields", "id,name,owned_whatsapp_business_accounts{id,name}");
        const bizRes = yield* http
          .send({
            url: bizUrl,
            method: "GET",
            headers: {
              authorization: `Bearer ${token.access_token}`,
              accept: "application/json",
            },
            body: null,
          })
          .pipe(Effect.mapError(() => Unavailable.make({ code: "network" })));
        if (bizRes.status !== 200) {
          return yield* SignInRefused.make({ reason: "failed" });
        }
        const businesses = yield* decodeBusinesses(textDecoder.decode(bizRes.body)).pipe(
          Effect.mapError(() => SignInRefused.make({ reason: "failed" })),
        );

        const reached: Array<Reached> = [];
        for (const biz of businesses.data) {
          for (const waba of biz.owned_whatsapp_business_accounts?.data ?? []) {
            const phones = yield* getWhatsAppBusinessAccountPhoneNumbers({
              WABA_ID: waba.id,
            }).pipe(
              onWhatsApp(token.access_token),
              Effect.provideService(PlatformHttp, http),
              Effect.orElseSucceed(() => ({ data: [] })),
            );
            for (const phone of phones.data ?? []) {
              const phoneId = phone.id;
              if (phoneId === undefined || phoneId === "") continue;
              const displayPhone = phone.display_phone_number ?? phoneId;
              const displayName = phone.verified_name ?? waba.name ?? displayPhone;
              reached.push({
                platformAccountId: phoneId,
                handle: displayPhone,
                displayName,
                avatarUrl: null,
                secret: {
                  accessToken: token.access_token,
                  refreshToken: null,
                  account: { id: phoneId, server: waba.id },
                  lifetime: { _tag: "Lasting" },
                  scopes: [...whatsappScopes],
                },
                lifetime: { _tag: "Lasting" },
                scopes: [...whatsappScopes],
              });
            }
          }
        }
        if (reached.length === 0) {
          return yield* SignInRefused.make({ reason: "failed" });
        }
        return reached;
      });

    const adapter: PlatformAdapter = {
      platform: "whatsapp",
      capabilities: { server: false, threads: false, maxMedia: 1, lookUp: false },
      signIn: { _tag: "Redirect", start, complete },
      publish: () => Effect.fail(ContentRefused.make({ code: "unsupportedPlatform" })),
      resume: () => Effect.fail(ContentRefused.make({ code: "unsupportedPlatform" })),
    };

    return adapter;
  });
