import { fromAccessToken } from "@distilled.cloud/gcp/Credentials";
import * as Endpoint from "@distilled.cloud/gcp/Endpoint";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { GmailFilter } from "../src/GoogleWorkspace/GmailFilter.ts";
import { GmailForwarding } from "../src/GoogleWorkspace/GmailForwarding.ts";
import { GmailLabel } from "../src/GoogleWorkspace/GmailLabel.ts";
import { providers } from "../src/GoogleWorkspace/Providers.ts";
import { UserAlias } from "../src/GoogleWorkspace/UserAlias.ts";
import { engine } from "./Engine.ts";
import { fakeApi } from "./FakeApi.ts";
import { fakeGoogleWorkspace } from "./FakeGoogleWorkspace.ts";

const setup = Effect.gen(function* () {
  const fake = fakeGoogleWorkspace();
  const api = yield* fakeApi(fake.handle);

  const credentials = fromAccessToken({
    accessToken: Redacted.make("ya29.synthetic-token"),
  });
  const endpoint = Endpoint.of(api.url).pipe(Layer.orDie);
  const stack = engine(providers().pipe(Layer.provide(Layer.mergeAll(credentials, endpoint))), {
    stack: "Workspace",
    stage: "test",
  });
  return { fake, api, stack };
});

const writes = (received: ReadonlyArray<{ readonly method: string }>) =>
  received.filter((request) => request.method !== "GET").length;

describe("GoogleWorkspace", () => {
  it.live("creates, keeps, adopts, and deletes user aliases", () =>
    Effect.gen(function* () {
      const { fake, api, stack } = yield* setup;

      const program = Effect.gen(function* () {
        const hello = yield* UserAlias("Alias-hello", {
          userKey: "maxime@peal.example",
          alias: "hello@peal.example",
        });
        const privacy = yield* UserAlias("Alias-privacy", {
          userKey: "maxime@peal.example",
          alias: "privacy@peal.example",
        });

        return { hello, privacy };
      });

      const first = yield* stack.deploy(program);
      assert.strictEqual(first.hello.alias, "hello@peal.example");
      assert.deepStrictEqual([...(fake.aliases.get("maxime@peal.example") ?? [])].toSorted(), [
        "hello@peal.example",
        "privacy@peal.example",
      ]);

      // Redeploy with no changes writes nothing.
      const before = writes(api.received);
      yield* stack.deploy(program);
      assert.strictEqual(writes(api.received), before);

      // Forget state and adopt existing aliases cleanly.
      stack.forget();
      yield* stack.deploy(program, { adopt: true });
      assert.deepStrictEqual([...(fake.aliases.get("maxime@peal.example") ?? [])].toSorted(), [
        "hello@peal.example",
        "privacy@peal.example",
      ]);

      // Destroy removes both aliases.
      yield* stack.destroy();
      assert.strictEqual(fake.aliases.get("maxime@peal.example")?.size ?? 0, 0);
    }),
  );

  it.live("creates forwarding in pending status and enables auto-forwarding once verified", () =>
    Effect.gen(function* () {
      const { fake, stack } = yield* setup;

      const program = GmailForwarding("Forward", {
        userId: "maxime@peal.example",
        forwardingEmail: "owner@gmail.example",
        disposition: "archive",
      });

      // First deploy creates the forwarding address in pending status.
      const pending = yield* stack.deploy(program);
      assert.strictEqual(pending.verificationStatus, "pending");
      assert.isFalse(pending.enabled);

      // Once the owner clicks Google's verification link, the next deploy enables forwarding.
      fake.acceptForwarding("maxime@peal.example", "owner@gmail.example");
      const active = yield* stack.deploy(program);
      assert.strictEqual(active.verificationStatus, "accepted");
      assert.isTrue(active.enabled);
      assert.strictEqual(active.disposition, "archive");
      assert.deepStrictEqual(fake.autoForwarding.get("maxime@peal.example"), {
        enabled: true,
        emailAddress: "owner@gmail.example",
        disposition: "archive",
      });

      // Destroy disables auto-forwarding and removes the forwarding address.
      yield* stack.destroy();
      assert.isFalse(fake.autoForwarding.get("maxime@peal.example")?.enabled);
      assert.strictEqual(fake.forwardingAddresses.get("maxime@peal.example")?.size ?? 0, 0);
    }),
  );

  it.live("creates, updates, replaces, and deletes Gmail labels and filters", () =>
    Effect.gen(function* () {
      const { fake, stack } = yield* setup;

      const program = (labelName: string, toAddress: string) =>
        Effect.gen(function* () {
          const label = yield* GmailLabel("Label-privacy", {
            userId: "owner@gmail.example",
            name: labelName,
          });
          const filter = yield* GmailFilter("Filter-privacy", {
            userId: "owner@gmail.example",
            criteria: { to: toAddress },
            action: { addLabelIds: [label.labelId] },
          });

          return { label, filter };
        });

      const first = yield* stack.deploy(program("Peal/Privacy", "privacy@peal.example"));
      assert.strictEqual(first.label.name, "Peal/Privacy");
      assert.deepStrictEqual(first.filter.action.addLabelIds, [first.label.labelId]);

      // Renaming the label updates it in place; changing filter criteria replaces the filter.
      const second = yield* stack.deploy(program("Peal/Legal", "legal@peal.example"));
      assert.strictEqual(second.label.labelId, first.label.labelId);
      assert.strictEqual(second.label.name, "Peal/Legal");
      assert.notStrictEqual(second.filter.filterId, first.filter.filterId);
      assert.strictEqual(fake.filters.get("owner@gmail.example")?.size, 1);

      yield* stack.destroy();
      assert.strictEqual(fake.labels.get("owner@gmail.example")?.size ?? 0, 0);
      assert.strictEqual(fake.filters.get("owner@gmail.example")?.size ?? 0, 0);
    }),
  );
});
