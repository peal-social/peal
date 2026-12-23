import { PealClient as GeneratedPealClient } from "../Client.js";
import { WebhooksClient } from "../api/resources/webhooks/client/Client.js";
import {
  constructStandardWebhookEvent,
  verifyStandardWebhookSignature,
  type StandardWebhookHeaders,
  type VerifiedPealWebhookEvent,
  type VerifyWebhookOptions,
} from "./webhooks.js";

const readEnv = (name: string): string | undefined => {
  if (typeof process === "undefined") {
    return undefined;
  }

  const value = process.env?.[name]?.trim();

  return value ? value : undefined;
};

/** Webhook endpoints, plus signature checks for the requests Peal sends you. */
export class PealWebhooksClient extends WebhooksClient {
  /** Returns whether the signature is valid. Throws if a header is missing or too old. */
  public async verifySignature(
    rawBody: string,
    headers: StandardWebhookHeaders | Headers,
    secret: string,
    options?: VerifyWebhookOptions
  ): Promise<boolean> {
    return verifyStandardWebhookSignature(rawBody, headers, secret, options);
  }

  /**
   * Checks the signature and returns the event.
   * Throws `PealWebhookVerificationError` when the request is not from Peal or is too old.
   */
  public async constructEvent(
    rawBody: string,
    headers: StandardWebhookHeaders | Headers,
    secret: string,
    options?: VerifyWebhookOptions
  ): Promise<VerifiedPealWebhookEvent> {
    return constructStandardWebhookEvent(rawBody, headers, secret, options);
  }
}

export declare namespace PealClient {
  export type Options = GeneratedPealClient.Options;
  export type RequestOptions = GeneratedPealClient.RequestOptions;
}

/**
 * The Peal API client. Reads `PEAL_API_KEY` and `PEAL_BASE_URL` from the environment
 * when `token`, and `baseUrl` or `environment`, are not passed.
 */
export class PealClient extends GeneratedPealClient {
  private _pealWebhooks: PealWebhooksClient | undefined;

  constructor(options: PealClient.Options = {}) {
    const { baseUrl, environment } = options;

    if (baseUrl !== undefined && environment !== undefined) {
      throw new Error("Pass either baseUrl or environment, not both");
    }

    if (typeof baseUrl === "string" && baseUrl.trim() === "") {
      throw new Error("baseUrl must not be empty");
    }

    const envBaseUrl =
      baseUrl === undefined && environment === undefined
        ? readEnv("PEAL_BASE_URL")
        : undefined;

    super(envBaseUrl === undefined ? options : { ...options, baseUrl: envBaseUrl });
  }

  public override get webhooks(): PealWebhooksClient {
    return (this._pealWebhooks ??= new PealWebhooksClient(this._options));
  }
}
