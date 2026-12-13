import { fromApiKey } from "@distilled.cloud/resend/Credentials";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { ApiKey } from "../src/Resend/ApiKey.ts";
import { Domain, type DomainProps } from "../src/Resend/Domain.ts";
import { providers } from "../src/Resend/Providers.ts";
import { engine } from "./Engine.ts";
import { fakeApi } from "./FakeApi.ts";
import { fakeResend } from "./FakeResend.ts";

const setup = Effect.gen(function* () {
  const resend = fakeResend();
  const api = yield* fakeApi(resend.handle);

  const credentials = fromApiKey({
    apiKey: Redacted.make("re_synthetic_deployer"),
    apiBaseUrl: api.url,
  });
  const stack = engine(providers().pipe(Layer.provide(credentials)), {
    stack: "Mail",
    stage: "test",
  });
  return { resend, api, stack };
});

const program = (domain: Partial<DomainProps> = {}, keyName = "peal-server test") =>
  Effect.gen(function* () {
    const sending = yield* Domain("Sending", {
      name: "peal.example",
      region: "eu-west-1",
      ...domain,
    });
    const key = yield* ApiKey("Server", {
      name: keyName,
      permission: "sending_access",
      domainId: sending.domainId,
    });

    return { domainId: sending.domainId, records: sending.records, status: sending.status, key };
  });

const writes = (received: ReadonlyArray<{ readonly method: string }>) =>
  received.filter((request) => request.method !== "GET").length;

describe("Resend", () => {
  it.live("creates the domain with its DNS records and a sending key for it alone", () =>
    Effect.gen(function* () {
      const { resend, stack } = yield* setup;
      const out = yield* stack.deploy(program());

      const domain = resend.domains.get(out.domainId);
      assert.strictEqual(domain?.name, "peal.example");
      assert.strictEqual(domain?.region, "eu-west-1");
      assert.isFalse(domain?.open_tracking);
      assert.isFalse(domain?.click_tracking);
      // Asked to check its records: the zone's stack declares them.
      assert.strictEqual(domain?.status, "pending");
      assert.deepStrictEqual(
        out.records.map((record) => `${record.record} ${record.type} ${record.name}`),
        ["SPF MX send", "SPF TXT send", "DKIM TXT resend._domainkey"],
      );

      const [key] = [...resend.keys.values()];
      assert.strictEqual(key?.permission, "sending_access");
      assert.strictEqual(key?.domain_id, out.domainId);
      assert.strictEqual(Redacted.value(out.key.token), `re_synthetic_${key?.id}`);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
  );

  it.live("changes nothing when nothing changed, and only what drifted otherwise", () =>
    Effect.gen(function* () {
      const { api, resend, stack } = yield* setup;
      const first = yield* stack.deploy(program());

      const before = writes(api.received);
      yield* stack.deploy(program());
      // Nothing changed: the engine plans nothing and nothing is written.
      assert.strictEqual(writes(api.received) - before, 0);

      // When the domain is reconciled (here its TLS changes), drift made by
      // hand at Resend is put back; the key is renamed in place.
      const domain = resend.domains.get(first.domainId);
      if (domain !== undefined) domain.click_tracking = true;
      const second = yield* stack.deploy(program({ tls: "enforced" }, "peal-server renamed"));
      assert.deepInclude(
        api.received
          .filter((request) => request.method === "PATCH" && request.path.startsWith("/domains/"))
          .at(-1)?.body as object,
        { click_tracking: false, tls: "enforced" },
      );
      assert.isFalse(resend.domains.get(first.domainId)?.click_tracking);
      assert.strictEqual(second.key.apiKeyId, first.key.apiKeyId);
      assert.strictEqual(resend.keys.get(first.key.apiKeyId)?.name, "peal-server renamed");
      yield* stack.destroy();
    }).pipe(Effect.scoped),
  );

  it.live("replaces the key when its domain or permission changes", () =>
    Effect.gen(function* () {
      const { resend, stack } = yield* setup;
      const first = yield* stack.deploy(program());
      const second = yield* stack.deploy(program({ name: "mail.peal.example" }));
      assert.notStrictEqual(second.domainId, first.domainId);
      assert.notStrictEqual(second.key.apiKeyId, first.key.apiKeyId);
      assert.deepStrictEqual(
        [...resend.domains.values()].map((domain) => domain.name),
        ["mail.peal.example"],
      );
      assert.deepStrictEqual([...resend.keys.keys()], [second.key.apiKeyId]);
      yield* stack.destroy();
    }).pipe(Effect.scoped),
  );

  it.live("refuses a domain found without state unless adopted, then adopts it", () =>
    Effect.gen(function* () {
      const { resend, stack } = yield* setup;
      const first = yield* stack.deploy(program());
      stack.forget();

      const refused = yield* stack.deploy(program()).pipe(Effect.flip);
      assert.include(String((refused as { _tag?: string })._tag ?? refused), "OwnedBySomeoneElse");

      const adopted = yield* stack.deploy(program(), { adopt: true });
      assert.strictEqual(adopted.domainId, first.domainId);
      assert.strictEqual(resend.domains.size, 1);
      // A key's token is never answered twice: a new key, the lost one left for a person to remove.
      assert.strictEqual(resend.keys.size, 2);
      yield* stack.destroy();
      assert.strictEqual(resend.domains.size, 0);
      assert.deepStrictEqual([...resend.keys.keys()], [first.key.apiKeyId]);
    }).pipe(Effect.scoped),
  );

  it.live("deletes everything on destroy, even what someone deleted first", () =>
    Effect.gen(function* () {
      const { resend, stack } = yield* setup;
      const out = yield* stack.deploy(program());
      resend.keys.delete(out.key.apiKeyId);
      yield* stack.destroy();
      assert.strictEqual(resend.domains.size, 0);
      assert.strictEqual(resend.keys.size, 0);
      assert.deepStrictEqual(stack.resources(), []);
    }).pipe(Effect.scoped),
  );
});
