import { Option, Schema } from "effect";
import { Label } from "peal-domain-social-accounts/Account/Profile";

export { maxLabelLength as maxChannelLabelLength } from "peal-domain-social-accounts/Account/Profile";

const decode = Schema.decodeUnknownOption(Label);

/**
 * What renaming a channel sends, from what the member typed: the name
 * without the spaces around it, or null, which takes the name back, for
 * nothing but spaces. None when the model refuses the name (too long, or
 * on several lines).
 */
export const labelUpdateOf = (
  typed: string
): Option.Option<{ readonly label: string | null }> => {
  const label = typed.trim();

  return label === ""
    ? Option.some({ label: null })
    : decode(label).pipe(Option.map((valid) => ({ label: valid })));
};
