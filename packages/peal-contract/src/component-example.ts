import { Schema } from "effect";

/** One example of a component of the OpenAPI document, as the API sends it. */
export interface ComponentExample {
  /** The component's name in the document (`Tag`, `TagNotFoundEncoded`). */
  readonly component: string;
  /** The example, as JSON. */
  readonly json: Schema.Json;
}

/**
 * An example of a schema, written as its type and encoded as the API
 * writes a body (`Schema.toCodecJson`), so it is always one the API could
 * send: Effect writes only an example that is JSON already, and drops one
 * with a date or a class silently. `component` is the schema's name in the
 * document, which the document refuses to build without.
 */
export const example = <Type, Encoded>(
  component: string,
  schema: Schema.Codec<Type, Encoded>,
  value: Type
): ComponentExample => ({
  component,
  json: Schema.encodeSync(Schema.toCodecJson(schema))(value),
});
