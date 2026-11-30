import { Option, Schema } from "effect";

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
  })
);

/**
 * Makes a workspace the one the session keeps active (`POST
 * /api/oauth/workspace`): `/` opens it, and an OAuth authorization the
 * person allows next binds its tokens to it. The server takes only a
 * workspace the person is a member of. Through a plain request, never
 * Better Auth's client, which during an authorization would resume it.
 */
export const setActiveWorkspace = async (
  workspaceId: string
): Promise<SetActiveAnswer> => {
  const response = await fetch("/api/oauth/workspace", {
    body: JSON.stringify({ workspaceId }),
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    method: "POST",
  });

  if (response.ok) {
    return { error: null };
  }

  const body: unknown = await response.json().catch(() => null);
  const refusal = decodeRefusal(body);

  return {
    error: {
      code: refusal.pipe(
        Option.flatMap(({ _tag, code }) =>
          Option.fromUndefinedOr(code ?? _tag)
        ),
        Option.getOrUndefined
      ),
      status: response.status,
    },
  };
};
