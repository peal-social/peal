import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { makeTestServerConfig, validateServerConfigSecrets } from "../src/config/ServerConfig.ts";

const strong = Redacted.make("synthetic-strong-secret-8d1f0c7b6a594e32");

describe("secrets published in the deployment stack", () => {
  it.effect("refuses to start on the values earlier versions generated for local stages", () =>
    Effect.gen(function* () {
      for (const nodeEnv of ["production", "development"]) {
        for (const secrets of [
          {
            authSecret: Redacted.make("local-alice-better-auth-secret-0123456789abcdef"),
            encryptionKey: strong,
          },
          {
            authSecret: strong,
            encryptionKey: Redacted.make("local-pr-12-encryption-key-0123456789abcdef"),
          },
        ]) {
          const exit = yield* Effect.exit(
            validateServerConfigSecrets(
              makeTestServerConfig({
                ...secrets,
                databaseUrl: Option.some(Redacted.make("postgres://peal:pw@localhost/peal")),
                nodeEnv,
              }),
            ),
          );
          expect(Exit.isFailure(exit)).toBe(true);
        }
      }
    }),
  );
});
