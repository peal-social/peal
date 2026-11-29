import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class CaptchaRefused extends Schema.TaggedError<CaptchaRefused>()(
  "CaptchaRefused",
  { ...errorEnvelope },
  {
    description:
      "The server asks for a Cloudflare Turnstile token in the `x-captcha-response` header, and the request had none, or one that did not pass. Nothing was recorded.",
    httpApiStatus: 403,
  }
) {}
