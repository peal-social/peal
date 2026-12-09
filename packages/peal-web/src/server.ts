import { createReadStream, existsSync, statSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { DateTime, Effect, Option, Schema } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { isRefusedPath } from "#api/path-spelling.ts";
import { serverUrl } from "#api/server-url.ts";
import {
  createWebSpanContext,
  recordWebRequest,
  startWebTelemetry,
  stopWebTelemetry,
} from "#instrumentation.ts";
import {
  forwardedHeader,
  handleEmojiData,
  handlePulse,
  handleStudioAssets,
  proxyToApi,
  servedByApi,
  serverPathOf,
} from "#server/handlers.ts";
import { applySecurityHeaders } from "#server/headers.ts";

const contentTypes: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const clientDir = path.resolve(import.meta.dirname, "../dist/client");

const serverEntryPath = path.resolve(import.meta.dirname, "../dist/server/index.js");

const isProduction = process.env["NODE_ENV"] === "production";

interface SsrModule {
  readonly dispose: () => Promise<void>;
  readonly handler: (request: Request) => Promise<Response>;
}

const AdminSessionSchema = Schema.Struct({
  user: Schema.Struct({
    role: Schema.String.pipe(Schema.NullOr, Schema.optionalKey),
  }).pipe(Schema.NullOr, Schema.optionalKey),
});

const decodeAdminSession = Schema.decodeUnknownOption(AdminSessionSchema);

const adminForwardHeaders = ["cookie", "cf-connecting-ip", "x-forwarded-for", "x-real-ip"] as const;

const checkAdminSession = (base: string, incoming: Headers, traceparent: string) =>
  Effect.gen(function* checkAdmin() {
    const client = yield* HttpClient.HttpClient;
    let request = HttpClientRequest.get(`${base}/api/auth/get-session`).pipe(
      HttpClientRequest.setHeader("traceparent", traceparent),
    );

    for (const name of adminForwardHeaders) {
      const value = incoming.get(name);

      if (value !== null && value !== "") {
        request = request.pipe(HttpClientRequest.setHeader(name, value));
      }
    }

    const res = yield* client.execute(request);

    if (res.status < 200 || res.status >= 300) {
      return false;
    }

    const raw: unknown = yield* res.json.pipe(Effect.orElseSucceed(() => null));

    return Option.match(decodeAdminSession(raw), {
      onNone: () => false,
      onSome: (data) => data.user?.role?.split(",").some((r) => r.trim() === "admin") ?? false,
    });
  }).pipe(
    Effect.provide(FetchHttpClient.layer),
    Effect.orElseSucceed(() => false),
  );

const ssrModule = (await import(serverEntryPath)) as SsrModule;

const toWebRequest = (req: http.IncomingMessage, origin: string): Request => {
  const url = new URL(req.url ?? "/", origin);
  const headers = new Headers();

  for (const [key, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else if (value !== undefined) {
      headers.set(key, value);
    }
  }

  const hasBody = req.method !== "GET" && req.method !== "HEAD";

  return new Request(url, {
    body: hasBody ? (req as unknown as ReadableStream) : null,
    duplex: hasBody ? "half" : undefined,
    headers,
    method: req.method ?? "GET",
  } as RequestInit);
};

const sendWebResponse = async (res: http.ServerResponse, response: Response): Promise<void> => {
  const setCookies = response.headers.getSetCookie();
  const headers: Record<string, string | string[]> = {};

  for (const [key, value] of response.headers.entries()) {
    if (key.toLowerCase() === "set-cookie") {
      continue;
    }

    headers[key] = value;
  }

  if (setCookies.length > 0) {
    headers["set-cookie"] = setCookies;
  }

  res.writeHead(response.status, response.statusText, headers);

  if (response.body === null) {
    res.end();

    return;
  }

  const reader = response.body.getReader();

  try {
    for (;;) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      res.write(value);
    }
  } finally {
    reader.releaseLock();
    res.end();
  }
};

const tryStaticFile = (pathname: string, res: http.ServerResponse): boolean => {
  if (pathname === "/" || pathname.includes("..") || pathname.endsWith(".map")) {
    return false;
  }

  const relative = pathname.replace(/^\/+/u, "");
  const filePath = path.resolve(clientDir, relative);

  if (!filePath.startsWith(clientDir)) {
    return false;
  }

  if (!existsSync(filePath)) {
    return false;
  }

  const stat = statSync(filePath);

  if (!stat.isFile()) {
    return false;
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = contentTypes[ext] ?? "application/octet-stream";

  const cacheControl = pathname.startsWith("/assets/")
    ? "public, max-age=31536000, immutable"
    : "public, max-age=3600";

  res.writeHead(200, {
    "Cache-Control": cacheControl,
    "Content-Length": String(stat.size),
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
  });
  createReadStream(filePath).pipe(res);

  return true;
};

const handleRequest = async (
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> => {
  const host = req.headers.host ?? "127.0.0.1:3001";
  const origin = `http://${host}`;
  const rawUrl = req.url ?? "/";
  const url = new URL(rawUrl, origin);
  const { pathname } = url;

  if (pathname === "/healthz" && (req.method === "GET" || req.method === "HEAD")) {
    res.writeHead(204, { "Cache-Control": "no-store" });
    res.end();

    return;
  }

  if (req.method === "GET" || req.method === "HEAD") {
    const emoji = handleEmojiData(pathname);

    if (emoji !== null) {
      await sendWebResponse(res, applySecurityHeaders(emoji, pathname, isProduction));

      return;
    }

    const studio = await handleStudioAssets(pathname);

    if (studio !== null) {
      await sendWebResponse(res, applySecurityHeaders(studio, pathname, isProduction));

      return;
    }

    if (tryStaticFile(pathname, res)) {
      return;
    }
  }

  const startMs = DateTime.now.pipe(Effect.map(DateTime.toEpochMillis), Effect.runSync);
  const webRequest = toWebRequest(req, origin);
  const span = createWebSpanContext(webRequest.headers.get("traceparent"));

  // Propagate child traceparent so peal-api and peal-runner spans nest under peal-web.
  webRequest.headers.set("traceparent", span.traceparent);

  const respond = async (response: Response, attachTrace: boolean): Promise<void> => {
    const secured = applySecurityHeaders(response, pathname, isProduction);
    const finalResponse = attachTrace
      ? (() => {
          const headers = new Headers(secured.headers);

          headers.set("x-peal-trace-id", span.traceId);

          return new Response(secured.body, {
            headers,
            status: secured.status,
            statusText: secured.statusText,
          });
        })()
      : secured;

    await sendWebResponse(res, finalResponse);
    recordWebRequest({
      endMs: DateTime.now.pipe(Effect.map(DateTime.toEpochMillis), Effect.runSync),
      method: req.method ?? "GET",
      pathname,
      span,
      startMs,
      status: finalResponse.status,
    });
  };

  try {
    const pulse = await handlePulse(webRequest, pathname);

    if (pulse !== null) {
      await respond(pulse, false);

      return;
    }

    if (servedByApi(pathname)) {
      const proxied = await proxyToApi(webRequest);

      await respond(proxied, true);

      return;
    }

    if (pathname.length > 1 && pathname.endsWith("/")) {
      const location = `${pathname.replace(/\/+$/u, "") || "/"}${url.search}`;

      await respond(new Response(null, { headers: { Location: location }, status: 308 }), false);

      return;
    }

    if (isRefusedPath(pathname)) {
      await respond(new Response(null, { status: 400 }), false);

      return;
    }

    if (/^(?:\/fr)?\/admin(?:\/|$)/u.test(pathname)) {
      const base = Effect.runSync(serverUrl).replace(/\/+$/u, "");
      const isAdmin = await Effect.runPromise(
        checkAdminSession(base, webRequest.headers, span.traceparent),
      );

      if (!isAdmin) {
        const rendered404 = await ssrModule.handler(webRequest);

        await respond(
          new Response(rendered404.body, { headers: rendered404.headers, status: 404 }),
          false,
        );

        return;
      }
    }

    const rendered = await ssrModule.handler(webRequest);

    await respond(rendered, true);
  } catch (error: unknown) {
    recordWebRequest({
      endMs: DateTime.now.pipe(Effect.map(DateTime.toEpochMillis), Effect.runSync),
      error,
      method: req.method ?? "GET",
      pathname,
      span,
      startMs,
      status: 500,
    });

    throw error;
  }
};

// WebSocket upgrade proxy for /api/rpc/* -> PEAL_API_URL/rpc/*.
const handleUpgrade = (req: http.IncomingMessage, socket: net.Socket, head: Buffer): void => {
  const host = req.headers.host ?? "127.0.0.1:3001";
  const url = new URL(req.url ?? "/", `http://${host}`);

  if (!servedByApi(url.pathname)) {
    socket.destroy();

    return;
  }

  const base = Effect.runSync(serverUrl).replace(/\/+$/u, "");
  const target = new URL(`${base}${serverPathOf(url.pathname)}${url.search}`);
  const port = Number(target.port || (target.protocol === "https:" ? 443 : 80));

  const upstream = net.connect(port, target.hostname, () => {
    const headerLines: string[] = [`GET ${target.pathname}${target.search} HTTP/1.1`];

    for (const [key, value] of Object.entries(req.headers)) {
      if (key.toLowerCase() === "host" || value === undefined) {
        continue;
      }

      if (Array.isArray(value)) {
        for (const item of value) {
          headerLines.push(`${key}: ${item}`);
        }
      } else {
        headerLines.push(`${key}: ${value}`);
      }
    }

    headerLines.push(`Host: ${target.host}`, `${forwardedHeader}: 1`, "", "");

    upstream.write(headerLines.join("\r\n"));

    if (head.length > 0) {
      upstream.write(head);
    }

    socket.pipe(upstream);
    upstream.pipe(socket);
  });

  upstream.on("error", () => {
    socket.destroy();
  });
  socket.on("error", () => {
    upstream.destroy();
  });
};

const port = Number(process.env["PORT"] ?? "3001");
const hostname = process.env["HOSTNAME"] ?? "0.0.0.0";
const keepAliveTimeout = Number(process.env["KEEP_ALIVE_TIMEOUT"] ?? "125000");

const server = http.createServer((req, res) => {
  void handleRequest(req, res).catch(() => {
    if (!res.headersSent) {
      res.writeHead(500);
    }

    res.end();
  });
});

server.keepAliveTimeout = keepAliveTimeout;

server.on("upgrade", (req, socket, head) => {
  handleUpgrade(req, socket as net.Socket, head);
});

startWebTelemetry();
server.listen(port, hostname);

const shutdown = (): void => {
  server.close(() => {
    void Promise.allSettled([ssrModule.dispose(), stopWebTelemetry()]).finally(() => {
      process.exit(0);
    });
  });
};

process.once("SIGINT", shutdown);

process.once("SIGTERM", shutdown);
