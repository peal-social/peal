import type { DatabaseInput } from "@alchemy.run/better-auth/Database";
// The Better Auth instance the `auth` command line reads to generate
// src/Auth/AuthSchema.ts (`nx run peal-server:auth:generate`): the server's
// own options over the Drizzle adapter, in the Postgres schema `auth`. It
// serves no request and opens no connection. Tables depend on the plugins
// and the options that shape columns, never on these settings, which only
// need to be valid.
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { betterAuth } from "better-auth";
import { drizzle } from "drizzle-orm/node-postgres";
import * as Option from "effect/Option";
import { authOptions } from "../src/Auth/AuthOptions.ts";
import { authSchemaName } from "../src/Auth/AuthSchemaName.ts";

const never = () => Promise.resolve(false);

export const auth = betterAuth({
  ...authOptions(
    {
      publicUrl: "http://localhost:8787",
      trustedOrigins: [],
      ipAddressHeaders: ["x-forwarded-for"],
      trustedProxies: [],
      requireEmailVerification: true,
      rateLimit: true,
      signUp: "open",
      staffTwoStep: false,
      dynamicClientRegistration: true,
      mcpAllowedOrigins: [],
      openaiAppsChallenge: Option.none(),
      captcha: Option.none(),
      google: Option.none(),
      oidc: Option.none(),
    },
    { mail: () => undefined, invited: never, isMember: never, created: () => undefined },
  ),
  secret: "synthetic-schema-generator-secret-0123456789",
  // As Alchemy's Drizzle layer passes it: the adapter is typed for the plain options.
  database: drizzleAdapter(drizzle.mock(), {
    provider: "pg",
    schemaName: authSchemaName,
  }) as unknown as DatabaseInput,
});
