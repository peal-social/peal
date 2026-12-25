import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer as createTcpServer } from "node:net";
import type { Server } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { createServer as createTlsServer } from "node:tls";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Predicate from "effect/Predicate";
import {
  probeTcpAddress,
  PublicHttp,
  PublicHttpLive,
  validateOutboundUrl,
} from "../src/outbound/PublicHttp.ts";

// Two public addresses that stand for the ones a DNS server gives. The test transport turns the
// address it is asked to connect to into this machine, and leaves TLS to the runtime.
const PUBLIC_ADDRESS = "93.184.216.34";
const OTHER_ADDRESS = "93.184.216.35";
const PUBLIC_IPV6 = "2606:2800:220:1:248:1893:25c8:1946";

interface TlsEndpoint {
  readonly port: number;
  /** The TLS server name and `Host` header of each request. */
  readonly seen: string[];
  readonly server: Server;
}

let certificates: string;
let authority: string;
let hooks: TlsEndpoint;
let otherName: TlsEndpoint;

const openssl = async (command: string): Promise<void> => {
  const child = Bun.spawn(["openssl", ...command.split(" ")], {
    cwd: certificates,
    stderr: "ignore",
    stdout: "ignore",
  });

  expect(await child.exited).toBe(0);
};

const issue = async (name: string, host: string): Promise<void> => {
  await writeFile(path.join(certificates, `${name}.ext`), `subjectAltName=DNS:${host}`);
  await openssl(
    `req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj /CN=${host} -keyout ${name}.key -out ${name}.csr`,
  );
  await openssl(
    `x509 -req -in ${name}.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile ${name}.ext -out ${name}.pem`,
  );
};

const listen = (server: Server): Promise<number> => {
  const { promise, reject, resolve } = Promise.withResolvers<number>();
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (address !== null && !Predicate.isString(address)) {
      resolve(address.port);
    } else {
      reject(new Error("The test server has no port"));
    }
  });

  return promise;
};

const startTls = async (name: string): Promise<TlsEndpoint> => {
  const seen: string[] = [];
  const server = createTlsServer(
    {
      cert: await readFile(path.join(certificates, `${name}.pem`)),
      key: await readFile(path.join(certificates, `${name}.key`)),
    },
    (socket) => {
      socket.on("error", () => undefined);
      socket.on("data", (chunk) => {
        const lines = chunk.toString().split("\r\n");
        const host = lines.find((line) => /^host:/iu.test(line))?.slice("host:".length);
        seen.push(`${String(socket.servername)} ${String(host).trim()}`);

        const redirect = lines[0]?.includes("/move")
          ? "302 Found\r\nLocation: https://second.example.com/next"
          : "200 OK";
        socket.end(`HTTP/1.1 ${redirect}\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok`);
      });
    },
  );
  server.on("tlsClientError", () => undefined);

  return { port: await listen(server), seen, server };
};

beforeAll(async () => {
  certificates = await mkdtemp(path.join(tmpdir(), "peal-pinned-"));
  await openssl(
    "req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2 -subj /CN=Synthetic -keyout ca.key -out ca.pem",
  );
  await issue("hooks", "hooks.example.com");
  await issue("other", "other.example.com");
  authority = await readFile(path.join(certificates, "ca.pem"), "utf8");
  hooks = await startTls("hooks");
  otherName = await startTls("other");
}, 60_000);

afterAll(async () => {
  hooks.server.close();
  otherName.server.close();
  await rm(certificates, { force: true, recursive: true });
});

