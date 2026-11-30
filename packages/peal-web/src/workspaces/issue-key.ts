import { Cause, Option, Schema } from "effect";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";

import { refusalOf } from "#api/refusals.ts";
import type { Refusal } from "#api/refusals.ts";

// Issuing an API key goes through the server's `POST /api/keys`, not the
// access model's Api: the server draws the key's secret, has the model
// decide (`CreateKey`), and answers the secret this once, as only its
// digest is kept. A lost answer is not sent again: the secret it carried
// is gone, and the key, if made, shows in the list to revoke.

/** What a new key is given: its name, what it may do, until when. */
export interface NewKey {
  readonly name: string;
  readonly permissions: readonly string[];
  /** When it stops working; null for never. */
  readonly expiresAt: Date | null;
}

const decodeIssued = Schema.decodeUnknownOption(
  Schema.Struct({ key: Schema.String, keyId: Schema.String })
);

// A refusal's tag, as the server answers it (`{ "_tag": "InvalidExpiry" }`).
const decodeRefusal = Schema.decodeUnknownOption(
  Schema.Struct({ _tag: Schema.String })
);

const refused = (tag: Option.Option<{ readonly _tag: string }>): Issued => ({
  _tag: "Refused",
  refusal: refusalOf(
    Option.match(tag, { onNone: () => Cause.empty, onSome: Cause.fail })
  ),
});

/** The key's secret, or why it was refused. */
export type Issued =
  | { readonly _tag: "Issued"; readonly key: string }
  | { readonly _tag: "Refused"; readonly refusal: Refusal };

/** Issues a key in a workspace, for the person signed in. */
export const issueKey = async (
  workspaceId: string,
  key: NewKey
): Promise<Issued> => {
  try {
    const response = await fetch("/api/keys", {
      body: JSON.stringify({
        expiresAt: key.expiresAt?.toISOString() ?? null,
        name: key.name,
        permissions: key.permissions,
      }),
      credentials: "same-origin",
      headers: {
        "content-type": "application/json",
        [workspaceHeader]: workspaceId,
      },
      method: "POST",
    });

    const body: unknown = await response.json().catch(() => null);

    if (!response.ok) {
      return refused(decodeRefusal(body));
    }

    return Option.match(decodeIssued(body), {
      onNone: () => refused(Option.none()),
      onSome: (issued) => ({ _tag: "Issued", key: issued.key }),
    });
  } catch {
    return refused(Option.none());
  }
};
