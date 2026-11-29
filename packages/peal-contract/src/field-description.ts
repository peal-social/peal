import { Schema } from "effect";

import { ByteCountSchema } from "./int64.ts";
import { LookupNameSchema } from "./lookup-name.ts";

export const FieldTypeSchema = Schema.Literals([
  "boolean",
  "choice",
  "integer",
  "media",
  "mentionList",
  "text",
  "textList",
]).annotate({
  description:
    "What a field holds. `boolean`: a yes or no; `choice`: one of `values`; `integer`: a whole number; `media`: the id of a file of the workspace's library, one of `contentTypes` and at most `maxByteSize` bytes; `mentionList`: the accounts a text names, objects of a `name` and a `urn` as the field's lookup answers them; `text`: a text; `textList`: several texts.",
  identifier: "FieldType",
});

export type FieldType = typeof FieldTypeSchema.Type;

export const FieldDefaultSchema = Schema.Union([
  Schema.Boolean,
  Schema.Finite,
  Schema.String,
]).annotate({
  description: "What a field has when it is left out.",
  identifier: "FieldDefault",
});

export const FieldDescriptionSchema = Schema.Struct({
  contentTypes: Schema.Array(Schema.String).annotateKey({
    description:
      "The types of file a `media` field may name, as `image/jpeg`. Empty for any other type.",
  }),
  forbiddenCharacters: Schema.Array(Schema.String).annotateKey({
    description: "Characters refused anywhere in a text.",
  }),
  ifLeftOut: Schema.NullOr(FieldDefaultSchema).annotateKey({
    description:
      "What the platform does when the field is left out. Null when it says nothing.",
  }),
  lookup: Schema.NullOr(LookupNameSchema).annotateKey({
    description:
      "The lookup that answers the values the field takes on an account. Null when there is none.",
  }),
  maxByteSize: Schema.NullOr(ByteCountSchema).annotateKey({
    description: "The largest file a `media` field may name, in bytes.",
  }),
  maxLength: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The longest text, in code points. For a `textList`, the length of all its texts together, as the platform counts them.",
  }),
  maximum: Schema.NullOr(Schema.Int).annotateKey({
    description:
      "The largest whole number. For a `mentionList`, the most accounts it names; for a `textList`, the most texts it holds.",
  }),
  minimum: Schema.NullOr(Schema.Int).annotateKey({
    description: "The smallest whole number.",
  }),
  name: Schema.String.annotateKey({
    description:
      "The field's name, as the options or the lookup's input write it.",
  }),
  pattern: Schema.NullOr(Schema.String).annotateKey({
    description:
      "A regular expression the whole text matches. For a `textList`, each of its texts matches it.",
  }),
  required: Schema.Boolean.annotateKey({
    description:
      "For an option, whether scheduling the post needs it (a draft may lack it). For a lookup's input, whether running the lookup needs it.",
  }),
  type: FieldTypeSchema.annotateKey({ description: "What the field holds." }),
  values: Schema.Array(Schema.String).annotateKey({
    description: "The values a `choice` field takes. Empty for any other type.",
  }),
}).annotate({
  description:
    "A field of a platform's options, or of a lookup's input. A property that is null does not apply to the field.",
  identifier: "FieldDescription",
});

export type FieldDescription = typeof FieldDescriptionSchema.Type;