/** Runs a request over the live client, and records each host it probes and connects to. */
const send = async (input: {
  readonly addresses: readonly string[];
  readonly follow?: boolean;
  /** The local port that stands for each address, or none when nothing listens there. */
  readonly ports: Readonly<Record<string, number>>;
  readonly request?: HttpClientRequest.HttpClientRequest;
  /** The addresses that never answer, neither accepting nor refusing. */
  readonly silent?: readonly string[];
  readonly timeoutMs?: number;
}) => {
  const connectedTo: string[] = [];
  const probed: string[] = [];
  const transport: typeof globalThis.fetch = Object.assign(
    (target: string | URL | Request, init?: BunFetchRequestInit): Promise<Response> => {
      const url = new URL(target instanceof Request ? target.url : target);
      const host = url.hostname;
      connectedTo.push(host);
      if (input.silent?.includes(host) === true) {
        const { promise, reject } = Promise.withResolvers<Response>();
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("The request was aborted"));
        });

        return promise;
      }

      url.hostname = "127.0.0.1";
      // Port 1 is never open, so an address without a port refuses the connection.
      url.port = String(input.ports[host] ?? 1);

      return globalThis.fetch(url, { ...init, tls: { ...init?.tls, ca: authority } });
    },
    { preconnect: globalThis.fetch.preconnect },
  );

  const exit = await Effect.runPromiseExit(
    Effect.gen(function* () {
      const { client } = yield* PublicHttp;
      const followed = input.follow === true ? HttpClient.followRedirects(client) : client;
      const response = yield* followed.execute(
        input.request ?? HttpClientRequest.get("https://hooks.example.com/hook"),
      );

      return { body: yield* response.text, status: response.status };
    }).pipe(
      Effect.provide(
        PublicHttpLive({
          dnsResolver: () =>
            Promise.resolve(
              input.addresses.map((address) => ({
                address,
                family: address.includes(":") ? 6 : 4,
              })),
            ),
          probeAddress: (address, port) => {
            probed.push(`${address} ${String(port)}`);

            return input.silent?.includes(address) === true
              ? Effect.never
              : probeTcpAddress(
                  "127.0.0.1",
                  input.ports[address.includes(":") ? `[${address}]` : address] ?? 1,
                );
          },
          probeStaggerMs: 25,
          ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
        }),
      ),
      Effect.provideService(FetchHttpClient.Fetch, transport),
    ),
  );

  return { connectedTo, exit, probed };
};

describe("outbound URL checks", () => {
  it("reads a host name with many dots in linear time", async () => {
    const start = performance.now();
    const exit = await Effect.runPromiseExit(
      validateOutboundUrl(`https://${".".repeat(1_000_000)}x.example.com/hook`),
    );

    expect(performance.now() - start).toBeLessThan(1000);
    expect(Exit.isSuccess(exit)).toBe(true);
  });
});

