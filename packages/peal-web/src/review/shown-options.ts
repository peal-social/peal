import { Option, Schema } from "effect";
import { LinkedInMentionSchema } from "peal-domain-publishing/Rules/TargetOptions";
import type { TargetOptions } from "peal-domain-publishing/Rules/TargetOptions";

// The options a post has on a channel, as its reviewers read them: an
// approval covers them, so each is written out, and none is left out.
// Their names are the composer's when the caller knows its fields
// (`DescribeOption`, from the composer's own description of each
// platform's options); else each shows under the name the model gives it.

/** What an option holds, as a reviewer reads it. */
export type ShownValue =
  | { readonly kind: "no" }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "yes" };

/** One option of a post on a channel. */
export interface ShownOption {
  /** The composer's name for it; none for one it has no field for. */
  readonly label: string | null;
  /** Its name, as the model writes it. */
  readonly name: string;
  readonly value: ShownValue;
}

/** What the composer says of one option's field, already worded. */
export interface DescribedOption {
  readonly label: string;
  /**
   * Whether its box reads the other way round: "Allow comments" is ticked
   * while the option that turns comments off is false.
   */
  readonly inverted: boolean;
  /** The words a choice is offered with; none for a value it does not offer. */
  readonly choice: (value: string) => string | undefined;
}

/** The composer's field for an option of a platform, if it has one. */
export type DescribeOption = (
  platform: string,
  name: string
) => DescribedOption | undefined;

// The options as the model holds them: plain values under their names.
const decodeHeld = Schema.decodeUnknownOption(
  Schema.Record(Schema.String, Schema.Json)
);

const decodeText = Schema.decodeUnknownOption(Schema.String);
const decodeBoolean = Schema.decodeUnknownOption(Schema.Boolean);
const decodeNumber = Schema.decodeUnknownOption(Schema.Number);
const decodeTags = Schema.decodeUnknownOption(Schema.Array(Schema.String));

const decodeMentions = Schema.decodeUnknownOption(
  Schema.Array(LinkedInMentionSchema)
);

const text = (written: string): ShownValue => ({ kind: "text", text: written });

const valueOf = (
  field: DescribedOption | undefined,
  held: Schema.Json
): ShownValue =>
  decodeBoolean(held).pipe(
    Option.map((box): ShownValue => ({
      kind: box === (field?.inverted ?? false) ? "no" : "yes",
    })),
    Option.orElse(() =>
      decodeText(held).pipe(
        Option.map((words) => text(field?.choice(words) ?? words))
      )
    ),
    Option.orElse(() =>
      decodeNumber(held).pipe(Option.map((count) => text(String(count))))
    ),
    Option.orElse(() =>
      decodeTags(held).pipe(Option.map((tags) => text(tags.join(", "))))
    ),
    Option.orElse(() =>
      decodeMentions(held).pipe(
        Option.map((mentions) =>
          text(mentions.map(({ name, urn }) => `${name} <${urn}>`).join("; "))
        )
      )
    ),
    // Nothing an approval covers is left out: what has no other reading
    // is written as the model holds it.
    Option.getOrElse(() => text(JSON.stringify(held)))
  );

/**
 * The options as a reviewer reads them, in the order the model holds them.
 * `platform` says only whose they are, and is left out.
 */
export const shownOptionsOf = (
  options: TargetOptions,
  describe?: DescribeOption
): readonly ShownOption[] =>
  Object.entries(decodeHeld(options).pipe(Option.getOrElse(() => ({}))))
    .filter(([name]) => name !== "platform")
    .map(([name, held]): ShownOption => {
      const field = describe?.(options.platform, name);

      return {
        label: field?.label ?? null,
        name,
        value: valueOf(field, held),
      };
    });
