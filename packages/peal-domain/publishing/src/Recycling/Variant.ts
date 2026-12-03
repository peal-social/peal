import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { type Content, maxTextLength, type Override } from "../Post/Content.ts";

// From packages/peal-server/src/publishing/domain/recycling-variant.ts and
// recycling-rule.ts (`variantFor`) on main.

/** The most text variants a rule takes turns with. */
export const maxVariants = 10;

/**
 * A text an occurrence says instead of the source's: it replaces the first
 * part's text, and its texts on some social accounts, and leaves the files, the
 * later parts, the poll and the options as the source has them.
 */
export const Variant = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(maxTextLength)),
  overrides: Schema.Array(
    Schema.Struct({
      socialAccountId: SocialAccountId,
      text: Schema.String.check(Schema.isMaxLength(maxTextLength)),
    }),
  ).check(Schema.isMaxLength(50)),
});
export type Variant = typeof Variant.Type;

export const Variants = Schema.Array(Variant).check(Schema.isMaxLength(maxVariants));

/**
 * The variant occurrence `number` says, from 1: none for the source's
 * text, which the first says, then each variant in turn, then the
 * source's again, and so on.
 */
export const variantFor = (
  variants: ReadonlyArray<Variant>,
  number: number,
): Variant | undefined => {
  const turn = (number - 1) % (variants.length + 1);
  return turn === 0 ? undefined : variants[turn - 1];
};

/**
 * What a variant makes of the source's content: its text, and its texts on
 * some social accounts, with the files each social account had of its own in the source
 * kept under them (under the variant's own text when it gives the social account
 * none, and dropped when that text is empty). Files, later parts and the
 * poll stay the source's.
 */
export const saying = (content: Content, variant: Variant | undefined): Content => {
  const [first, ...rest] = content.parts;
  if (variant === undefined || first === undefined) return content;
  const ownMedia = (first.overrides ?? []).filter((override) => override.media !== undefined);
  const said: ReadonlyArray<Override> = variant.overrides.map((override) => {
    const own = ownMedia.find((each) => each.socialAccountId === override.socialAccountId);
    return own?.media === undefined ? override : { ...override, media: own.media };
  });
  const mediaOnly: ReadonlyArray<Override> =
    variant.text === ""
      ? []
      : ownMedia
          .filter((own) => !said.some((kept) => kept.socialAccountId === own.socialAccountId))
          .map((own) => ({
            socialAccountId: own.socialAccountId,
            text: variant.text,
            ...(own.media === undefined ? {} : { media: own.media }),
          }));
  const overrides = [...said, ...mediaOnly];
  const { overrides: _dropped, ...kept } = first;
  return {
    ...content,
    parts: [
      { ...kept, text: variant.text, ...(overrides.length === 0 ? {} : { overrides }) },
      ...rest,
    ],
  };
};
