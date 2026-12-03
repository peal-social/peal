import { assert, describe, it } from "@effect/vitest";
import { surfaceHeader } from "peal-domain-shared/Audit.middleware";
import { stampRpc } from "../src/Http.ts";

// A Domain-protocol message as a client writes it: its own headers come
// after the HTTP request's, so the route keeps out of them what only the
// HTTP request may say. Synthetic values only.

const message = (headers: ReadonlyArray<readonly [string, string]>) =>
  JSON.stringify({ _tag: "Request", id: "1", tag: "ChooseDefault", payload: {}, headers });

const headersOf = (line: string) =>
  (JSON.parse(line) as { headers: ReadonlyArray<readonly [string, string]> }).headers;

describe("a Domain-protocol message's own headers", () => {
  it("never carry the client's address or the surface: those are the HTTP request's and the route's", () => {
    const line = message([
      ["authorization", "Bearer synthetic"],
      ["X-Forwarded-For", "198.51.100.1"],
      ["cf-connecting-ip", "198.51.100.2"],
      ["x-real-ip", "198.51.100.3"],
      ["forwarded", "for=198.51.100.4"],
      [surfaceHeader, "internal"],
      ["x-request-id", "req-synthetic"],
    ]);
    assert.deepStrictEqual(headersOf(stampRpc(line, ["x-client-address"])), [
      ["authorization", "Bearer synthetic"],
      ["x-request-id", "req-synthetic"],
      [surfaceHeader, "rpc"],
    ]);
    assert.deepStrictEqual(
      headersOf(stampRpc(message([["X-Client-Address", "198.51.100.5"]]), ["x-client-address"])),
      [[surfaceHeader, "rpc"]],
    );
  });
});
