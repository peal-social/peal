import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as https from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TLSSocket } from "node:tls";
import { afterAll, assert, beforeAll, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { nodeTransport, Transport } from "../src/Outbound/Transport.ts";

// The transport connects to the address the guard checked and gives the
// URL's name as the TLS server name and the Host header, so the
// certificate is checked against the name, never the address. Over HTTPS,
// with a throwaway authority made for the run (synthetic, deleted after).
// The same check ran under Bun and under Node in the runners' image
// (`.local/migration/reports/stack-proof-3.md`).

const hasOpenssl = spawnSync("openssl", ["version"]).status === 0;

/** A throwaway authority and two certificates it signed: one for each name. */
const makeCertificates = (folder: string) => {
  const run = (args: ReadonlyArray<string>) =>
    execFileSync("openssl", args, { cwd: folder, stdio: "ignore" });
  run([
    "req",
    "-x509",
    "-newkey",
    "rsa:2048",
    "-nodes",
    "-keyout",
    "ca.key",
    "-out",
    "ca.pem",
    "-days",
    "1",
    "-subj",
    "/CN=Synthetic test authority",
  ]);
  for (const name of ["receiver", "other"]) {
    writeFileSync(join(folder, `${name}.ext`), `subjectAltName=DNS:${name}.peal.test\n`);
    run([
      "req",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      `${name}.key`,
      "-out",
      `${name}.csr`,
      "-subj",
      `/CN=${name}.peal.test`,
    ]);
    run([
      "x509",
      "-req",
      "-in",
      `${name}.csr`,
      "-CA",
      "ca.pem",
      "-CAkey",
      "ca.key",
      "-CAcreateserial",
      "-out",
      `${name}.pem`,
      "-days",
      "1",
      "-extfile",
      `${name}.ext`,
    ]);
  }
  return (file: string) => readFileSync(join(folder, file), "utf8");
};

describe.skipIf(!hasOpenssl)("the transport over TLS, by address", () => {
  const folder = mkdtempSync(join(tmpdir(), "peal-outbound-tls-"));
  const servers: Array<https.Server> = [];
  const seen: Array<{
    readonly servername: string | false | null;
    readonly host: string | undefined;
  }> = [];
  let file: (name: string) => string;
  const ports: Record<string, number> = {};

  beforeAll(async () => {
    file = makeCertificates(folder);
    for (const name of ["receiver", "other"]) {
      const server = https.createServer(
        { key: file(`${name}.key`), cert: file(`${name}.pem`) },
        (request, response) => {
          seen.push({
            servername: (request.socket as TLSSocket).servername,
            host: request.headers.host,
          });
          response.end("received");
        },
      );
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      ports[name] = (server.address() as AddressInfo).port;
      servers.push(server);
    }
  });

  afterAll(() => {
    for (const server of servers) server.close();
    rmSync(folder, { recursive: true, force: true });
  });

  const send = (port: number, trusted: boolean) =>
    Effect.flatMap(Transport, (transport) =>
      transport.exchange({
        destination: {
          url: new URL("https://receiver.peal.test/hooks"),
          address: "127.0.0.1",
          family: 4,
        },
        method: "POST",
        headers: {},
        body: new TextEncoder().encode("{}"),
        maxBytes: 64,
      }),
    ).pipe(
      Effect.provide(
        nodeTransport({ secure: true, port, ...(trusted ? { ca: file("ca.pem") } : {}) }),
      ),
      Effect.map((answer) => new TextDecoder().decode(answer.body)),
      Effect.catchTag("TransportFailed", () => Effect.succeed("TransportFailed")),
    );

  it.live("connects to the checked address, naming the URL's host to TLS and in Host", () =>
    Effect.gen(function* () {
      const body = yield* send(ports["receiver"]!, true);
      assert.strictEqual(body, "received");
      assert.deepStrictEqual(seen.at(-1), {
        servername: "receiver.peal.test",
        host: "receiver.peal.test",
      });
    }),
  );

  it.live("refuses a certificate from an authority it does not trust", () =>
    Effect.gen(function* () {
      const result = yield* send(ports["receiver"]!, false);
      assert.strictEqual(result, "TransportFailed");
    }),
  );

  it.live("refuses a trusted certificate for another name at that address, sending nothing", () =>
    Effect.gen(function* () {
      const before = seen.length;
      const result = yield* send(ports["other"]!, true);
      assert.strictEqual(result, "TransportFailed");
      assert.strictEqual(seen.length, before);
    }),
  );
});
