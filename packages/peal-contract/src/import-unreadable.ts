import { Schema } from "effect";

import { errorEnvelope } from "./error-envelope.ts";

export const ImportProblemSchema = Schema.Literals([
  "empty",
  "unterminatedQuote",
  "strayQuote",
  "unknownColumn",
  "repeatedColumn",
  "missingColumn",
  "tooManyRows",
]).annotate({
  description:
    "Why a CSV file cannot be read as posts at all. `empty`: the file is empty. `unterminatedQuote`: a quoted cell never ends. `strayQuote`: a quote stands inside a cell that did not start with one, or after a quoted cell closed; write a cell that holds a quote between quotes, with the quote doubled. `unknownColumn`: the first line names a column Peal does not know. `repeatedColumn`: it names the same column twice. `missingColumn`: it lacks a column Peal needs. `tooManyRows`: the file has more rows than one import takes.",
  identifier: "ImportProblem",
});

export type ImportProblem = typeof ImportProblemSchema.Type;

export class ImportUnreadable extends Schema.TaggedError<ImportUnreadable>()(
  "ImportUnreadable",
  {
    ...errorEnvelope,
    column: Schema.NullOr(Schema.String).annotateKey({
      description:
        "The column the problem is about, as the file names it; null when it is about no column.",
    }),
    problem: ImportProblemSchema.annotateKey({
      description: "Why the file cannot be read.",
    }),
  },
  {
    description:
      "The CSV file cannot be read as posts, and nothing was made: `problem` says why, and `column` which column when it is about one.",
    httpApiStatus: 422,
  }
) {}
