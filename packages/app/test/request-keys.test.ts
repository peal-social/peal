import { assert, describe, it } from "@effect/vitest";
import { sendKeyed } from "../src/api/RequestKeys.ts";

const createKey = { body: { name: "CI" }, method: "POST", path: "/api/keys" };

/** Sends `createKey` and keeps the key it went out with, answered when the test says so. */
const send = (keys: string[], request: typeof createKey = createKey) => {
  const { promise, resolve } = Promise.withResolvers<{ ok: boolean; status?: number }>();
  const answered = sendKeyed(request, (key) => {
    keys.push(key);

    return promise;
  });

  return {
    answer: async (result: { ok: boolean; status?: number }) => {
      resolve(result);
      await answered;
    },
  };
};

describe("the key of a request the person repeats", () => {
  it("is shared by two clicks, and new once both are answered", async () => {
    const keys: string[] = [];
    const first = send(keys);
    const second = send(keys);
    await first.answer({ ok: true });
    const third = send(keys);
    await second.answer({ ok: true });
    await third.answer({ ok: true });
    await send(keys).answer({ ok: true });

    assert.strictEqual(new Set(keys.slice(0, 3)).size, 1);
    assert.notStrictEqual(keys[3], keys[0]);
  });

  it("stays when nobody knows whether the server did it", async () => {
    const keys: string[] = [];
    await send(keys).answer({ ok: false, status: 0 });
    await send(keys).answer({ ok: false, status: 503 });
    await send(keys).answer({ ok: false, status: 409 });
    await send(keys).answer({ ok: false, status: 400 });
    await send(keys).answer({ ok: true });

    assert.strictEqual(new Set(keys.slice(0, 4)).size, 1);
    assert.notStrictEqual(keys[4], keys[0]);
  });

  it("differs for another request", async () => {
    const keys: string[] = [];
    const first = send(keys);
    const other = send(keys, { ...createKey, body: { name: "Deploy" } });
    await first.answer({ ok: true });
    await other.answer({ ok: true });

    assert.notStrictEqual(keys[1], keys[0]);
  });
});
