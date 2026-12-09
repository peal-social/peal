import * as HttpApi from "effect/http-api/HttpApi";
import * as Schema from "effect/Schema";
import { errorCodeOf, generalErrors } from "./ErrorCodes.ts";
import { errorEnvelope } from "./Errors.ts";
import { PublicApi } from "./PublicApi.ts";

/** One error of the API, as the list of codes documents it. */
export interface CatalogueEntry {
  readonly code: string;
  /** What the error means, in English: its `message` unless it has its own. */
  readonly message: string;
  readonly status: number;
  readonly tag: string;
}

/** The body of an error no endpoint declares: the envelope alone, under its tag. */
export const GeneralErrorSchema = Schema.Struct({ _tag: Schema.String, ...errorEnvelope }).annotate(
  {
    identifier: "GeneralError",
  },
);

const entryOf = ({ message, status, tag }: (typeof generalErrors)[number]): CatalogueEntry => ({
  code: errorCodeOf(tag),
  message,
  status,
  tag,
});

/** The general error an answer of a status without a body becomes. */
export const generalErrorOf = (status: number): CatalogueEntry => {
  const known = generalErrors.find((error) => error.status === status);
  return known === undefined
    ? {
        code: `http_${status}`,
        message: "The request was not answered as asked.",
        status,
        tag: "HttpError",
      }
    : entryOf(known);
};

const Declared = Schema.Struct({ description: Schema.String, identifier: Schema.String });
const decodeDeclared = Schema.decodeUnknownOption(Declared);
const TaggedAst = Schema.Struct({ _tag: Schema.String });

const declaredErrors = (): ReadonlyArray<CatalogueEntry> => {
  const entries = new Map<string, CatalogueEntry>();
  const visit = (status: number, schema: Schema.Top) => {
    const annotations = schema.ast.annotations ?? {};
    const declared = decodeDeclared({
      description: annotations["description"],
      identifier: annotations["identifier"] ?? tagOf(schema),
    });
    if (declared._tag === "Some" && !declared.value.identifier.startsWith("effect/")) {
      const { description, identifier } = declared.value;
      entries.set(identifier, {
        code: errorCodeOf(identifier),
        message: description,
        status,
        tag: identifier,
      });
    }
  };
  HttpApi.reflect(PublicApi, {
    onEndpoint: ({ errors, middleware }) => {
      for (const [status, schemas] of errors) for (const schema of schemas) visit(status, schema);
      // A middleware's errors, which every endpoint under it answers.
      for (const service of middleware) {
        for (const schema of (service as unknown as { readonly error: ReadonlySet<Schema.Top> })
          .error) {
          const status = schema.ast.annotations?.["httpApiStatus"];
          if (typeof status === "number") visit(status, schema);
        }
      }
    },
    onGroup: () => {},
  });
  return [...entries.values()];
};

/** A tagged error's tag, read from its schema's `_tag` literal. */
const tagOf = (schema: Schema.Top): string | undefined => {
  const fields = (schema as unknown as { readonly fields?: Record<string, Schema.Top> }).fields;
  const literal = fields?.["_tag"]?.ast;
  const value = (literal as { readonly literal?: unknown } | undefined)?.literal;
  return Schema.is(TaggedAst)({ _tag: value }) ? String(value) : undefined;
};

/**
 * Every error the API answers: those its endpoints declare, read from the
 * contract itself, and the general ones. Sorted by code; the docs' list of
 * codes is this.
 */
export const errorCatalogue = (): ReadonlyArray<CatalogueEntry> => {
  const declared = declaredErrors();
  const tags = new Set(declared.map(({ tag }) => tag));
  return [
    ...declared,
    ...generalErrors.flatMap((general) => (tags.has(general.tag) ? [] : [entryOf(general)])),
  ].toSorted((one, other) => one.code.localeCompare(other.code));
};

/** The catalogue by tag, for the server, which fills the envelope from it. */
export const errorsByTag = (): ReadonlyMap<string, CatalogueEntry> =>
  new Map(errorCatalogue().map((entry) => [entry.tag, entry]));
