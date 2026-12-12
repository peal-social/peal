import { createServer } from "node:http";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Headers from "effect/http/Headers";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpMethod from "effect/http/HttpMethod";
import * as HttpRouter from "effect/http/HttpRouter";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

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

const securityHeaders = {
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
} as const;

const forwardHeaders = [
  "accept",
  "accept-language",
  "authorization",
  "cf-connecting-ip",
  "content-type",
  "cookie",
  "origin",
  "referer",
  "traceparent",
  "x-forwarded-for",
  "x-real-ip",
  "x-requested-with",
] as const;

const proxyApi = (apiBase: string) =>
  Effect.gen(function* () {
    const incoming = yield* HttpServerRequest;
    const client = yield* HttpClient.HttpClient;
    const targetUrl = `${apiBase.replace(/\/+$/u, "")}${incoming.url}`;

    const method = HttpMethod.isHttpMethod(incoming.method) ? incoming.method : "GET";
    let outgoing = HttpClientRequest.make(method)(targetUrl);
    for (const name of forwardHeaders) {
      const value = incoming.headers[name];
      if (value !== undefined && value !== "") {
        outgoing = HttpClientRequest.setHeader(outgoing, name, value);
      }
    }

    if (incoming.method !== "GET" && incoming.method !== "HEAD") {
      const body = yield* incoming.arrayBuffer.pipe(Effect.orElseSucceed(() => new ArrayBuffer(0)));
      if (body.byteLength > 0) {
        outgoing = HttpClientRequest.bodyUint8Array(
          outgoing,
          new Uint8Array(body),
          incoming.headers["content-type"],
        );
      }
    }

    const upstream = yield* client.execute(outgoing);
    const bytes = yield* upstream.arrayBuffer;
    const responseHeaders = Headers.fromInput(upstream.headers);

    return HttpServerResponse.uint8Array(new Uint8Array(bytes), {
      status: upstream.status,
      headers: responseHeaders,
    });
  }).pipe(
    Effect.orElseSucceed(() =>
      HttpServerResponse.text("Upstream API unavailable", { status: 502 }),
    ),
  );

const serveStaticOrSpa = (clientDir: string) =>
  Effect.gen(function* () {
    const req = yield* HttpServerRequest;
    const fs = yield* FileSystem.FileSystem;
    const p = yield* Path.Path;

    const rawPath = req.url.split("?")[0] ?? "/";
    const decoded = rawPath === "/" ? "/index.html" : rawPath;
    const normalized = p.normalize(decoded).replace(/^(\.\.(\/|\\|$))+/u, "");
    const candidate = p.join(clientDir, normalized);

    const safeInRoot = candidate === clientDir || candidate.startsWith(`${clientDir}${p.sep}`);

    const resolvedFile = safeInRoot
      ? yield* fs.stat(candidate).pipe(
          Effect.map((info) => (info.type === "File" ? candidate : null)),
          Effect.orElseSucceed(() => null),
        )
      : null;

    const targetFile = resolvedFile ?? p.join(clientDir, "index.html");
    const ext = p.extname(targetFile).toLowerCase();
    const contentType = contentTypes[ext] ?? "application/octet-stream";
    const isHashedAsset = resolvedFile !== null && normalized.startsWith("/assets/");

    const body = yield* fs.readFile(targetFile).pipe(Effect.orElseSucceed(() => new Uint8Array(0)));

    if (body.byteLength === 0) {
      return HttpServerResponse.text("Not found", { status: 404 });
    }

    return HttpServerResponse.uint8Array(body, {
      status: 200,
      contentType,
      headers: {
        ...securityHeaders,
        "cache-control": isHashedAsset ? "public, max-age=31536000, immutable" : "no-cache",
      },
    });
  });

const ServerLive = Layer.unwrap(
  Effect.gen(function* () {
    const port = yield* Config.Number("PORT").pipe(Config.withDefault(3001));
    const host = yield* Config.String("HOSTNAME").pipe(Config.withDefault("0.0.0.0"));
    const apiBase = yield* Config.String("PEAL_API_URL").pipe(
      Config.withDefault("http://127.0.0.1:8787"),
    );
    const p = yield* Path.Path;
    const clientDir = p.resolve(import.meta.dirname, "../dist/client");

    const routes = Layer.mergeAll(
      HttpRouter.add(
        "GET",
        "/healthz",
        HttpServerResponse.jsonUnsafe({ ok: true }, { status: 200 }),
      ),
      HttpRouter.add("*", "/api/*", proxyApi(apiBase)),
      HttpRouter.add("*", "/api", proxyApi(apiBase)),
      HttpRouter.add("GET", "/*", serveStaticOrSpa(clientDir)),
    );

    return HttpRouter.serve(routes, { disableListenLog: false }).pipe(
      Layer.provide(NodeHttpServer.layer(createServer, { port, host })),
    );
  }),
).pipe(Layer.provide(FetchHttpClient.layer), Layer.provide(NodeServices.layer));

NodeRuntime.runMain(Layer.launch(ServerLive));
