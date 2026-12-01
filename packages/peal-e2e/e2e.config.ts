import { web } from "@e2e-dev/web";
import type { E2EConfig } from "e2e";

// The run serves Peal itself (scripts/serve.ts): the server's local entry,
// every model in memory with the fakes and the test routes, and the web
// app's production build, each on a free port. Nothing outlives the run:
// each one starts from an empty server. The emails go to the Mailpit that
// SMTP_URL and MAILPIT_URL name, or one the run starts in Docker.

// The web app's address: it serves the pages and forwards /api to the server,
// so it is the server's PUBLIC_URL too, which the emailed links point at.
const url = "http://127.0.0.1:0";

// Synthetic values, which sign and encrypt nothing outside these runs. The
// token key is 32 bytes, for AES-256-GCM.
const authSecret = "peal-e2e-synthetic-auth-secret-0f6b2d9e4a1c7e3b";
const tokenKeys = "e2e:cGVhbC1lMmUtc3ludGhldGljLXRva2VuLWtleS0wMDE=";

export default {
  // The account each run signs up, under a new address every time (see
  // tests/first-post.e2e.ts). E2E_USER_MEMBER_PASSWORD overrides the password.
  credentials: {
    member: {
      password: "synthetic e2e password",
      username: "member@example.test",
    },
  },
  targets: [
    {
      app: {
        command: {
          args: ["scripts/serve.ts", "{port}"],
          env: {
            BETTER_AUTH_SECRET: authSecret,
            MAIL_FROM: "Peal <noreply@peal.test>",
            // As on a server French law obliges, so legal requests have
            // records to answer from.
            PEAL_LEGAL_RETENTION: "true",
            PEAL_TOKEN_KEYS: tokenKeys,
          },
          executable: "bun",
          // The runner gives the command only PATH, HOME and the temporary
          // directories besides `env`: CI's Mailpit must reach serve.ts as
          // it reaches the journeys (tests/support/mailpit.ts), or the
          // server sends to one the run starts and the journeys read the
          // other.
          inheritEnv: ["MAILPIT_URL", "SMTP_URL"],
          log: ".e2e/logs/app.log",
          startupTimeout: 120_000,
        },
        // Through the web app to the server's readiness check.
        readyUrl: "http://127.0.0.1:{port}/api/ready",
        url,
      },
      // Chromium in English and in UTC, whatever the machine's settings, so
      // pages open in English and times read the same everywhere.
      engine: web({ locale: "en-US", timezoneId: "UTC" }),
    },
  ],
  tests: "tests/**/*.e2e.ts",
} satisfies E2EConfig;
