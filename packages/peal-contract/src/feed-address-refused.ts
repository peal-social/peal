import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class FeedAddressRefused extends Schema.TaggedError<FeedAddressRefused>()(
  "FeedAddressRefused",
  {
    ...errorEnvelope,
    reason: Schema.Literals([
      "credentials",
      "malformed",
      "notHttps",
      "notPublic",
    ]).annotateKey({
      description:
        "`notHttps`: not an HTTPS address on the default port. `credentials`: it holds a user name or a password. `malformed`: too long, or not an address. `notPublic`: its host is not on the public internet.",
    }),
  },
  {
    description:
      "Peal reads feeds at public HTTPS addresses only, without a user name or a password, on the default port, at most 2048 characters long: `reason` says what this one is not. Nothing was read.",
    httpApiStatus: 422,
  }
) {}
