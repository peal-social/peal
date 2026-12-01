import { Effect, Option, Schema } from "effect";
import { cache } from "react";

import { serverUrl } from "#api/server-url.ts";
import { captchaSiteKey } from "#auth/captcha.ts";

/** Whether this server has contracts to end, and the captcha its form shows. */
export interface ContractFunctions {
  readonly enabled: boolean;
  readonly turnstileSiteKey: string | null;
}

const FunctionsSchema = Schema.Struct({ enabled: Schema.Boolean });

const decodeFunctions = Schema.decodeUnknownEffect(FunctionsSchema);

const readEnabled = Effect.gen(function* readEnabled() {
  const base = yield* serverUrl;

  const answered = yield* Effect.tryPromise(async () => {
    const response = await fetch(new URL("/api/contract-functions", base), {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });

    const body: unknown = await response.json();

    return body;
  });

  return (yield* decodeFunctions(answered)).enabled;
});

/**
 * For Server Components: whether this server bills, so has the functions
 * to cancel a contract and to withdraw from one (peal-server's
 * `GET /api/contract-functions`), and the Turnstile site key the form
 * shows its widget with. Read once per request. When the server cannot
 * tell, the page offers nothing it could not serve.
 */
export const contractFunctions = cache(async (): Promise<ContractFunctions> => {
  const enabled = await Effect.runPromise(
    readEnabled.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning(
          "The contract functions' settings could not be read",
          cause
        ).pipe(Effect.as(false))
      )
    )
  );

  const siteKey = await captchaSiteKey();

  return { enabled, turnstileSiteKey: Option.getOrNull(siteKey) };
});
