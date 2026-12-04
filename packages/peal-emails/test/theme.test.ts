import { describe, expect, it } from "vitest";

import {
  emailColors,
  stateDots as tokenStateDots,
} from "../../peal-ui/src/lib/design-tokens.ts";
import { colors, stateDots } from "../src/components/theme.ts";

describe("the emails' theme", () => {
  it("matches peal-ui design tokens", () => {
    expect(colors).toStrictEqual(emailColors);
  });

  it("gives each state its dot from peal-ui design tokens", () => {
    expect(stateDots).toStrictEqual(tokenStateDots);
  });
});
