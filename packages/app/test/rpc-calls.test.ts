import { readFileSync } from "node:fs";
import { operationsOf } from "@alchemy.run/domain/ReadRpcs";
import { assert, describe, it } from "@effect/vitest";
import { PealApi, pealCliExpose, pealRpcExpose } from "@peal/domain";

describe("calls to /rpc", () => {
  it("are all on the server's list, for the web app and the CLI", () => {
    const served: ReadonlySet<string> = new Set(pealRpcExpose);
    const client = readFileSync(new URL("../src/api/DomainRpcClient.ts", import.meta.url), "utf8");
    const webCalls = operationsOf(PealApi.serves)
      .map((operation) => operation.rpc._tag)
      .filter((call) =>
        new RegExp(`\\.\\s*${call.replace(".", "\\s*\\.\\s*")}\\s*\\(`, "u").test(client),
      );

    assert.isAbove(webCalls.length, 30);
    assert.include(webCalls, "RemoveMember");
    assert.deepEqual(
      [...webCalls, ...pealCliExpose].filter((call) => !served.has(call)),
      [],
    );
  });
});
