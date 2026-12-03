import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import * as Effect from "effect/Effect";

/** A request the fake received: its method, path with query, headers and JSON body. */
export interface Received {
  readonly method: string;
  readonly path: string;
  readonly headers: IncomingMessage["headers"];
  readonly body: unknown;
}

/** What a route answers: a status and a JSON body. */
export interface Answer {
  readonly status: number;
  readonly body?: unknown;
}

export type Handler = (request: Received) => Answer;

const readBody = (request: IncomingMessage) =>
  new Promise<unknown>((resolve) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      try {
        resolve(text === "" ? undefined : JSON.parse(text));
      } catch {
        resolve(text);
      }
    });
  });

/**
 * A local HTTP server that speaks an API's shapes through `handle`, on a
 * free port of 127.0.0.1, for as long as the scope lasts. Every request is
 * kept in `received`, in order.
 */
export const fakeApi = (handle: Handler) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const received: Received[] = [];
      const server = createServer(async (request, response) => {
        const entry: Received = {
          method: request.method ?? "GET",
          path: request.url ?? "/",
          headers: request.headers,
          body: await readBody(request),
        };
        received.push(entry);
        const answer = handle(entry);
        response.writeHead(answer.status, { "content-type": "application/json" });
        response.end(answer.body === undefined ? "" : JSON.stringify(answer.body));
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const { port } = server.address() as AddressInfo;
      return { server, received, url: `http://127.0.0.1:${port}` };
    }),
    ({ server }) =>
      Effect.promise(() => new Promise<void>((resolve) => server.close(() => resolve()))),
  );
