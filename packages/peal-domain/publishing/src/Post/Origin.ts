import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import type { Credential } from "peal-domain-shared/Credential";

// From packages/peal-server/src/publishing/domain/post-origin.ts on main:
// how whoever wrote or scheduled a post reached Peal.

/**
 * How whoever created or scheduled a post reached Peal: in the web app
 * (`Web`, a person in their session, staff acting as them included), with
 * one of the workspace's API keys (`ApiKey`), through an application
 * acting for a person (`Application`: the command line, an MCP client), a
 * partner's key (`PartnerKey`), or the web app's agent (`Agent`). Never
 * a conversation's id or a key's secret: ids only. Stored in events: add
 * a member, never rename or remove one.
 */
export const Origin = Schema.Union([
  Schema.TaggedStruct("Web", {}),
  Schema.TaggedStruct("ApiKey", { keyId: Schema.String }),
  Schema.TaggedStruct("Application", { clientId: Schema.String }),
  Schema.TaggedStruct("PartnerKey", { keyId: Schema.String, partnerId: Schema.String }),
  Schema.TaggedStruct("Agent", {}),
]);
export type Origin = typeof Origin.Type;

/** How a credential reached Peal; none for an actor without one (a rule acting for no request). */
export const originOf = (via: Credential | undefined): Origin | undefined => {
  if (via === undefined) return undefined;
  return Match.value(via).pipe(
    Match.withReturnType<Origin>(),
    Match.tagsExhaustive({
      Session: () => ({ _tag: "Web" }),
      ApiKey: ({ keyId }) => ({ _tag: "ApiKey", keyId }),
      OAuth: ({ clientId }) => ({ _tag: "Application", clientId }),
      PartnerKey: ({ keyId, partnerId }) => ({ _tag: "PartnerKey", keyId, partnerId }),
      Agent: () => ({ _tag: "Agent" }),
    }),
  );
};

/** The `via` field an event takes: present only when the origin is known. */
export const viaOf = (via: Credential | undefined): { readonly via?: Origin } => {
  const origin = originOf(via);
  return origin === undefined ? {} : { via: origin };
};
