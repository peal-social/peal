import { Cause, Option, Schema } from "effect";
import { workspaceHeader } from "peal-domain-shared/Session.middleware";

import { refusalOf } from "#api/refusals.ts";
import type { Refusal } from "#api/refusals.ts";

// A partner key is issued by the server's `POST /api/partner/keys`, as an
// API key is (`#workspaces/issue-key.ts`): the server draws its secret,
// the access model decides (`CreatePartnerKey`), and the secret is
// answered this once. A lost answer is not sent again: the key, if made,
// shows in the list to revoke.

/** What a new key is given: its name, what it may do with the account's workspaces, and inside each. */
export interface NewPartnerKey {
  readonly name: string;
  readonly scopes: readonly string[];
  readonly permissions: readonly string[];
}

const decodeIssued = Schema.decodeUnknownOption(
  Schema.Struct({ key: Schema.String })
);

const decodeRefusal = Schema.decodeUnknownOption(
  Schema.Struct({ _tag: Schema.String })
);

/** The key's secret, or why it was refused. */
export type Issued =
  | { readonly _tag: "Issued"; readonly key: string }
  | { readonly _tag: "Refused"; readonly refusal: Refusal };

const refused = (tag: Option.Option<{ readonly _tag: string }>): Issued => ({
  _tag: "Refused",
  refusal: refusalOf(
    Option.match(tag, { onNone: () => Cause.empty, onSome: Cause.fail })
  ),
});

/** Issues a partner key for the account of `workspaceId`, for the person signed in. */
export const issuePartnerKey = async (
  workspaceId: string,
  key: NewPartnerKey
): Promise<Issued> => {
  try {
    const response = await fetch("/api/partner/keys", {
      body: JSON.stringify({
        name: key.name,
        permissions: key.permissions,
        scopes: key.scopes,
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
