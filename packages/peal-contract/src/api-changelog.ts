import { Schema } from "effect";

import recorded from "./api-changelog.json" with { type: "json" };

export const BreakingChangeSchema = Schema.Struct({
  change: Schema.String.annotateKey({ description: "What changed." }),
  reason: Schema.String.annotateKey({
    description: "Why it changed, and what clients do about it.",
  }),
}).annotate({
  description:
    "A change that could break a client, which the versioning policy allows only when decided on.",
  identifier: "BreakingChange",
});

// Entries come from `packages/peal-sdk/scripts/compat.ts --release`, which
// checks the API against the last released document.
export const ApiChangelogEntrySchema = Schema.Struct({
  additions: Schema.Int.annotateKey({
    description:
      "How many additions the release made in all: operations, fields, values and errors.",
  }),
  breaking: Schema.Array(BreakingChangeSchema).annotateKey({
    description:
      "The changes that could break a client. Empty in almost every release: the API only grows.",
  }),
  date: Schema.String.annotate({ format: "date" }).annotateKey({
    description:
      "The day of the release, in UTC (ISO 8601, as `2026-11-09`), which is the API's version.",
  }),
  deprecations: Schema.Array(Schema.String).annotateKey({
    description:
      "The operations the release deprecated, by operation id (`posts.list`).",
  }),
  operations: Schema.Array(Schema.String).annotateKey({
    description: "The operations the release added, by operation id.",
  }),
  title: Schema.String.annotateKey({ description: "The release's title." }),
}).annotate({
  description: "One release of the API: what it changed from the one before.",
  identifier: "ApiChangelogEntry",
});

export type ApiChangelogEntry = typeof ApiChangelogEntrySchema.Type;

export const ApiChangelogSchema = Schema.Struct({
  entries: Schema.Array(ApiChangelogEntrySchema).annotateKey({
    description: "The API's releases, newest first.",
  }),
}).annotate({ identifier: "ApiChangelog" });

export type ApiChangelog = typeof ApiChangelogSchema.Type;

/**
 * The API's releases, newest first, as `api-changelog.json` records them:
 * an entry is added by the release script, never by hand.
 */
export const apiChangelog: ApiChangelog = {
  entries: Schema.decodeUnknownSync(Schema.Array(ApiChangelogEntrySchema))(
    recorded
  ).toSorted((one, other) => other.date.localeCompare(one.date)),
};
