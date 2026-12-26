import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { ServerConfigTest } from "../src/config/ServerConfig.ts";
import { Mailer, MailerLive } from "../src/mail/Mailer.ts";
import { compositeKey } from "../src/shared/CompositeKey.ts";

/** The longest key Resend accepts. It refuses the email when the key is longer. */
const MAX_KEY_LENGTH = 256;
const LONGEST_ID = "i".repeat(128);

/** The `Idempotency-Key` header sent to Resend for each of these keys. */
const headersSentFor = (keys: readonly string[]) =>
  Effect.gen(function* () {
    const sent: (string | undefined)[] = [];
    const client = HttpClient.make((request) =>
      Effect.sync(() => {
        sent.push(request.headers["idempotency-key"]);

        return HttpClientResponse.fromWeb(request, Response.json({ id: "mail_1" }));
      }),
    );
    const layer = MailerLive.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(HttpClient.HttpClient, client),
          ServerConfigTest({ resendApiKey: Option.some(Redacted.make("re_test_key")) }),
        ),
      ),
    );

    yield* Mailer.use((mailer) =>
      Effect.forEach(
        keys,
        (idempotencyKey) =>
          mailer.send({
            email: {
              failures: [
                {
                  failureReason: "The platform refused the post.",
                  platform: "linkedin",
                  unconfirmed: false,
                },
              ],
              kind: "postPublishFailed",
              postPreview: "Hello",
              postUrl: "https://app.peal.example/ws_1/publish/post_1",
              workspaceName: "ws_1",
            },
            idempotencyKey,
            to: "owner@peal.example",
          }),
        { concurrency: 1 },
      ),
    ).pipe(Effect.provide(layer));

    return sent;
  });

describe("email idempotency keys", () => {
  it.effect("fit Resend's limit when every id has its maximum length", () =>
    Effect.gen(function* () {
      const key = compositeKey(
        "live-verify-restricted",
        LONGEST_ID,
        LONGEST_ID,
        LONGEST_ID,
        `${"o".repeat(64)}@${"d".repeat(251)}.test`,
      );
      expect(key.length).toBeGreaterThan(MAX_KEY_LENGTH);

      const [header] = yield* headersSentFor([key]);
      expect(header).toBeDefined();
      expect(header?.length).toBeGreaterThan(0);
      expect(header?.length).toBeLessThanOrEqual(MAX_KEY_LENGTH);
    }),
  );

  it.effect("stay the same for the same email and differ when only the end differs", () =>
    Effect.gen(function* () {
      const keyFor = (to: string) =>
        compositeKey("post-failed", LONGEST_ID, LONGEST_ID, LONGEST_ID, "f", to);
      const [first, retry, other] = yield* headersSentFor([
        keyFor("a@peal.example"),
        keyFor("a@peal.example"),
        keyFor("b@peal.example"),
      ]);
      expect(retry).toBe(first);
      expect(other).not.toBe(first);
    }),
  );

  it.effect(
    "attaches Peal Cloud corporate footer only when billingEnabled is true and omits it on self-hosted",
    () =>
      Effect.gen(function* () {
        const client = HttpClient.make((request) =>
          Effect.succeed(HttpClientResponse.fromWeb(request, Response.json({ id: "mail_1" }))),
        );

        const renderForBilling = (billingEnabled: boolean) =>
          Mailer.use((mailer) =>
            mailer.send({
              email: {
                inviterName: "dana@northstar.example",
                inviteUrl: "https://app.peal.example/invite/inv_1",
                kind: "workspaceInvitation",
                role: "editor",
                workspaceName: "Northstar Studio",
              },
              to: "invitee@northstar.example",
            }),
          ).pipe(
            Effect.provide(
              MailerLive.pipe(
                Layer.provide(
                  Layer.mergeAll(
                    Layer.succeed(HttpClient.HttpClient, client),
                    ServerConfigTest({ billingEnabled }),
                  ),
                ),
              ),
            ),
          );

        const cloudSent = yield* renderForBilling(true);
        expect(cloudSent.rendered.html).toContain("SIREN 133 102 822");
        expect(cloudSent.rendered.html).toContain("https://peal.social/legal/privacy-policy");
        expect(cloudSent.rendered.text).toContain("RCS La Roche-sur-Yon");

        const selfHostedSent = yield* renderForBilling(false);
        expect(selfHostedSent.rendered.html).not.toContain("133 102 822");
        expect(selfHostedSent.rendered.html).not.toContain("La Garnache");
        expect(selfHostedSent.rendered.text).not.toContain("privacy@peal.social");
      }),
  );
});
