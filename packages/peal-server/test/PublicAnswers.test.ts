import { assert, describe, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerError from "effect/http/HttpServerError";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
import { generalErrorOf } from "peal-contract/ErrorCatalogue";
import { apiVersionHeader } from "peal-contract/Version";
import { AnswersLive } from "../src/Public/Answers.ts";

// A failure no handler turned into an answer (a defect) is answered in the
// API's envelope, with the request's id, and is still the failure it is, so
// the host logs, traces and counts it. An interrupted request is left as
// Effect answers it, so a client abort stays an abort.

const defect = new Error("Synthetic defect");
const requestId = "synthetic-request-9";

/** What the router answers `method` at `path`, a route there failing with `failure`. */
const answerOf = (
  method: "GET" | "POST",
  path: HttpRouter.PathInput,
  failure: Effect.Effect<never>,
) =>
  Effect.gen(function* () {
    const app = Layer.mergeAll(HttpRouter.add(method, path, failure), AnswersLive);
    const httpEffect = yield* HttpRouter.toHttpEffect(app);
    const exit = yield* httpEffect.pipe(
      Effect.provideService(
        HttpServerRequest.HttpServerRequest,
        HttpServerRequest.fromWeb(
          new Request(`http://api.test${path}`, { method, headers: { "x-request-id": requestId } }),
        ),
      ),
      Effect.exit,
    );
    assert.isTrue(Exit.isFailure(exit));
    if (Exit.isSuccess(exit)) return yield* Effect.die("answered without failing");
    const [response, remaining] = yield* HttpServerError.causeResponse(exit.cause);

    return { cause: exit.cause, response, remaining };
  }).pipe(Effect.scoped);

const decoder = new TextDecoder();

const bodyOf = (response: HttpServerResponse.HttpServerResponse): unknown =>
  response.body._tag === "Uint8Array" ? JSON.parse(decoder.decode(response.body.body)) : undefined;

const internalError = {
  _tag: "InternalError",
  code: "internal_error",
  message: generalErrorOf(500).message,
  requestId,
};

describe("the public API's answer to a failure", () => {
  it.effect("is the enveloped 500 for a defect under /api/v1, which is still reported", () =>
    Effect.gen(function* () {
      const { response, remaining } = yield* answerOf(
        "GET",
        "/api/v1/synthetic-defect",
        Effect.die(defect),
      );
      assert.strictEqual(response.status, 500);
      assert.strictEqual(response.headers["x-request-id"], requestId);
      assert.isDefined(response.headers[apiVersionHeader]);
      assert.deepStrictEqual(bodyOf(response), internalError);
      assert.isTrue(Cause.hasDies(remaining));
      assert.strictEqual(Cause.squash(remaining), defect);
    }),
  );

  it.effect("is the enveloped 500 for a defect under /api/webhooks, which is still reported", () =>
    Effect.gen(function* () {
      const { response, remaining } = yield* answerOf(
        "POST",
        "/api/webhooks/synthetic-defect",
        Effect.die(defect),
      );
      assert.strictEqual(response.status, 500);
      assert.strictEqual(response.headers["x-request-id"], requestId);
      assert.deepStrictEqual(bodyOf(response), internalError);
      assert.isTrue(Cause.hasDies(remaining));
      assert.strictEqual(Cause.squash(remaining), defect);
    }),
  );

  it.effect("ties a defect to the request's id, on its span and on a log line", () =>
    Effect.gen(function* () {
      const lines: Array<Effect.Success<typeof References.CurrentLogAnnotations>> = [];
      const collector = Logger.make(({ fiber }) => {
        lines.push(fiber.getRef(References.CurrentLogAnnotations));
      });
      const app = Layer.mergeAll(
        HttpRouter.add("GET", "/api/v1/synthetic-defect", Effect.die(defect)),
        AnswersLive,
      );
      const httpEffect = yield* HttpRouter.toHttpEffect(app);
      const span = yield* Effect.useSpan("synthetic request", (request) =>
        httpEffect.pipe(
          Effect.withParentSpan(request),
          Effect.provideService(
            HttpServerRequest.HttpServerRequest,
            HttpServerRequest.fromWeb(
              new Request("http://api.test/api/v1/synthetic-defect", {
                headers: { "x-request-id": requestId },
              }),
            ),
          ),
          Effect.provideService(Logger.CurrentLoggers, new Set([collector])),
          Effect.exit,
          Effect.as(request),
        ),
      );
      assert.strictEqual(span.attributes.get("peal.request_id"), requestId);
      assert.isTrue(lines.some((annotations) => annotations["peal.request_id"] === requestId));
    }).pipe(Effect.scoped),
  );

  it.effect("leaves an interrupted request as Effect answers it", () =>
    Effect.gen(function* () {
      const { cause, response } = yield* answerOf(
        "GET",
        "/api/v1/synthetic-interrupt",
        Effect.interrupt,
      );
      // Effect's own answer to a server abort: an empty 503, still an interruption.
      assert.strictEqual(response.status, 503);
      assert.strictEqual(response.body._tag, "Empty");
      assert.isUndefined(response.headers["x-request-id"]);
      assert.isTrue(Cause.hasInterruptsOnly(cause));
    }),
  );
});
