import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import * as Predicate from "effect/Predicate";

/** A request the fake took: its method, path, headers and form body. */
export interface Taken {
  readonly method: string;
  readonly path: string;
  readonly idempotencyKey: string | undefined;
  readonly form: URLSearchParams;
}

/**
 * A local stand-in for the payment provider's HTTP API, for what the
 * payment mock cannot be asked (an outage) or when it cannot run: it
 * answers a meter event as the provider does, or every request with
 * `failWith` when told to (an outage, or a refusal with `code`), and keeps every request it took. Nothing
 * leaves the machine.
 */
export const fakeProvider = async (
  mode: { readonly failWith?: number; readonly code?: string } = {},
) => {
  const taken: Array<Taken> = [];
  const server: Server = createServer((request, response) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
      const key = request.headers["idempotency-key"];
      taken.push({
        method: request.method ?? "",
        path: (request.url ?? "").split("?")[0] ?? "",
        idempotencyKey: Predicate.isString(key) ? key : undefined,
        form,
      });
      response.setHeader("content-type", "application/json");
      if (mode.failWith !== undefined) {
        response.statusCode = mode.failWith;
        response.end(
          JSON.stringify({
            error:
              mode.code === undefined
                ? { type: "api_error", message: "synthetic outage" }
                : { type: "invalid_request_error", code: mode.code, message: "synthetic refusal" },
          }),
        );
        return;
      }
      if (request.method === "POST" && request.url === "/v1/billing/meter_events") {
        response.end(
          JSON.stringify({
            object: "billing.meter_event",
            created: 1_795_000_000,
            event_name: form.get("event_name"),
            identifier: form.get("identifier"),
            livemode: false,
            payload: {
              stripe_customer_id: form.get("payload[stripe_customer_id]"),
              value: form.get("payload[value]"),
            },
            timestamp: Number(form.get("timestamp")),
          }),
        );
        return;
      }
      response.statusCode = 404;
      response.end(
        JSON.stringify({
          error: { type: "invalid_request_error", code: "resource_missing", message: "synthetic" },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    taken,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};
