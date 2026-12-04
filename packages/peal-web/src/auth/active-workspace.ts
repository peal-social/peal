import { Effect, Option, Schema } from "effect";
import { HttpClient, HttpClientRequest } from "effect/http";

/** What setting the active workspace answers: null, or why it was refused. */
export interface SetActiveAnswer {
  readonly error: {
    readonly code?: string | undefined;
    readonly status: number;
  } | null;
}

const decodeRefusal = Schema.decodeUnknownOption(
  Schema.Struct({
    _tag: Schema.optionalKey(Schema.String),
    code: Schema.optionalKey(Schema.String),
  }),
);

/**
 * Makes a workspace the one the session keeps active (`POST
 * /api/oauth/workspace`): `/` opens it, and an OAuth authorization the
 * person allows next binds its tokens to it. The server takes only a
 * workspace the person is a member of. Through a plain Effect HTTP request,
 * never Better Auth's client, which during an authorization would resume it.
 */
export const setActiveWorkspaceEffect = (
  workspaceId: string,
): Effect.Effect<SetActiveAnswer, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const client = yield* HttpClient.HttpClient;
    const req = HttpClientRequest.post("/api/oauth/workspace").pipe(
      HttpClientRequest.bodyJsonUnsafe({ workspaceId }),
    );
    const response = yield* client.execute(req);

    if (response.status >= 200 && response.status < 300) {
      return { error: null };
    }

    const body = yield* response.json.pipe(Effect.orElseSucceed(() => null));
    const refusal = decodeRefusal(body);

    return {
      error: {
        code: refusal.pipe(
          Option.flatMap(({ _tag, code }) => Option.fromUndefinedOr(code ?? _tag)),
          Option.getOrUndefined,
        ),
        status: response.status,
      },
    };
  }).pipe(Effect.orElseSucceed((): SetActiveAnswer => ({ error: { code: "network", status: 0 } })));
