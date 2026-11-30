// `@alchemy.run/ai` installs from the tarball built in vendor/alchemy-ai and
// runs a process in memory, as Alchemy's "In memory" page shows: the
// process played by `AI.scripted` in place of a model, its sessions hosted
// by `AI.layerInMemory`. The process is declared by its name alone, which is
// what `AI.scripted` plays; its prose would be a Layer of its own.
import * as AI from "@alchemy.run/ai";
import { assert, describe, it } from "@effect/vitest";
import { RuntimeContext } from "alchemy/RuntimeContext";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

class Echo extends AI.Process<Echo>()("Echo", {}) {}

const EchoPlayed = AI.scripted(
  Echo,
  Effect.succeed(({ key, text }: AI.Turn) => Effect.succeed(`${key}: ${text}`)),
);

const EchoInMemory = Layer.merge(AI.layerInMemory(EchoPlayed), RuntimeContext.phantom);

describe("a process in memory", () => {
  it.effect("answers a prompt and keeps the conversation", () =>
    Effect.gen(function* () {
      const echo = yield* Echo;
      const session = echo.get("first");

      const reply = yield* session.prompt("Hello");
      assert.strictEqual(reply.text, "first: Hello");

      const page = yield* session.history({ take: 10, order: "asc" });
      assert.deepStrictEqual(
        page.items.map((entry) => entry.item.type),
        ["user", "assistant"],
      );

      const { status } = yield* session.status;
      assert.strictEqual(status, "idle");
    }).pipe(Effect.provide(EchoInMemory)),
  );

  it.effect("answers a message sent twice with one request id once", () =>
    Effect.gen(function* () {
      const echo = yield* Echo;
      const session = echo.get("second");

      yield* session.send("Once", { requestId: "message-1" });
      yield* session.send("Once", { requestId: "message-1" });

      const page = yield* session.history({ take: 10, order: "asc" });
      assert.strictEqual(page.items.length, 2);
    }).pipe(Effect.provide(EchoInMemory)),
  );
});
