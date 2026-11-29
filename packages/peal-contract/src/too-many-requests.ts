import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export class TooManyRequests extends Schema.TaggedError<TooManyRequests>()(
  "TooManyRequests",
  {
    ...errorEnvelope,
    limit: Schema.Int.annotateKey({
      description: "How many requests the credential may send in a window.",
    }),
    policy: Schema.optionalKey(
      Schema.Literals(["default", "free", "override"])
    ).annotateKey({
      description:
        "The policy that set `limit`, as `RateLimit-Policy` names it: `default`, the server's setting; `free`, a billing account without a payment method, on a server that bills; `override`, a limit Peal set for the workspace on request. Absent from older servers.",
    }),
    retryAfterSeconds: Schema.Int.annotateKey({
      description:
        "How many seconds until the window ends, as the `Retry-After` header says.",
    }),
    windowSeconds: Schema.Int.annotateKey({
      description: "How long a window lasts, in seconds.",
    }),
    withPaymentMethod: Schema.optionalKey(Schema.Int).annotateKey({
      description:
        "On the `free` policy, the limit the credential gets once the billing account has a payment method.",
    }),
  },
  {
    description:
      "This credential sent more than `limit` requests in `windowSeconds` seconds: nothing was done. Wait `retryAfterSeconds` seconds, as the `Retry-After` header says, then send the request again. Every answer to a key or a token carries the `RateLimit-Policy` and `RateLimit` headers, which say how many requests are left. `policy` says which limit applied: on a server that bills, a billing account without a payment method sends fewer (`free`), and `withPaymentMethod` is what a payment method gives.",
    httpApiStatus: 429,
  }
) {}