describe("outbound requests connect to the address that was checked", () => {
  it("keeps the host name for TLS and the Host header", async () => {
    hooks.seen.length = 0;
    const { connectedTo, exit } = await send({
      addresses: [PUBLIC_ADDRESS],
      ports: { [PUBLIC_ADDRESS]: hooks.port },
    });

    expect(connectedTo).toEqual([PUBLIC_ADDRESS]);
    expect(Exit.isSuccess(exit) ? exit.value : exit).toEqual({ body: "ok", status: 200 });
    expect(hooks.seen).toEqual(["hooks.example.com hooks.example.com"]);
  });

  it("refuses a certificate for another name", async () => {
    otherName.seen.length = 0;
    const { connectedTo, exit } = await send({
      addresses: [PUBLIC_ADDRESS],
      ports: { [PUBLIC_ADDRESS]: otherName.port },
    });

    expect(connectedTo).toEqual([PUBLIC_ADDRESS]);
    expect(Exit.isFailure(exit)).toBe(true);
    expect(otherName.seen).toEqual([]);
  });

  it("does not probe a host with a single address", async () => {
    const { probed } = await send({
      addresses: [PUBLIC_ADDRESS],
      ports: { [PUBLIC_ADDRESS]: hooks.port },
    });

    expect(probed).toEqual([]);
  });

  it("connects to the address that accepts when the others refuse, IPv4 first", async () => {
    const { connectedTo, exit, probed } = await send({
      addresses: [PUBLIC_IPV6, PUBLIC_ADDRESS, OTHER_ADDRESS],
      ports: { [OTHER_ADDRESS]: hooks.port },
    });

    expect(probed).toEqual([`${PUBLIC_ADDRESS} 443`, `${PUBLIC_IPV6} 443`, `${OTHER_ADDRESS} 443`]);
    expect(connectedTo).toEqual([OTHER_ADDRESS]);
    expect(Exit.isSuccess(exit)).toBe(true);
  });

  it("gets past an address that never answers", async () => {
    hooks.seen.length = 0;
    const { connectedTo, exit } = await send({
      addresses: [PUBLIC_ADDRESS, OTHER_ADDRESS],
      ports: { [OTHER_ADDRESS]: hooks.port },
      silent: [PUBLIC_ADDRESS],
      timeoutMs: 350,
    });

    expect(connectedTo).toEqual([OTHER_ADDRESS]);
    expect(Exit.isSuccess(exit) ? exit.value : exit).toEqual({ body: "ok", status: 200 });
    expect(hooks.seen).toEqual(["hooks.example.com hooks.example.com"]);
  });

  it("fails without waiting for the deadline when every address refuses", async () => {
    const start = performance.now();
    const { connectedTo, exit } = await send({
      addresses: [PUBLIC_ADDRESS, OTHER_ADDRESS],
      ports: {},
    });

    expect(performance.now() - start).toBeLessThan(5000);
    expect(connectedTo).toEqual([]);
    expect(String(exit)).toContain("Could not connect to any address");
  });

  it("probes a bounded number of addresses", async () => {
    const addresses = Array.from({ length: 200 }, (_, index) => `93.184.216.${String(index)}`);
    const { exit, probed } = await send({
      addresses,
      ports: {},
      silent: addresses,
      timeoutMs: 500,
    });

    expect(probed).toHaveLength(8);
    expect(Exit.isFailure(exit)).toBe(true);
  });

  it("never sends a request twice once a server took the connection", async () => {
    let requests = 0;
    // The probe connects too, but sends nothing, so only connections that carry data count.
    const server = createTcpServer((socket) => {
      socket.on("error", () => undefined);
      socket.once("data", () => {
        requests += 1;
        socket.destroy();
      });
    });
    const port = await listen(server);
    const { connectedTo, exit } = await send({
      addresses: [PUBLIC_ADDRESS, OTHER_ADDRESS],
      ports: { [OTHER_ADDRESS]: hooks.port, [PUBLIC_ADDRESS]: port },
      request: HttpClientRequest.post("https://hooks.example.com/hook").pipe(
        HttpClientRequest.bodyText("{}", "application/json"),
      ),
    });
    server.close();

    expect(requests).toBe(1);
    expect(connectedTo).toEqual([PUBLIC_ADDRESS]);
    expect(Exit.isFailure(exit)).toBe(true);
  });

  it("checks and pins the host of a redirect too", async () => {
    const { connectedTo, exit } = await send({
      addresses: [PUBLIC_ADDRESS],
      follow: true,
      ports: { [PUBLIC_ADDRESS]: hooks.port },
      request: HttpClientRequest.get("https://hooks.example.com/move"),
    });

    // The certificate is for the first host only, so the second connection fails its check.
    expect(connectedTo).toEqual([PUBLIC_ADDRESS, PUBLIC_ADDRESS]);
    expect(Exit.isFailure(exit)).toBe(true);
  });

  it("does not connect at all when one address is private", async () => {
    const { connectedTo, exit } = await send({
      addresses: [PUBLIC_ADDRESS, "10.0.0.5"],
      ports: {},
    });

    expect(connectedTo).toEqual([]);
    expect(Exit.isFailure(exit)).toBe(true);
  });

  it("treats probeStaggerMs as a non-empty policy override in clientWithPolicy", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const publicHttp = yield* PublicHttp;

        return {
          emptyReusesDefault: publicHttp.clientWithPolicy({}) === publicHttp.client,
          maxBytesOverrides: publicHttp.clientWithPolicy({ maxBytes: 1024 }) !== publicHttp.client,
          staggerOverrides:
            publicHttp.clientWithPolicy({ probeStaggerMs: 25 }) !== publicHttp.client,
        };
      }).pipe(Effect.provide(PublicHttpLive({ resolveDns: false }))),
    );

    expect(result).toEqual({
      emptyReusesDefault: true,
      maxBytesOverrides: true,
      staggerOverrides: true,
    });
  });
});
