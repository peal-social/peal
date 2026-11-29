import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export const WebhookUrlRefusalSchema = Schema.Literals([
  "malformed",
  "notHttps",
  "credentials",
  "tooLong",
  "notPublic",
  "unknownHost",
  "ownServer",
]).annotate({
  description:
    "Why Peal will not deliver to an address. `malformed`: it is not a URL. `notHttps`: it is not HTTPS, or names another port than 443. `credentials`: it holds a user name or a password. `tooLong`: it is longer than 2048 characters. `notPublic`: its host is, or resolves to, an address that is not public (loopback, private, link-local and the like). `unknownHost`: its host name does not resolve. `ownServer`: it is this Peal server's own address (`PUBLIC_URL`); Peal never delivers to itself, so no event makes another.",
  identifier: "WebhookUrlRefusal",
});

export type WebhookUrlRefusal = typeof WebhookUrlRefusalSchema.Type;

export class WebhookUrlRefused extends Schema.TaggedError<WebhookUrlRefused>()(
  "WebhookUrlRefused",
  {
    ...errorEnvelope,
    reason: WebhookUrlRefusalSchema.annotateKey({
      description: "Why Peal does not deliver to the address.",
    }),
  },
  {
    description:
      "Peal does not deliver to this address; `reason` says why. Nothing was saved.",
    httpApiStatus: 422,
  }
) {}
