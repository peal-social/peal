import { Cause, Option, Schema } from "effect";

// The partner account's own refusals, worded under
// `WorkspaceSettings.partner.refusals`; every other refusal reads from the
// `Refusals` catalogue.

const Refused = Schema.Union([
  Schema.TaggedStruct("PartnerAccountsClosed", {}),
  Schema.TaggedStruct("AlreadyPartner", {}),
  Schema.TaggedStruct("PartnerNotFound", {}),
  Schema.TaggedStruct("PartnerOwnsWorkspaces", {}),
  Schema.TaggedStruct("PartnerKeyNotFound", {}),
  Schema.TaggedStruct("PartnerDetailsInvalid", {
    problem: Schema.Struct({
      field: Schema.Literals(["logoUrl", "accentColor", "returnOrigins"]),
    }),
  }),
]);

const decode = Schema.decodeUnknownOption(Refused);

/** The key of a partner refusal's words, or null for any other failure. */
export type PartnerRefusalKey =
  | "PartnerAccountsClosed"
  | "AlreadyPartner"
  | "PartnerNotFound"
  | "PartnerOwnsWorkspaces"
  | "PartnerKeyNotFound"
  | "logoUrl"
  | "accentColor"
  | "returnOrigins";

export const partnerRefusalKey = (
  cause: Cause.Cause<unknown>
): PartnerRefusalKey | null =>
  Option.match(Option.flatMap(Cause.findErrorOption(cause), decode), {
    onNone: () => null,
    onSome: (refused) =>
      refused._tag === "PartnerDetailsInvalid"
        ? refused.problem.field
        : refused._tag,
  });
