import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { makeReviewServer, reviewWorkspaceId } from "./review-harness.ts";

describe("mail a user can trigger is limited", () => {
  it.live("stops sending review mail to one recipient after the daily limit", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      yield* server.createPost("post_a", { text: "Copy" });
      for (let index = 0; index < 25; index += 1) {
        yield* server.createBatch(["post_a"], { recipientEmail: "client@client.example" });
      }
      expect((yield* server.mailer.getSentEmails).length).toBeLessThanOrEqual(10);
    }).pipe(Effect.scoped),
  );

  it.live("shares the workspace allowance between review mail and invitations", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer({ config: { billingEnabled: true } });
      yield* server.createPost("post_a", { text: "Copy" });
      for (let index = 0; index < 20; index += 1) {
        yield* server.createBatch(["post_a"], {
          recipientEmail: `client${String(index)}@client.example`,
        });
        yield* server.v1("InviteMember", {
          input: {
            email: `invitee${String(index)}@client.example`,
            invitationId: `inv_${String(index)}`,
            role: "editor",
            workspaceId: reviewWorkspaceId,
          },
          token: "owner_token",
        });
      }
      const sent = yield* server.mailer.getSentEmails;
      const invitations = sent.filter((mail) => mail.rendered.subject.startsWith("You're invited"));
      expect(sent).toHaveLength(20);
      expect(invitations).toHaveLength(10);
    }).pipe(Effect.scoped),
  );

  it.live("refuses anything that is not one plain address", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      yield* server.createPost("post_a", { text: "Copy" });
      for (const recipientEmail of [
        "a@client.example, b@client.example",
        "Client <a@client.example>",
        "a@client.example\r\nBcc: b@client.example",
        "not-an-address",
        "a@client.example;b@client.example",
      ]) {
        const response = yield* server.createBatch(["post_a"], { recipientEmail });
        expect(response.status).toBe(400);
      }
      const invite = yield* server.v1("InviteMember", {
        input: {
          email: "a@client.example, b@client.example",
          invitationId: "inv_many",
          role: "editor",
          workspaceId: reviewWorkspaceId,
        },
        token: "owner_token",
      });
      expect(invite.status).toBe(400);
      const sent = yield* server.mailer.getSentEmails;
      expect(sent).toHaveLength(0);
    }).pipe(Effect.scoped),
  );

  it.live("keeps links written by the sender out of review mail", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      yield* server.createPost("post_a", { text: "Copy" });
      const response = yield* server.createBatch(["post_a"], {
        recipientEmail: "client@client.example",
        title:
          "Your account is locked, visit https://login.attacker.example/reset or attacker.example",
      });
      expect(response.status).toBe(201);
      const [mail] = yield* server.mailer.getSentEmails;
      expect(mail).toBeDefined();
      const all = `${mail?.rendered.subject}\n${mail?.rendered.text}\n${mail?.rendered.html}`;
      expect(all).not.toContain("attacker.example");
      expect(mail?.rendered.subject).not.toContain("locked");
    }).pipe(Effect.scoped),
  );

  it.live("limits verification mail to one address and cleans the sign-up name", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      const headers = { origin: "https://app.peal.example" };
      const email = "new-person@client.example";
      const signUp = yield* server.request("/api/auth/sign-up/email", {
        body: {
          email,
          name: "you won, claim it at https://prize.attacker.example",
          password: "correct-horse-battery-staple",
        },
        headers,
      });
      expect(signUp.status).toBe(200);
      const password = "another-battery-staple";
      // A repeated sign-up and a refused sign-in mail a link to the same address too.
      yield* Effect.forEach(
        Array.from({ length: 15 }),
        () =>
          Effect.all(
            [
              server.request("/api/auth/send-verification-email", { body: { email }, headers }),
              server.request("/api/auth/sign-up/email", {
                body: { email, name: "New person", password },
                headers,
              }),
              server.request("/api/auth/sign-in/email", { body: { email, password }, headers }),
            ],
            { concurrency: 1 },
          ),
        { concurrency: "unbounded" },
      );

      const sent = yield* server.mailer.getSentEmails;
      expect(sent.length).toBeGreaterThan(1);
      expect(sent.length).toBeLessThanOrEqual(10);
      expect(sent[0]?.rendered.text).not.toContain("attacker.example");
    }).pipe(Effect.scoped),
  );

  it.live("refuses a sign-up name that is longer than a name", () =>
    Effect.gen(function* () {
      const server = yield* makeReviewServer();
      const signUp = (email: string, name: string) =>
        server.request("/api/auth/sign-up/email", {
          body: { email, name, password: "correct-horse-battery-staple" },
          headers: { origin: "https://app.peal.example" },
        });

      const refused = yield* signUp("long@client.example", "a".repeat(20_000));
      expect(refused.status).toBe(400);
      expect(refused.text).toContain("NAME_TOO_LONG");
      const sent = yield* server.mailer.getSentEmails;
      expect(sent).toHaveLength(0);

      const accepted = yield* signUp("longest@client.example", "a".repeat(120));
      expect(accepted.status).toBe(200);
    }).pipe(Effect.scoped),
  );
});
